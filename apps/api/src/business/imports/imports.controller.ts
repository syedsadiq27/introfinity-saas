import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import {
  getOwnerEffectivePermissions,
  getPermissionProductKey,
  isRegisteredTenantPermission,
} from '../../foundation/access-control/access-policy';
import {
  CurrentIdentity,
  RequireRevocationCheck,
} from '../../foundation/identity/auth.decorators';
import type { VerifiedIdentity } from '../../foundation/identity/identity.types';
import {
  CurrentTenantContext,
  RequireTenantMembership,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { evaluateTenantAccess } from '../../foundation/tenants/tenant-policy';
import type {
  TenantPermission,
  TenantRequestContext,
} from '../../foundation/tenants/tenant.types';
import { ImportRepository } from '../../infrastructure/firebase/import.repository';
import {
  approveOpeningBalanceImportRequestSchema,
  executeImportRequestSchema,
  executeImportResponseSchema,
  getImportJobResponseSchema,
  listImportJobsQuerySchema,
  listImportJobsResponseSchema,
  validateCoreImportRequestSchema,
  validateImportResponseSchema,
} from './import.schemas';
import { CORE_IMPORT_TYPES, type CoreImportType } from './import.types';

const CORE_IMPORT_REQUIRED_PERMISSION: Record<
  CoreImportType,
  TenantPermission
> = {
  branches: 'tenant:branches:write',
  customers: 'tenant:customers:write',
  historical_payments: 'tenant:payments:record',
  opening_balances: 'tenant:invoices:write',
};

const ANY_IMPORT_HISTORY_PERMISSIONS: readonly TenantPermission[] = [
  'tenant:branches:write',
  'tenant:customers:write',
  'tenant:payments:record',
  'tenant:invoices:write',
  'tenant:audit:read',
];

function assertTenantPermission(
  ctx: TenantRequestContext,
  requiredPermission: TenantPermission
): void {
  const decision = evaluateTenantAccess({
    tenant: ctx.tenant,
    subscription: ctx.subscription,
    membership: ctx.membership,
    role: ctx.role,
    requiredPermission,
    permissionLookup: {
      isRegistered: isRegisteredTenantPermission,
      getProductKey: getPermissionProductKey,
      getOwnerEffectivePermissions,
    },
  });
  if (!decision.allowed) {
    throw new ForbiddenException({
      code: decision.code ?? 'FORBIDDEN',
      message:
        decision.message ?? 'Insufficient permission for this import type.',
    });
  }
}

function assertAnyImportHistoryAccess(ctx: TenantRequestContext): void {
  if (ctx.membership.roleId === 'owner') {
    return;
  }
  const hasCoreAccess = ANY_IMPORT_HISTORY_PERMISSIONS.some((permission) => {
    const decision = evaluateTenantAccess({
      tenant: ctx.tenant,
      subscription: ctx.subscription,
      membership: ctx.membership,
      role: ctx.role,
      requiredPermission: permission,
      permissionLookup: {
        isRegistered: isRegisteredTenantPermission,
        getProductKey: getPermissionProductKey,
        getOwnerEffectivePermissions,
      },
    });
    return decision.allowed;
  });
  const hasProductImportWrite = ctx.role.permissions.some((perm) =>
    perm.endsWith(':write')
  );
  if (!hasCoreAccess && !hasProductImportWrite) {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'You do not have permission to view tenant import history.',
    });
  }
}

@ApiTags('business-imports')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/imports')
export class ImportsController {
  constructor(
    @Inject(ImportRepository)
    private readonly importRepository: ImportRepository
  ) {}

