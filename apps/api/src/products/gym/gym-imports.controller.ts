import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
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
  executeImportRequestSchema,
  executeImportResponseSchema,
  validateImportResponseSchema,
} from '../../business/imports/import.schemas';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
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
import { GYM_IMPORT_TYPES, type GymImportType } from './gym-imports-policy';
import { validateGymImportRequestSchema } from './gym-imports.schemas';

const GYM_IMPORT_REQUIRED_PERMISSIONS: Record<
  GymImportType,
  readonly TenantPermission[]
> = {
  gym_plans: ['gym:plans:write'],
  gym_memberships: ['gym:memberships:write'],
  gym_customer_membership_register: [
    'tenant:customers:write',
    'gym:memberships:write',
  ],
};

function assertGymImportPermissions(
  ctx: TenantRequestContext,
  importType: GymImportType
): TenantPermission {
  const requiredList = GYM_IMPORT_REQUIRED_PERMISSIONS[importType];
  for (const requiredPermission of requiredList) {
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
          decision.message ??
          `Insufficient permission (${requiredPermission}) for ${importType} import.`,
      });
    }
  }
  return requiredList[requiredList.length - 1] ?? 'gym:memberships:write';
}

@ApiTags('gym-imports')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/imports')
export class GymImportsController {
  constructor(
    @Inject(ImportRepository)
    private readonly importRepository: ImportRepository
  ) {}

  @Post('validate')
  @RequireTenantPermission('gym:plans:read')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Validate and preview gym data import rows (plans, existing memberships, combined customer & membership register)',
  })
  @ApiZodBody('ValidateGymImportRequest')
  @ApiZodResponse(
    201,
    'ValidateImportResponse',
    'Validated gym import preview with row-level errors and summary'
  )
  @ApiStandardErrors([400, 401, 403])
  async validateGymImport(
    @Param('tenantId') tenantId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() tenantContext: TenantRequestContext,
    @Body() body: unknown
  ) {
    const input = parseOrThrow(validateGymImportRequestSchema, body);
    assertGymImportPermissions(tenantContext, input.importType);

    const result = await this.importRepository.validateGymImport({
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
    description: 'Unique key to prevent duplicate gym import execution',
  })
  @ApiOperation({
    summary:
      'Execute a validated gym import batch with per-row transactional atomicity',
  })
  @ApiZodBody('ExecuteImportRequest')
  @ApiZodResponse(
    200,
    'ExecuteImportResponse',
    'Gym import execution summary and per-row outcomes'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async executeGymImport(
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
    const importType = existing.job.importType as GymImportType;
    if (!GYM_IMPORT_TYPES.includes(importType)) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: `Import job type "${existing.job.importType}" cannot be executed on the gym import endpoint.`,
      });
    }
    const primaryPermission = assertGymImportPermissions(
      tenantContext,
      importType
    );

    const requestId =
      (req as Request & { requestId?: string }).requestId ?? 'unknown';

    const result = await this.importRepository.executeImportJob({
      tenantId,
      jobId,
      actorUid: identity.uid,
      actorScope: tenantContext.membership.scope,
      requiredPermission: primaryPermission,
      expectedTypes: GYM_IMPORT_TYPES,
      idempotencyKey: key,
      requestId,
      proceedWithValidRows: input.proceedWithValidRows,
    });

    return parseOrThrow(executeImportResponseSchema, result);
  }
}
