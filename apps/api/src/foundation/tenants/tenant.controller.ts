import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { parseOrThrow } from '../../common/validation';
import { TenantRepository } from '../../infrastructure/firebase/tenant.repository';
import { CurrentIdentity } from '../identity/auth.decorators';
import type { VerifiedIdentity } from '../identity/identity.types';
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
  TenantContextGuard,
} from './tenant-context.guard';

const patchSettingsBodySchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    timezone: z.string().trim().min(2).max(64).optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    locale: z.string().trim().min(2).max(32).optional(),
  })
  .strict();

const listTenantAuditQuerySchema = z.object({
  action: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

@ApiTags('tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
@UseGuards(TenantContextGuard)
export class TenantController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:settings:read')
  @ApiOperation({ summary: 'Read tenant overview and settings' })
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
  @ApiOperation({ summary: 'Update allowlisted tenant settings' })
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: TenantSettingsRecord;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(patchSettingsBodySchema, rawBody);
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
  @ApiOperation({ summary: 'Read tenant manual SaaS subscription status' })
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
  @ApiOperation({ summary: 'List tenant audit logs (cursor-paginated)' })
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
