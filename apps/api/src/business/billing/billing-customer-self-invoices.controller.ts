import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { cursorPaginationQueryShape } from '../../common/api-schemas';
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
import { BillingInvoiceRepository } from '../../infrastructure/firebase/billing-invoice.repository';
import type { InvoiceRecord } from './billing.types';

const selfInvoicesQuerySchema = z.object({
  ...cursorPaginationQueryShape,
});

@ApiTags('customer-portal')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/customers/me/invoices')
export class BillingCustomerSelfInvoicesController {
  constructor(
    @Inject(BillingInvoiceRepository)
    private readonly billingInvoices: BillingInvoiceRepository
  ) {}

  @Get()
  @RequireCustomerSelfAccess()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(selfInvoicesQuerySchema)
  @ApiOperation({
    summary: 'Read own billing invoices for a verified linked customer',
  })
  @ApiZodResponse(200, 'ListInvoicesResponse', 'Paginated customer invoices')
  @ApiStandardErrors([400, 401, 403])
  async listOwnInvoices(
    @CurrentCustomerSelfContext() ctx: CustomerSelfContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: InvoiceRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(selfInvoicesQuerySchema, rawQuery);
    const result = await this.billingInvoices.listInvoicesForSelf({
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
