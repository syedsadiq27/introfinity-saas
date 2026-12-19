import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { TenantRepository } from '../../infrastructure/firebase/tenant.repository';
import { CurrentIdentity } from '../identity/auth.decorators';
import type { VerifiedIdentity } from '../identity/identity.types';
import {
  listTenantAuditQuerySchema,
  patchTenantSettingsBodySchema,
} from './tenant.schemas';
import type {
  AuditLogRecord,
  TenantAuthenticatedRequest,
  TenantRecord,
  TenantRequestContext,
  TenantSettingsRecord,
  TenantSubscriptionRecord,
} from './tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from './tenant-context.guard';

@ApiTags('tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
export class TenantController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:settings:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Read tenant overview and settings' })
  @ApiZodResponse(
    200,
    'TenantOverviewResponse',
    'Tenant overview, settings, and subscription warning flag'
  )
  @ApiStandardErrors([401, 403])
  async getTenant(@CurrentTenantContext() ctx: TenantRequestContext): Promise<{
    tenant: TenantRecord;
    settings: TenantSettingsRecord | null;
    subscriptionWarning: boolean;
  }> {
    const settings = await this.tenantRepository.getTenantSettings(
      ctx.tenant.tenantId
    );
    return {
      tenant: ctx.tenant,
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch()
  @RequireTenantPermission('tenant:settings:write')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Update allowlisted tenant settings' })
  @ApiZodBody('UpdateTenantSettingsRequest')
  @ApiZodResponse(
    200,
    'UpdateTenantSettingsResponse',
    'Updated tenant settings'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: TenantSettingsRecord;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(patchTenantSettingsBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted settings field must be provided',
      });
    }
    const settings = await this.tenantRepository.updateTenantSettings({
      tenantId: ctx.tenant.tenantId,
      patch,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('subscription')
  @RequireTenantPermission('tenant:subscription:read', {
    allowOwnerWhenSuspendedOrCanceled: true,
  })
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Read tenant manual SaaS subscription status' })
  @ApiZodResponse(
    200,
    'TenantSubscriptionOverviewResponse',
    'Tenant lifecycle and subscription status'
  )
  @ApiStandardErrors([401, 403])
  async getSubscription(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    tenantStatus: TenantRecord['status'];
    subscription: TenantSubscriptionRecord | null;
    subscriptionWarning: boolean;
  }> {
    return {
      tenantStatus: ctx.tenant.status,
      subscription: ctx.subscription,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('audit')
  @RequireTenantPermission('tenant:audit:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'List tenant audit logs (cursor-paginated)' })
  @ApiZodQuery(listTenantAuditQuerySchema)
  @ApiZodResponse(
    200,
    'ListTenantAuditResponse',
    'Paginated tenant audit log entries'
  )
  @ApiStandardErrors([400, 401, 403])
  async listAuditLogs(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: AuditLogRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listTenantAuditQuerySchema, rawQuery);
    const result = await this.tenantRepository.listTenantAuditLogs({
      tenantId: ctx.tenant.tenantId,
      action: query.action,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
