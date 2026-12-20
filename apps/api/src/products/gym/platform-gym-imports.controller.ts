import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { executeImportRequestSchema } from '../../business/imports/import.schemas';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ApiIdempotencyHeader,
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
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
import { GYM_IMPORT_TYPES } from './gym-imports-policy';
import { validateGymImportRequestSchema } from './gym-imports.schemas';

@ApiTags('platform-data-management')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/tenants/:tenantId/data/gym/imports')
export class PlatformGymImportsController {
  constructor(
    @Inject(ImportRepository)
    private readonly imports: ImportRepository
  ) {}

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:data:import')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Validate and stage a gym bulk import file for a specific tenant (platform admin only)',
  })
  @ApiZodBody('ValidateGymImportRequest')
  @ApiZodResponse(
    200,
    'ValidateImportResponse',
    'Validated gym import preview with financial control totals'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async validateGymImport(
    @Param('tenantId') rawTenantId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() body: unknown
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const input = parseOrThrow(validateGymImportRequestSchema, body);
    return this.imports.validateGymImport({
      tenantId,
      actorUid: identity.uid,
      importType: input.importType,
      fileName: input.fileName,
      columnMapping: input.columnMapping,
      options: input.options,
      rows: input.rows,
    });
  }

  @Post(':jobId/execute')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:data:import')
  @RequireFreshAuth()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('jobId', 'Opaque import job identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Execute a validated gym import job with reason, idempotency, atomic row commits, and interrupted recovery',
  })
  @ApiZodBody('ExecuteImportRequest')
  @ApiZodResponse(200, 'ExecuteImportResponse', 'Gym import execution result')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async executeGymImport(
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
    if (!existing.job.importType.startsWith('gym_')) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Use the core import execute endpoint for non-gym imports.',
      });
    }

    return this.imports.executeImportJob({
      tenantId,
      jobId,
      actorUid: identity.uid,
      actorEmail: identity.email ?? null,
      expectedTypes: GYM_IMPORT_TYPES,
      proceedWithValidRows: input.proceedWithValidRows,
      reason: input.reason,
      idempotencyKey,
      requestId: req.requestId ?? 'unknown',
    });
  }
}
