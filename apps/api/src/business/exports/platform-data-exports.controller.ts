import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { resourceIdSchema } from '../../common/api-schemas';
import {
  ApiBinaryExportResponse,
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
import { ExportRepository } from '../../infrastructure/firebase/export.repository';
import {
  createPlatformExportRequestSchema,
  previewPlatformExportRequestSchema,
} from './export.schemas';

@ApiTags('platform-data-management')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/tenants/:tenantId/data/exports')
export class PlatformDataExportsController {
  constructor(
    @Inject(ExportRepository)
    private readonly exportsRepo: ExportRepository
  ) {}

  @Get('datasets')
  @RequirePlatformPermission('platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List available export datasets for a tenant based on core and enabled products',
  })
  @ApiZodResponse(
    200,
    'ListExportDatasetsResponse',
    'Available export datasets'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listDatasets(@Param('tenantId') rawTenantId: string) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    return this.exportsRepo.listAvailableDatasets(tenantId);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:data:export')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Preview record counts and financial control totals for selected tenant export datasets',
  })
  @ApiZodBody('PreviewPlatformExportRequest')
  @ApiZodResponse(200, 'PreviewPlatformExportResponse', 'Export review summary')
  @ApiStandardErrors([400, 401, 403, 404])
  async previewExport(
    @Param('tenantId') rawTenantId: string,
    @Body() body: unknown
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const input = parseOrThrow(previewPlatformExportRequestSchema, body);
    return this.exportsRepo.previewExport({
      tenantId,
      datasets: input.datasets,
      branchId: input.branchId ?? null,
      dateFrom: input.dateFrom ?? null,
      dateTo: input.dateTo ?? null,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePlatformPermission('platform:data:export')
  @RequireFreshAuth()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Generate a private short-lived CSV, XLSX, or ZIP export for a tenant with mandatory audit reason',
  })
  @ApiZodBody('CreatePlatformExportRequest')
  @ApiZodResponse(
    201,
    'CreatePlatformExportResponse',
    'Generated short-lived export metadata'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async createExport(
    @Param('tenantId') rawTenantId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest
  ) {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const input = parseOrThrow(createPlatformExportRequestSchema, body);
    return this.exportsRepo.createExport({
      tenantId,
      actorUid: identity.uid,
      actorEmail: identity.email ?? null,
      datasets: input.datasets,
      format: input.format,
      tableName: input.tableName ?? null,
      branchId: input.branchId ?? null,
      dateFrom: input.dateFrom ?? null,
      dateTo: input.dateTo ?? null,
      reason: input.reason,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Get(':exportId/download')
  @RequirePlatformPermission('platform:data:export')
  @RequireFreshAuth()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('exportId', 'Opaque short-lived export identifier')
  @ApiOperation({
    summary:
      'Stream an authenticated, short-lived export artifact (private, no-store, actor-bound)',
  })
  @ApiBinaryExportResponse(
    200,
    'Private short-lived CSV, XLSX, or ZIP export download'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async downloadExport(
    @Param('tenantId') rawTenantId: string,
    @Param('exportId') rawExportId: string,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Res() res: Response
  ): Promise<void> {
    const tenantId = parseOrThrow(resourceIdSchema, rawTenantId);
    const exportId = parseOrThrow(resourceIdSchema, rawExportId);
    const artifact = this.exportsRepo.getAuthenticatedExportDownload({
      tenantId,
      exportId,
      actorUid: identity.uid,
    });
    const safeName = artifact.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', artifact.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-SHA256', artifact.fileFingerprint);
    res.status(200).send(artifact.buffer);
  }
}
