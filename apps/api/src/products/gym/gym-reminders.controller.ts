import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { NotificationDeliveryRecord } from '../../business/notifications/notifications.types';
import {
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
import { GymRemindersRepository } from '../../infrastructure/firebase/gym-reminders.repository';
import type { GymRenewalReminderQueueResponse } from './gym-reminder-policy';
import {
  dispatchGymRemindersBodySchema,
  gymReminderQueueQuerySchema,
} from './gym-reminders.schemas';

@ApiTags('gym-reminders')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/reminders')
export class GymRemindersController {
  constructor(
    @Inject(GymRemindersRepository)
    private readonly gymRemindersRepository: GymRemindersRepository
  ) {}

  @Get('queue')
  @RequireTenantPermission('gym:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Evaluate branch-timezone-aware gym renewal reminders due today and upcoming within 7 days',
  })
  @ApiZodQuery(gymReminderQueueQuerySchema)
  @ApiZodResponse(
    200,
    'GymReminderQueueResponse',
    'Branch-scoped due and upcoming gym renewal reminders with suppression status'
  )
  @ApiStandardErrors([400, 401, 403])
  async getQueue(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    queue: GymRenewalReminderQueueResponse;
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(gymReminderQueueQuerySchema, rawQuery);
    const queue = await this.gymRemindersRepository.getRenewalReminderQueue({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      includeSuppressed: query.includeSuppressed,
      asOfDate: query.asOfDate,
    });
    return {
      queue,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('dispatch')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Dispatch eligible due gym renewal reminders through the deterministic local NotificationPort with cycle duplicate prevention',
  })
  @ApiZodBody('DispatchGymRemindersRequest')
  @ApiZodResponse(
    200,
    'DispatchGymRemindersResponse',
    'Dispatch outcome summary and recorded deliveries'
  )
  @ApiStandardErrors([400, 401, 403, 409])
  async dispatchDueReminders(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    summary: {
      processedCount: number;
      deliveredCount: number;
      retryingCount: number;
      failedCount: number;
      skippedDuplicateCount: number;
      suppressedCount: number;
    };
    deliveries: NotificationDeliveryRecord[];
    subscriptionWarning: boolean;
  }> {
    const body = parseOrThrow(dispatchGymRemindersBodySchema, rawBody ?? {});
    const result =
      await this.gymRemindersRepository.dispatchDueRenewalReminders({
        tenantId: ctx.tenant.tenantId,
        actorUid: identity.uid,
        actorScope: ctx.membership.scope,
        requestId: request.requestId ?? 'unknown',
        branchId: body.branchId,
        asOfDate: body.asOfDate,
        limit: body.limit,
      });
    return {
      summary: result.summary,
      deliveries: result.deliveries,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
