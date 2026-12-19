import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import type { CustomerSelfContext } from '../../foundation/tenants/tenant.types';
import {
  CurrentCustomerSelfContext,
  RequireCustomerSelfAccess,
} from '../../foundation/tenants/tenant-context.guard';
import { GymMembershipRepository } from '../../infrastructure/firebase/gym-membership.repository';
import { GYM_PRODUCT_KEY } from './gym.permissions';
import { listGymMembershipHistoryQuerySchema } from './gym.schemas';
import type { GymMembershipRecord } from './gym.types';

@ApiTags('gym-customer-portal')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/customers/me/memberships')
export class GymCustomerSelfMembershipsController {
  constructor(
    @Inject(GymMembershipRepository)
    private readonly gymMemberships: GymMembershipRepository
  ) {}

  @Get()
  @RequireCustomerSelfAccess()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listGymMembershipHistoryQuerySchema)
  @ApiOperation({
    summary:
      'Read verified customer own gym memberships (requires gym product entitlement)',
  })
  @ApiZodResponse(
    200,
    'ListGymMembershipsResponse',
    'Paginated gym memberships for the verified linked customer'
  )
  @ApiStandardErrors([400, 401, 403])
  async listOwnMemberships(
    @CurrentCustomerSelfContext() ctx: CustomerSelfContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: GymMembershipRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    if (!ctx.subscription?.enabledProducts.includes(GYM_PRODUCT_KEY)) {
      throw new ForbiddenException({
        code: 'PRODUCT_ENTITLEMENT_REQUIRED',
        message: 'Product entitlement "gym" is not enabled for this tenant',
      });
    }
    const query = parseOrThrow(listGymMembershipHistoryQuerySchema, rawQuery);
    const result = await this.gymMemberships.listMembershipsForSelf({
      tenantId: ctx.tenant.tenantId,
      customerId: ctx.customerId,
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
