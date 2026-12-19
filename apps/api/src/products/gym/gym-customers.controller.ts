import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { resourceIdSchema } from '../../common/api-schemas';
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
import { GymCustomerProfileRepository } from '../../infrastructure/firebase/gym-customer-profile.repository';
import { patchGymCustomerProfileBodySchema } from './gym.schemas';
import type { GymCustomerProfileRecord } from './gym.types';

@ApiTags('gym-customers')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/customers')
export class GymCustomersController {
  constructor(
    @Inject(GymCustomerProfileRepository)
    private readonly gymCustomerProfiles: GymCustomerProfileRepository
  ) {}

  @Get(':customerId/profile')
  @RequireTenantPermission('gym:customers:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Read gym-specific customer profile attributes within caller scope (zero writes when unset)',
  })
  @ApiZodResponse(
    200,
    'GymCustomerProfileResponse',
    'Gym-specific customer profile attributes'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async getProfile(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('customerId') rawCustomerId: string
  ): Promise<{
    profile: GymCustomerProfileRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const canReadHealthNotes =
      (ctx.role.isSystem && ctx.role.roleId === 'owner') ||
      ctx.role.permissions.includes('gym:health_notes:read');
    const profile = await this.gymCustomerProfiles.getProfile({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorScope: ctx.membership.scope,
      canReadHealthNotes,
    });
    return {
      profile,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch(':customerId/profile')
  @RequireTenantPermission('gym:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Update gym-specific customer profile attributes within caller branch scope',
  })
  @ApiZodBody('UpdateGymCustomerProfileRequest')
  @ApiZodResponse(
    200,
    'GymCustomerProfileResponse',
    'Updated gym-specific customer profile attributes'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updateProfile(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string,
    @Body() rawBody: unknown
  ): Promise<{
    profile: GymCustomerProfileRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const patch = parseOrThrow(patchGymCustomerProfileBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'At least one allowlisted gym customer profile field must be provided',
      });
    }
    const canWriteHealthNotes =
      (ctx.role.isSystem && ctx.role.roleId === 'owner') ||
      ctx.role.permissions.includes('gym:health_notes:write');
    if (patch.healthNotes !== undefined && !canWriteHealthNotes) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Explicit gym:health_notes:write permission is required to modify health notes',
      });
    }
    const profile = await this.gymCustomerProfiles.updateProfile({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      profile,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
