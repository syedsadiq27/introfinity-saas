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
import { BillingPaymentRepository } from '../../infrastructure/firebase/billing-payment.repository';
import {
  applyCustomerCreditBodySchema,
  listHistoricalReceiptsQuerySchema,
  listOpeningBalancesQuerySchema,
  listPaymentsQuerySchema,
  recordPaymentBodySchema,
} from './billing.schemas';
import type {
  HistoricalReceiptRecord,
  PaymentAllocationRecord,
  PaymentRecord,
} from './billing.types';

@ApiTags('billing')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/billing')
export class BillingPaymentsController {
  constructor(
    @Inject(BillingPaymentRepository)
    private readonly billingPayments: BillingPaymentRepository
  ) {}

  @Get('payments')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listPaymentsQuerySchema)
  @ApiOperation({
    summary:
      'List recorded payments within caller branch scope (cursor-paginated)',
  })
  @ApiZodResponse(200, 'ListPaymentsResponse', 'Paginated payments')
  @ApiStandardErrors([400, 401, 403])
  async listPayments(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: PaymentRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listPaymentsQuerySchema, rawQuery);
    const result = await this.billingPayments.listPayments({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      status: query.status,
      method: query.method,
      from: query.from,
      to: query.to,
      q: query.q,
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

  @Get('historical-receipts')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listHistoricalReceiptsQuerySchema)
  @ApiOperation({
    summary:
      'List read-only migrated historical receipts within caller branch scope (cursor-paginated)',
  })
  @ApiZodResponse(
    200,
    'ListHistoricalReceiptsResponse',
    'Paginated read-only historical receipts'
  )
  @ApiStandardErrors([400, 401, 403])
  async listHistoricalReceipts(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: HistoricalReceiptRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listHistoricalReceiptsQuerySchema, rawQuery);
    const result = await this.billingPayments.listHistoricalReceipts({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      method: query.method,
      resolutionStatus: query.resolutionStatus,
      from: query.from,
      to: query.to,
      q: query.q,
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

  @Post('payments')
  @RequireTenantPermission('tenant:payments:record')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Record an immutable payment, allocate to zero or more invoices, and credit any overpayment to customer balance',
  })
  @ApiZodBody('RecordPaymentRequest')
  @ApiZodResponse(201, 'PaymentResponse', 'Recorded payment and allocations')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async recordPayment(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    payment: PaymentRecord;
    allocations: PaymentAllocationRecord[];
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(recordPaymentBodySchema, rawBody);
    const result = await this.billingPayments.recordPayment({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      payment: result.payment,
      allocations: result.allocations,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('payments/:paymentId')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('paymentId', 'Opaque payment identifier')
  @ApiOperation({
    summary: 'Read a recorded payment and its invoice allocations',
  })
  @ApiZodResponse(200, 'PaymentResponse', 'Payment details and allocations')
  @ApiStandardErrors([400, 401, 403, 404])
  async getPayment(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('paymentId') rawPaymentId: string
  ): Promise<{
    payment: PaymentRecord;
    allocations: PaymentAllocationRecord[];
    subscriptionWarning: boolean;
  }> {
    const paymentId = parseOrThrow(
      resourceIdSchema,
      rawPaymentId,
      'Invalid paymentId'
    );
    const result = await this.billingPayments.getPayment({
      tenantId: ctx.tenant.tenantId,
      paymentId,
      actorScope: ctx.membership.scope,
    });
    return {
      payment: result.payment,
      allocations: result.allocations,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('credits/apply')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:payments:record')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Apply available customer credit balance to an open invoice within the same branch and currency',
  })
  @ApiZodBody('ApplyCustomerCreditRequest')
  @ApiZodResponse(
    200,
    'ApplyCustomerCreditResponse',
    'Applied customer credit allocation'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async applyCredit(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    allocation: PaymentAllocationRecord;
    invoiceBalanceDueMinor: number;
    remainingCreditMinor: number;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(applyCustomerCreditBodySchema, rawBody);
    const result = await this.billingPayments.applyCustomerCredit({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      allocation: result.allocation,
      invoiceBalanceDueMinor: result.invoiceBalanceDueMinor,
      remainingCreditMinor: result.remainingCreditMinor,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('invoices/:invoiceId/allocations')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invoiceId', 'Opaque invoice identifier')
  @ApiOperation({
    summary: 'List all payment and credit allocations for an invoice',
  })
  @ApiZodResponse(
    200,
    'ListAllocationsResponse',
    'Chronological invoice payment/credit allocations'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async listInvoiceAllocations(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('invoiceId') rawInvoiceId: string
  ): Promise<{
    data: PaymentAllocationRecord[];
    subscriptionWarning: boolean;
  }> {
    const invoiceId = parseOrThrow(
      resourceIdSchema,
      rawInvoiceId,
      'Invalid invoiceId'
    );
    const data = await this.billingPayments.listInvoiceAllocations({
      tenantId: ctx.tenant.tenantId,
      invoiceId,
      actorScope: ctx.membership.scope,
    });
    return {
      data,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('opening-balances')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listOpeningBalancesQuerySchema)
  @ApiOperation({
    summary:
      'List opening receivable and credit balances within caller branch scope',
  })
  @ApiZodResponse(
    200,
    'ListOpeningBalancesResponse',
    'Opening receivable and credit balance records'
  )
  @ApiStandardErrors([400, 401, 403])
  async listOpeningBalances(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ) {
    const query = parseOrThrow(listOpeningBalancesQuerySchema, rawQuery);
    const data = await this.billingPayments.listOpeningBalances({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      balanceType: query.balanceType,
    });
    return {
      data,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