  @Post('validate')
  @RequireTenantMembership()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Validate and preview core business data import rows (branches, customers, historical payments, opening balances)',
  })
  @ApiZodBody('ValidateCoreImportRequest')
  @ApiZodResponse(
    201,
    'ValidateImportResponse',
    'Validated import preview with row-level errors and summary'
  )
  @ApiStandardErrors([400, 401, 403])
  async validateCoreImport(
    @Param('tenantId') tenantId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() tenantContext: TenantRequestContext,
    @Body() body: unknown
  ) {
    const input = parseOrThrow(validateCoreImportRequestSchema, body);
    const requiredPermission =
      CORE_IMPORT_REQUIRED_PERMISSION[input.importType];
    assertTenantPermission(tenantContext, requiredPermission);

    const result = await this.importRepository.validateCoreImport({
      tenantId,
      actorUid: identity.uid,
      actorScope: tenantContext.membership.scope,
      importType: input.importType,
      fileName: input.fileName,
      columnMapping: input.columnMapping,
      options: input.options,
      rows: input.rows,
    });

    return parseOrThrow(validateImportResponseSchema, result);
  }

  @Post(':jobId/execute')
  @HttpCode(HttpStatus.OK)
  @RequireTenantMembership()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key to prevent duplicate batch execution',
  })
  @ApiOperation({
    summary:
      'Execute a validated core business import batch (stages opening balances for mandatory owner approval)',
  })
  @ApiZodBody('ExecuteImportRequest')
  @ApiZodResponse(
    200,
    'ExecuteImportResponse',
    'Import execution summary and per-row outcomes'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async executeCoreImport(
    @Param('tenantId') tenantId: string,
    @Param('jobId') jobId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() tenantContext: TenantRequestContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Body() body: unknown
  ) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Idempotency-Key header is required.',
      });
    }
    const input = parseOrThrow(executeImportRequestSchema, body ?? {});
    const existing = await this.importRepository.getImportJob({
      tenantId,
      jobId,
    });
    const importType = existing.job.importType as CoreImportType;
    if (!CORE_IMPORT_TYPES.includes(importType)) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: `Import job type "${existing.job.importType}" must be executed on its product import endpoint.`,
      });
    }
    const requiredPermission = CORE_IMPORT_REQUIRED_PERMISSION[importType];
    assertTenantPermission(tenantContext, requiredPermission);

    const requestId =
      (req as Request & { requestId?: string }).requestId ?? 'unknown';

    const result = await this.importRepository.executeImportJob({
      tenantId,
      jobId,
      actorUid: identity.uid,
      actorScope: tenantContext.membership.scope,
      requiredPermission,
      expectedTypes: CORE_IMPORT_TYPES,
      idempotencyKey: key,
      requestId,
      proceedWithValidRows: input.proceedWithValidRows,
    });

    return parseOrThrow(executeImportResponseSchema, result);
  }

  @Post(':jobId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:invoices:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key for opening balance approval',
  })
  @ApiOperation({
    summary:
      'Owner-only explicit approval to post verified opening balances to the double-entry subledger',
  })
  @ApiZodBody('ApproveOpeningBalanceImportRequest')
  @ApiZodResponse(
    200,
    'ExecuteImportResponse',
    'Opening balance approval outcomes and updated job summary'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async approveOpeningBalances(
    @Param('tenantId') tenantId: string,
    @Param('jobId') jobId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() tenantContext: TenantRequestContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Body() body: unknown
  ) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Idempotency-Key header is required.',
      });
    }
    const input = parseOrThrow(approveOpeningBalanceImportRequestSchema, body);
    const requestId =
      (req as Request & { requestId?: string }).requestId ?? 'unknown';

    const result = await this.importRepository.approveOpeningBalanceImport({
      tenantId,
      jobId,
      actorUid: identity.uid,
      isOwner: tenantContext.membership.roleId === 'owner',
      approvalReason: input.approvalReason,
      idempotencyKey: key,
      requestId,
    });

    return parseOrThrow(executeImportResponseSchema, result);
  }

  @Get()
  @RequireTenantMembership()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List tenant data import history across all import types',
  })
  @ApiZodQuery(listImportJobsQuerySchema)
  @ApiZodResponse(200, 'ListImportJobsResponse', 'Paginated import jobs')
  @ApiStandardErrors([400, 401, 403])
  async listImportJobs(
    @Param('tenantId') tenantId: string,
    @CurrentTenantContext() tenantContext: TenantRequestContext,
    @Query() query: Record<string, unknown>
  ) {
    assertAnyImportHistoryAccess(tenantContext);
    const parsed = parseOrThrow(listImportJobsQuerySchema, query);
    const result = await this.importRepository.listImportJobs({
      tenantId,
      importType: parsed.importType,
      limit: parsed.limit,
      cursor: parsed.cursor,
    });
    return parseOrThrow(listImportJobsResponseSchema, {
      data: result.items,
      page: {
        limit: parsed.limit,
        nextCursor: result.nextCursor,
      },
    });
  }

  @Get(':jobId')
  @RequireTenantMembership()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiOperation({
    summary:
      'Retrieve detailed import job summary, per-row results, and original rows for error reporting',
  })
  @ApiZodResponse(
    200,
    'GetImportJobResponse',
    'Import job detail and row results'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async getImportJob(
    @Param('tenantId') tenantId: string,
    @Param('jobId') jobId: string,
    @CurrentTenantContext() tenantContext: TenantRequestContext
  ) {
    assertAnyImportHistoryAccess(tenantContext);
    const result = await this.importRepository.getImportJob({
      tenantId,
      jobId,
    });
    return parseOrThrow(getImportJobResponseSchema, result);
  }
}
