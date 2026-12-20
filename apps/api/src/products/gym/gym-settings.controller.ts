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
import type { TenantLocalizationDefaults } from '../../business/branches/branches.types';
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
import { GymRepository } from '../../infrastructure/firebase/gym.repository';
import { patchGymSettingsBodySchema } from './gym.schemas';
import type { GymSettingsRecord } from './gym.types';

@ApiTags('gym-settings')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/settings')
export class GymSettingsController {
  constructor(
    @Inject(GymRepository)
    private readonly gymRepository: GymRepository
  ) {}

  @Get()
  @RequireTenantPermission('gym:settings:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Read gym product receipt settings (returns neutral defaults without writing when unset)',
  })
  @ApiZodResponse(
    200,
    'GymSettingsResponse',
    'Gym product receipt settings and tenant localization defaults'
  )
  @ApiStandardErrors([401, 403])
  async getSettings(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    settings: GymSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
    subscriptionWarning: boolean;
  }> {
    const result = await this.gymRepository.getGymSettings({
      tenantId: ctx.tenant.tenantId,
    });
    return {
      settings: result.settings,
      tenantDefaults: result.tenantDefaults,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch()
  @RequireTenantPermission('gym:settings:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Persist allowlisted gym product receipt settings (tenant-wide authority required)',
  })
  @ApiZodBody('UpdateGymSettingsRequest')
  @ApiZodResponse(
    200,
    'GymSettingsResponse',
    'Updated gym product receipt settings and tenant localization defaults'
  )
  @ApiStandardErrors([400, 401, 403])
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: GymSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(patchGymSettingsBodySchema, rawBody);
    const hasReceiptChange =
      patch.receipt !== undefined &&
      (patch.receipt.prefix !== undefined ||
        patch.receipt.footerNote !== undefined);
    const hasReminderChange =
      patch.reminders !== undefined &&
      (patch.reminders.enabled !== undefined ||
        patch.reminders.offsetsDays !== undefined ||
        patch.reminders.automatedDispatchEnabled !== undefined);
    if (!hasReceiptChange && !hasReminderChange) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted gym setting field must be provided',
      });
    }
    const result = await this.gymRepository.updateGymSettings({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      settings: result.settings,
      tenantDefaults: result.tenantDefaults,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
