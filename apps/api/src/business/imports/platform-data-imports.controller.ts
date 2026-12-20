import {
  BadRequestException,
  Body,
  Controller,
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ApiIdempotencyHeader,
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequirePlatformPermission,
  RequireRevocationCheck,
} from '../../foundation/identity/auth.decorators';
import type {
  AuthenticatedRequest,
  VerifiedIdentity,
} from '../../foundation/identity/identity.types';
import { ImportRepository } from '../../infrastructure/firebase/import.repository';
import {
  executeImportRequestSchema,
  listDataMovementActivityQuerySchema,
  listImportJobsQuerySchema,
  validateCoreImportRequestSchema,
} from './import.schemas';
import { CORE_IMPORT_TYPES } from './import.types';

@ApiTags('platform-data-management')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/tenants/:tenantId/data')
export class PlatformDataImportsController {
  constructor(
    @Inject(ImportRepository)
    private readonly imports: ImportRepository
  ) {}

  @Get('branches')
  @RequirePlatformPermission('platform:data:import', 'platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List target tenant branches for controlled platform data import/export scoping',
  })
  @ApiZodResponse(
    200,
    'ListPlatformTenantBranchesResponse',
    'Tenant branch options'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listBranches(@Param('tenantId') rawTenantId: string) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const data = await this.imports.listTenantBranchesForDataOps(tenantId);
    return { data };
  }

  @Post('imports/validate')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:data:import')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Validate and stage a core bulk import file for a specific tenant (platform admin only)',
  })
  @ApiZodBody('ValidateCoreImportRequest')
  @ApiZodResponse(
    200,
    'ValidateImportResponse',
    'Validated core import preview with financial control totals'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async validateCoreImport(
    @Param('tenantId') rawTenantId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() body: unknown
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const input = parseOrThrow(validateCoreImportRequestSchema, body);
    return this.imports.validateCoreImport({
      tenantId,
      actorUid: identity.uid,
      importType: input.importType,
      fileName: input.fileName,
      columnMapping: input.columnMapping,
      options: input.options,
      rows: input.rows,
    });
  }

  @Post('imports/:jobId/execute')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:data:import')
  @RequireFreshAuth()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Execute a validated core import job with reason, idempotency, atomic row commits, and interrupted recovery',
  })
  @ApiZodBody('ExecuteImportRequest')
  @ApiZodResponse(200, 'ExecuteImportResponse', 'Import execution result')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async executeCoreImport(
    @Param('tenantId') rawTenantId: string,
    @Param('jobId') rawJobId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const jobId = parseOrThrow(resourceIdSchema, rawJobId);
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey
    );
    const input = parseOrThrow(executeImportRequestSchema, body);

    const existing = await this.imports.getImportJob({ tenantId, jobId });
    if (existing.job.importType.startsWith('gym_')) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Use the gym import execute endpoint for gym import jobs.',
      });
    }

    return this.imports.executeImportJob({
      tenantId,
      jobId,
      actorUid: identity.uid,
      actorEmail: identity.email ?? null,
      expectedTypes: CORE_IMPORT_TYPES,
      proceedWithValidRows: input.proceedWithValidRows,
      reason: input.reason,
      idempotencyKey,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Get('imports')
  @RequirePlatformPermission('platform:data:import', 'platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List platform-executed import jobs for a tenant',
  })
  @ApiZodQuery(listImportJobsQuerySchema)
  @ApiZodResponse(200, 'ListImportJobsResponse', 'List of import jobs')
  @ApiStandardErrors([400, 401, 403, 404])
  async listImportJobs(
    @Param('tenantId') rawTenantId: string,
    @Query() rawQuery: unknown
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const query = parseOrThrow(listImportJobsQuerySchema, rawQuery);
    const result = await this.imports.listImportJobs({
      tenantId,
      importType: query.importType,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: {
        limit: query.limit,
        nextCursor: result.nextCursor,
      },
    };
  }

  @Get('imports/:jobId')
  @RequirePlatformPermission('platform:data:import', 'platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiOperation({
    summary: 'Get import job details including row-level outcomes and errors',
  })
  @ApiZodResponse(200, 'GetImportJobResponse', 'Import job details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getImportJob(
    @Param('tenantId') rawTenantId: string,
    @Param('jobId') rawJobId: string
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const jobId = parseOrThrow(resourceIdSchema, rawJobId);
    return this.imports.getImportJob({ tenantId, jobId });
  }

  @Get('activity')
  @RequirePlatformPermission('platform:data:import', 'platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List append-only platform data import and export activity history for a tenant',
  })
  @ApiZodQuery(listDataMovementActivityQuerySchema)
  @ApiZodResponse(
    200,
    'ListDataMovementActivityResponse',
    'Append-only data movement activity log'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listActivity(
    @Param('tenantId') rawTenantId: string,
    @Query() rawQuery: unknown
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const query = parseOrThrow(listDataMovementActivityQuerySchema, rawQuery);
    const result = await this.imports.listDataMovementActivity({
      tenantId,
      action: query.action,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: {
        limit: query.limit,
        nextCursor: result.nextCursor,
      },
    };
  }
}
