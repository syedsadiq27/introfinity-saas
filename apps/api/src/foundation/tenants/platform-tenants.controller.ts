import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { parseOrThrow } from '../../common/validation';
import {
  type ProvisionTenantResponse,
  TenantRepository,
} from '../../infrastructure/firebase/tenant.repository';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequirePlatformPermission,
} from '../identity/auth.decorators';
import type {
  AuthenticatedRequest,
  VerifiedIdentity,
} from '../identity/identity.types';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../notifications/notification.port';
import {
  type AuditLogRecord,
  type OwnerInvitationSummary,
  SUBSCRIPTION_STATUSES,
  TENANT_STATUSES,
  type TenantRecord,
  type TenantSettingsRecord,
  type TenantSubscriptionRecord,
} from './tenant.types';

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency-Key header is required')
  .max(128);

const tenantIdParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

const listTenantsQuerySchema = z.object({
  status: z.enum(TENANT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

const provisionTenantBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    ownerEmail: z.string().trim().email().max(254),
    timezone: z.string().trim().min(2).max(64).default('UTC'),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .default('USD'),
    locale: z.string().trim().min(2).max(32).default('en-US'),
    planCode: z.string().trim().min(1).max(64).default('starter'),
    subscriptionStatus: z.enum(['trial', 'active']).default('trial'),
  })
  .strict();

const lifecycleBodySchema = z
  .object({
    status: z.enum(['active', 'suspended', 'archived']),
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .strict();

const subscriptionBodySchema = z
  .object({
    planCode: z.string().trim().min(1).max(64),
    status: z.enum(SUBSCRIPTION_STATUSES),
    effectiveUntil: z.string().datetime().nullable().optional(),
  })
  .strict();

const ownerInvitationBodySchema = z
  .object({
    kind: z.enum(['owner_bootstrap', 'owner_recovery']),
    recipientEmail: z.string().trim().email().max(254),
    verificationNote: z.string().trim().min(1).max(240).nullable().optional(),
  })
  .strict();

const listAuditQuerySchema = z.object({
  tenantId: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

@ApiTags('platform-tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/tenants')
@RequirePlatformPermission('platform:tenants:read')
export class PlatformTenantsController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort
  ) {}

  @Get()
  @RequirePlatformPermission('platform:tenants:read')
  @ApiOperation({ summary: 'List tenants (cursor-paginated)' })
  @ApiOkResponse({ description: 'Paginated tenants' })
  async listTenants(@Query() rawQuery: unknown): Promise<{
    data: TenantRecord[];
    page: { nextCursor: string | null; limit: number };
  }> {
    const query = parseOrThrow(listTenantsQuerySchema, rawQuery);
    const result = await this.tenantRepository.listTenants(query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
    };
  }

  @Post()
  @RequirePlatformPermission('platform:tenants:create')
  @RequireFreshAuth()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Provision a pending tenant and initial owner bootstrap invite',
  })
  async provisionTenant(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<ProvisionTenantResponse> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(provisionTenantBodySchema, rawBody);
    const result = await this.tenantRepository.provisionTenant({
      ...input,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });

    if (!result.replayed && result.notification) {
      await this.notifications.sendInvitation(result.notification);
    }

    return result.body;
  }

  @Get(':tenantId')
  @RequirePlatformPermission('platform:tenants:read')
  @ApiOperation({ summary: 'View tenant metadata, settings, and subscription' })
  async getTenant(@Param('tenantId') rawTenantId: string): Promise<{
    tenant: TenantRecord;
    settings: TenantSettingsRecord | null;
    subscription: TenantSubscriptionRecord | null;
  }> {
    const tenantId = parseOrThrow(
      tenantIdParamSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    return this.tenantRepository.getTenantSummary(tenantId);
  }

  @Post(':tenantId/lifecycle')
  @RequirePlatformPermission('platform:tenants:lifecycle')
  @RequireFreshAuth()
  @ApiOperation({ summary: 'Transition tenant lifecycle state' })
  async transitionLifecycle(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Body() rawBody: unknown
  ): Promise<{ tenant: TenantRecord }> {
    const tenantId = parseOrThrow(
      tenantIdParamSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const input = parseOrThrow(lifecycleBodySchema, rawBody);
    const tenant = await this.tenantRepository.transitionTenantLifecycle({
      tenantId,
      targetStatus: input.status,
      reason: input.reason,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { tenant };
  }

  @Put(':tenantId/subscription')
  @RequirePlatformPermission('platform:subscriptions:write')
  @RequireFreshAuth()
  @ApiOperation({ summary: 'Set manual v1 SaaS subscription status' })
  async setSubscription(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Body() rawBody: unknown
  ): Promise<{ subscription: TenantSubscriptionRecord }> {
    const tenantId = parseOrThrow(
      tenantIdParamSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const input = parseOrThrow(subscriptionBodySchema, rawBody);
    const subscription = await this.tenantRepository.setTenantSubscription({
      tenantId,
      planCode: input.planCode,
      status: input.status,
      effectiveUntil: input.effectiveUntil ?? null,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { subscription };
  }

  @Post(':tenantId/invitations/owner')
  @RequirePlatformPermission(
    'platform:tenants:create',
    'platform:tenants:recover_owner'
  )
  @RequireFreshAuth()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Re-issue owner bootstrap or audited owner recovery invitation',
  })
  async issueOwnerInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const tenantId = parseOrThrow(
      tenantIdParamSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(ownerInvitationBodySchema, rawBody);

    const adminPerms = request.platformAdmin?.permissions ?? [];
    if (
      input.kind === 'owner_bootstrap' &&
      !adminPerms.includes('platform:tenants:create')
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'platform:tenants:create is required to re-issue owner bootstrap invitations',
      });
    }
    if (input.kind === 'owner_recovery') {
      if (!adminPerms.includes('platform:tenants:recover_owner')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'platform:tenants:recover_owner is required for owner recovery invitations',
        });
      }
      if (!input.verificationNote?.trim()) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Owner recovery requires a non-PII verificationNote',
        });
      }
    }

    const result = await this.tenantRepository.issueOwnerInvitation({
      tenantId,
      kind: input.kind,
      recipientEmail: input.recipientEmail,
      verificationNote: input.verificationNote?.trim() ?? null,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });

    if (!result.replayed && result.notification) {
      await this.notifications.sendInvitation(result.notification);
    }

    return result.body;
  }
}

@ApiTags('platform-audit')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/audit')
@RequirePlatformPermission('platform:audit:read')
export class PlatformAuditController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  @Get()
  @ApiOperation({ summary: 'List platform audit logs (cursor-paginated)' })
  async listAuditLogs(@Query() rawQuery: unknown): Promise<{
    data: AuditLogRecord[];
    page: { nextCursor: string | null; limit: number };
  }> {
    const query = parseOrThrow(listAuditQuerySchema, rawQuery);
    const result = await this.tenantRepository.listPlatformAuditLogs(query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
    };
  }
}
