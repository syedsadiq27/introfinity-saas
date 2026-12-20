import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import type { TenantRequestContext } from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { GymAnalyticsRepository } from '../../infrastructure/firebase/gym-analytics.repository';
import { gymMembershipAnalyticsQuerySchema } from './gym-analytics.schemas';
import type { GymMembershipAnalyticsResponse } from './gym-analytics.types';

@ApiTags('gym')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/analytics')
export class GymAnalyticsController {
  constructor(
    @Inject(GymAnalyticsRepository)
    private readonly analytics: GymAnalyticsRepository
  ) {}

  @Get('memberships')
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(gymMembershipAnalyticsQuerySchema)
  @ApiOperation({
    summary:
      'Server-side gym membership analytics with enrollments, renewals, expiry windows, plan breakdown, and branch comparison',
  })
  @ApiZodResponse(
    200,
    'GymMembershipAnalyticsResponse',
    'Server-side gym membership analytics'
  )
  @ApiStandardErrors([400, 401, 403])
  async getMembershipAnalytics(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<
    GymMembershipAnalyticsResponse & { subscriptionWarning: boolean }
  > {
    const query = parseOrThrow(gymMembershipAnalyticsQuerySchema, rawQuery);
    const report = await this.analytics.getMembershipAnalytics({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      period: query.period,
      from: query.from,
      to: query.to,
      branchId: query.branchId,
    });
    return {
      ...report,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
