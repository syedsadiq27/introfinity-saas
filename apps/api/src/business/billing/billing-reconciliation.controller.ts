import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { RequireRevocationCheck } from '../../foundation/identity/auth.decorators';
import type { TenantRequestContext } from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { BillingReconciliationRepository } from '../../infrastructure/firebase/billing-reconciliation.repository';
import { reconciliationQuerySchema } from './billing.schemas';
import type { BillingReconciliationReport } from './billing.types';

@ApiTags('billing')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/billing/reconciliation')
export class BillingReconciliationController {
  constructor(
    @Inject(BillingReconciliationRepository)
    private readonly reconciliation: BillingReconciliationRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:billing_reconciliation:read')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(reconciliationQuerySchema)
  @ApiOperation({
    summary:
      'Run deterministic financial reconciliation verifying balanced ledger entries, invoice/payment projections, and historical account reconstructions',
  })
  @ApiZodResponse(
    200,
    'BillingReconciliationResponse',
    'Financial reconciliation report'
  )
  @ApiStandardErrors([400, 401, 403])
  async getReconciliation(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    reconciliation: BillingReconciliationReport;
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(reconciliationQuerySchema, rawQuery);
    const report = await this.reconciliation.runReconciliation({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
    });
    return {
      reconciliation: report,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
