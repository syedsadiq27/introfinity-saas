import {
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
import { GymMembershipRepository } from '../../infrastructure/firebase/gym-membership.repository';
import {
  cancelGymMembershipBodySchema,
  enrollGymMembershipBodySchema,
  gymMembershipsSummaryQuerySchema,
  listGymMembershipHistoryQuerySchema,
  listGymMembershipsQuerySchema,
  renewGymMembershipBodySchema,
} from './gym.schemas';
import type {
  GymMembershipHistoryEvent,
  GymMembershipRecord,
  GymMembershipsSummary,
} from './gym.types';

@ApiTags('gym-memberships')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/memberships')
export class GymMembershipsController {
  constructor(
    @Inject(GymMembershipRepository)
    private readonly gymMemberships: GymMembershipRepository
  ) {}

  @Get()
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listGymMembershipsQuerySchema)
  @ApiOperation({
    summary:
      'List gym customer memberships within caller branch scope (cursor-paginated)',
  })
  @ApiZodResponse(
    200,
    'ListGymMembershipsResponse',
    'Paginated gym memberships with branch-timezone effective status'
  )
  @ApiStandardErrors([400, 401, 403])
  async listMemberships(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: GymMembershipRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listGymMembershipsQuerySchema, rawQuery);
    const parsedCustomerIds = query.customerIds
      ? query.customerIds
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
          .slice(0, 50)
      : undefined;
    const result = await this.gymMemberships.listMemberships({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      customerIds: parsedCustomerIds,
      planId: query.planId,
      q: query.q,
      status: query.status,
      effectiveStatus: query.effectiveStatus,
      expiringWithinDays: query.expiringWithinDays,
      expiryWindow: query.expiryWindow,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: {
        limit: query.limit,
        nextCursor: result.nextCursor,
      },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('summary')
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(gymMembershipsSummaryQuerySchema)
  @ApiOperation({
    summary:
      'Summarize gym membership counts within caller branch scope independent of pagination',
  })
  @ApiZodResponse(
    200,
    'GymMembershipsSummaryResponse',
    'Branch-scoped gym membership counts'
  )
  @ApiStandardErrors([400, 401, 403])
  async getMembershipsSummary(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    summary: GymMembershipsSummary;
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(gymMembershipsSummaryQuerySchema, rawQuery);
    const summary = await this.gymMemberships.getMembershipsSummary({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
    });
    return {
      summary,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post()
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Enroll an active customer into an active gym plan with immutable plan & pricing snapshot',
  })
  @ApiZodBody('EnrollGymMembershipRequest')
  @ApiZodResponse(201, 'GymMembershipResponse', 'Enrolled gym membership')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async enrollMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(enrollGymMembershipBodySchema, rawBody);
    const result = await this.gymMemberships.enrollMembership({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      membership: result.membership,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':membershipId')
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiOperation({
    summary: 'Read a single gym membership within caller branch scope',
  })
  @ApiZodResponse(200, 'GymMembershipResponse', 'Gym membership details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getMembership(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('membershipId') rawMembershipId: string
  ): Promise<{
    membership: GymMembershipRecord;
    subscriptionWarning: boolean;
  }> {
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const membership = await this.gymMemberships.getMembership({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorScope: ctx.membership.scope,
    });
    return {
      membership,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':membershipId/renew')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Renew a non-canceled gym membership using branch-timezone chaining and a fresh immutable plan snapshot',
  })
  @ApiZodBody('RenewGymMembershipRequest')
  @ApiZodResponse(200, 'GymMembershipResponse', 'Renewed gym membership')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async renewMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Param('membershipId') rawMembershipId: string,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const input = parseOrThrow(renewGymMembershipBodySchema, rawBody ?? {});
    const result = await this.gymMemberships.renewMembership({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      membership: result.membership,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':membershipId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiOperation({
    summary:
      'Cancel a non-canceled gym membership and append an immutable history event',
  })
  @ApiZodBody('CancelGymMembershipRequest')
  @ApiZodResponse(200, 'GymMembershipResponse', 'Canceled gym membership')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async cancelMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('membershipId') rawMembershipId: string,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    subscriptionWarning: boolean;
  }> {
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const input = parseOrThrow(cancelGymMembershipBodySchema, rawBody ?? {});
    const membership = await this.gymMemberships.cancelMembership({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      reason: input.reason,
    });
    return {
      membership,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':membershipId/history')
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiZodQuery(listGymMembershipHistoryQuerySchema)
  @ApiOperation({
    summary:
      'Read chronological immutable history events (enrollments, renewals, cancellations) for a gym membership',
  })
  @ApiZodResponse(
    200,
    'ListGymMembershipHistoryResponse',
    'Chronological membership history events'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listHistory(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('membershipId') rawMembershipId: string,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: GymMembershipHistoryEvent[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const query = parseOrThrow(listGymMembershipHistoryQuerySchema, rawQuery);
    const result = await this.gymMemberships.listMembershipHistory({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorScope: ctx.membership.scope,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: {
        limit: query.limit,
        nextCursor: result.nextCursor,
      },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
