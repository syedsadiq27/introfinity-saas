import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import {
  CurrentIdentity,
  RequireRevocationCheck,
} from '../../foundation/identity/auth.decorators';
import type { VerifiedIdentity } from '../../foundation/identity/identity.types';
import type {
  TenantAuthenticatedRequest,
  TenantRequestContext,
} from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { BusinessSettingsRepository } from '../../infrastructure/firebase/business-settings.repository';
import type { TenantLocalizationDefaults } from '../branches/branches.types';
import { patchBusinessSettingsBodySchema } from './business-settings.schemas';
import type { BusinessSettingsRecord } from './business-settings.types';

@ApiTags('business-settings')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/business/settings')
export class BusinessSettingsController {
  constructor(
    @Inject(BusinessSettingsRepository)
    private readonly businessSettingsRepository: BusinessSettingsRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:settings:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Read shared business settings (returns neutral defaults without writing when unset)',
  })
  @ApiZodResponse(
    200,
    'BusinessSettingsResponse',
    'Shared business settings and tenant localization defaults'
  )
  @ApiStandardErrors([401, 403])
  async getSettings(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    settings: BusinessSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
    subscriptionWarning: boolean;
  }> {
    const result = await this.businessSettingsRepository.getBusinessSettings({
      tenantId: ctx.tenant.tenantId,
    });
    return {
      settings: result.settings,
      tenantDefaults: result.tenantDefaults,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch()
  @RequireTenantPermission('tenant:settings:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Persist allowlisted shared business settings (tenant-wide authority required)',
  })
  @ApiZodBody('UpdateBusinessSettingsRequest')
  @ApiZodResponse(
    200,
    'BusinessSettingsResponse',
    'Updated shared business settings and tenant localization defaults'
  )
  @ApiStandardErrors([400, 401, 403])
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: BusinessSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(patchBusinessSettingsBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'At least one allowlisted business settings field must be provided',
      });
    }
    const result = await this.businessSettingsRepository.updateBusinessSettings(
      {
        tenantId: ctx.tenant.tenantId,
        actorUid: identity.uid,
        requestId: request.requestId ?? 'unknown',
        patch,
      }
    );
    return {
      settings: result.settings,
      tenantDefaults: result.tenantDefaults,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
