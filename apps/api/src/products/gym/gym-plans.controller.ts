import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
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
import { GymPlanRepository } from '../../infrastructure/firebase/gym-plan.repository';
import {
  createGymPlanBodySchema,
  listGymPlansQuerySchema,
  updateGymPlanBodySchema,
} from './gym.schemas';
import type { GymPlanRecord } from './gym.types';

@ApiTags('gym-plans')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/plans')
export class GymPlansController {
  constructor(
    @Inject(GymPlanRepository) private readonly gymPlans: GymPlanRepository
  ) {}

  @Get()
  @RequireTenantPermission('gym:plans:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listGymPlansQuerySchema)
  @ApiOperation({
    summary: 'List gym membership plans within caller scope (cursor-paginated)',
  })
  @ApiZodResponse(200, 'ListGymPlansResponse', 'Paginated gym membership plans')
  @ApiStandardErrors([400, 401, 403])
  async listPlans(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: GymPlanRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listGymPlansQuerySchema, rawQuery);
    const result = await this.gymPlans.listPlans({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      status: query.status,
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

  @Post()
  @RequireTenantPermission('gym:plans:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Create a gym membership plan (branch-scoped or tenant-wide with immutable currency resolution)',
  })
  @ApiZodBody('CreateGymPlanRequest')
  @ApiZodResponse(201, 'GymPlanResponse', 'Created gym membership plan')
  @ApiStandardErrors([400, 401, 403, 409])
  async createPlan(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    plan: GymPlanRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createGymPlanBodySchema, rawBody);
    const result = await this.gymPlans.createPlan({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      plan: result.plan,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':planId')
  @RequireTenantPermission('gym:plans:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('planId', 'Opaque plan identifier')
  @ApiOperation({ summary: 'Read a single gym membership plan within scope' })
  @ApiZodResponse(200, 'GymPlanResponse', 'Gym membership plan details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getPlan(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('planId') rawPlanId: string
  ): Promise<{
    plan: GymPlanRecord;
    subscriptionWarning: boolean;
  }> {
    const planId = parseOrThrow(resourceIdSchema, rawPlanId, 'Invalid planId');
    const plan = await this.gymPlans.getPlan({
      tenantId: ctx.tenant.tenantId,
      planId,
      actorScope: ctx.membership.scope,
    });
    return {
      plan,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch(':planId')
  @RequireTenantPermission('gym:plans:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('planId', 'Opaque plan identifier')
  @ApiOperation({
    summary:
      'Update an active gym membership plan (does not mutate historical membership snapshots)',
  })
  @ApiZodBody('UpdateGymPlanRequest')
  @ApiZodResponse(200, 'GymPlanResponse', 'Updated gym membership plan')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updatePlan(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('planId') rawPlanId: string,
    @Body() rawBody: unknown
  ): Promise<{
    plan: GymPlanRecord;
    subscriptionWarning: boolean;
  }> {
    const planId = parseOrThrow(resourceIdSchema, rawPlanId, 'Invalid planId');
    const patch = parseOrThrow(updateGymPlanBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted plan field must be provided',
      });
    }
    const plan = await this.gymPlans.updatePlan({
      tenantId: ctx.tenant.tenantId,
      planId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      plan,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':planId/archive')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:plans:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('planId', 'Opaque plan identifier')
  @ApiOperation({
    summary:
      'Archive a gym membership plan (prevents new enrollments while preserving history)',
  })
  @ApiZodResponse(200, 'GymPlanResponse', 'Archived gym membership plan')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async archivePlan(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('planId') rawPlanId: string
  ): Promise<{
    plan: GymPlanRecord;
    subscriptionWarning: boolean;
  }> {
    const planId = parseOrThrow(resourceIdSchema, rawPlanId, 'Invalid planId');
    const plan = await this.gymPlans.transitionPlanStatus({
      tenantId: ctx.tenant.tenantId,
      planId,
      targetStatus: 'archived',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      plan,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':planId/reactivate')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:plans:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('planId', 'Opaque plan identifier')
  @ApiOperation({ summary: 'Reactivate an archived gym membership plan' })
  @ApiZodResponse(200, 'GymPlanResponse', 'Reactivated gym membership plan')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async reactivatePlan(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('planId') rawPlanId: string
  ): Promise<{
    plan: GymPlanRecord;
    subscriptionWarning: boolean;
  }> {
    const planId = parseOrThrow(resourceIdSchema, rawPlanId, 'Invalid planId');
    const plan = await this.gymPlans.transitionPlanStatus({
      tenantId: ctx.tenant.tenantId,
      planId,
      targetStatus: 'active',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      plan,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
