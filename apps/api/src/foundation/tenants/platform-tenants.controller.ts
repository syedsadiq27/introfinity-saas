import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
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
import { InvitationRepository } from '../../infrastructure/firebase/invitation.repository';
import {
  type ProvisionTenantResponse,
  TenantRepository,
} from '../../infrastructure/firebase/tenant.repository';
import { getRegisteredProductKeys } from '../access-control/access-policy';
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
import type { PlatformOverviewSummary } from './platform-overview-policy';
import {
  lifecycleBodySchema,
  listPlatformAuditQuerySchema,
  listSubscriptionHistoryQuerySchema,
  listTenantsQuerySchema,
  ownerInvitationBodySchema,
  provisionTenantBodySchema,
  subscriptionBodySchema,
} from './tenant.schemas';
import type {
  AuditLogRecord,
  OwnerInvitationSummary,
  TenantRecord,
  TenantSettingsRecord,
  TenantSubscriptionRecord,
} from './tenant.types';

@ApiTags('platform-tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/tenants')
@RequirePlatformPermission('platform:tenants:read')
export class PlatformTenantsController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository,
    @Inject(InvitationRepository)
    private readonly invitationRepository: InvitationRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort
  ) {}

  @Get()
  @RequirePlatformPermission('platform:tenants:read')
  @ApiOperation({ summary: 'List tenants (cursor-paginated)' })
  @ApiZodQuery(listTenantsQuerySchema)
  @ApiZodResponse(200, 'ListTenantsResponse', 'Paginated tenants')
  @ApiStandardErrors([400, 401, 403])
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
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary: 'Provision a pending tenant and initial owner bootstrap invite',
  })
  @ApiZodBody('ProvisionTenantRequest')
  @ApiZodResponse(
    201,
    'ProvisionTenantResponse',
    'Provisioned pending tenant, settings, subscription, and owner bootstrap invitation summary'
  )
  @ApiStandardErrors([400, 401, 403, 409])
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'View tenant metadata, settings, and subscription' })
  @ApiZodResponse(
    200,
    'PlatformTenantSummaryResponse',
    'Tenant metadata, settings, and subscription'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async getTenant(@Param('tenantId') rawTenantId: string): Promise<{
    tenant: TenantRecord;
    settings: TenantSettingsRecord | null;
    subscription: TenantSubscriptionRecord | null;
  }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    return this.tenantRepository.getTenantSummary(tenantId);
  }

  @Post(':tenantId/lifecycle')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('platform:tenants:lifecycle')
  @RequireFreshAuth()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Transition tenant lifecycle state' })
  @ApiZodBody('TransitionTenantLifecycleRequest')
  @ApiZodResponse(200, 'TenantRecordResponse', 'Updated tenant record')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async transitionLifecycle(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Body() rawBody: unknown
  ): Promise<{ tenant: TenantRecord }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Set manual v1 SaaS subscription status' })
  @ApiZodBody('SetTenantSubscriptionRequest')
  @ApiZodResponse(
    200,
    'TenantSubscriptionResponse',
    'Updated tenant subscription record'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async setSubscription(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Body() rawBody: unknown
  ): Promise<{ subscription: TenantSubscriptionRecord }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const input = parseOrThrow(subscriptionBodySchema, rawBody);
    const subscription = await this.tenantRepository.setTenantSubscription({
      tenantId,
      planCode: input.planCode,
      status: input.status,
      enabledProducts: input.enabledProducts,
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary: 'Re-issue owner bootstrap or audited owner recovery invitation',
  })
  @ApiZodBody('IssueOwnerInvitationRequest')
  @ApiZodResponse(201, 'InvitationResponse', 'Issued owner invitation summary')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async issueOwnerInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('tenantId') rawTenantId: string,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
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

    const result = await this.invitationRepository.issueOwnerInvitation({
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

  @Get(':tenantId/owner-invitations')
  @RequirePlatformPermission('platform:tenants:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List owner onboarding and recovery invitations for a tenant',
  })
  @ApiZodResponse(
    200,
    'ListOwnerInvitationsResponse',
    'Owner bootstrap and recovery invitations for the tenant'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listOwnerInvitations(
    @Param('tenantId') rawTenantId: string
  ): Promise<{ data: OwnerInvitationSummary[] }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const data =
      await this.tenantRepository.listTenantOwnerInvitations(tenantId);
    return { data };
  }

  @Get(':tenantId/subscription-history')
  @RequirePlatformPermission(
    'platform:tenants:read',
    'platform:subscriptions:write'
  )
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List subscription and product entitlement change history for a tenant',
  })
  @ApiZodQuery(listSubscriptionHistoryQuerySchema)
  @ApiZodResponse(
    200,
    'ListAuditLogsResponse',
    'Paginated subscription and entitlement audit entries for the tenant'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listSubscriptionHistory(
    @Param('tenantId') rawTenantId: string,
    @Query() rawQuery: unknown
  ): Promise<{
    data: AuditLogRecord[];
    page: { nextCursor: string | null; limit: number };
  }> {
    const tenantId = parseOrThrow(
      resourceIdSchema,
      rawTenantId,
      'Invalid tenant ID'
    );
    const query = parseOrThrow(listSubscriptionHistoryQuerySchema, rawQuery);
    const result = await this.tenantRepository.listTenantSubscriptionHistory({
      tenantId,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
    };
  }
}

@ApiTags('platform-tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/overview')
@RequirePlatformPermission('platform:tenants:read')
export class PlatformOverviewController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Get aggregate tenant counts, subscription status, upcoming expirations, and product adoption',
  })
  @ApiZodResponse(
    200,
    'PlatformOverviewResponse',
    'Aggregate platform operational overview'
  )
  @ApiStandardErrors([401, 403])
  async getOverview(): Promise<PlatformOverviewSummary> {
    return this.tenantRepository.getPlatformOverview(
      getRegisteredProductKeys()
    );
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
  @ApiZodQuery(listPlatformAuditQuerySchema)
  @ApiZodResponse(
    200,
    'ListAuditLogsResponse',
    'Paginated platform audit log entries'
  )
  @ApiStandardErrors([400, 401, 403])
  async listAuditLogs(@Query() rawQuery: unknown): Promise<{
    data: AuditLogRecord[];
    page: { nextCursor: string | null; limit: number };
  }> {
    const query = parseOrThrow(listPlatformAuditQuerySchema, rawQuery);
    const result = await this.tenantRepository.listPlatformAuditLogs(query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
    };
  }
}
