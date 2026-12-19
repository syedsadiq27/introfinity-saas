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
import { BillingCorrectionRepository } from '../../infrastructure/firebase/billing-correction.repository';
import {
  issueCreditNoteBodySchema,
  issueRefundBodySchema,
  listCreditNotesQuerySchema,
  listRefundsQuerySchema,
  reversePaymentBodySchema,
  voidInvoiceBodySchema,
} from './billing.schemas';
import type {
  CreditNoteRecord,
  InvoiceRecord,
  PaymentRecord,
  RefundRecord,
} from './billing.types';

@ApiTags('billing')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/billing')
export class BillingCorrectionsController {
  constructor(
    @Inject(BillingCorrectionRepository)
    private readonly billingCorrections: BillingCorrectionRepository
  ) {}

  @Post('invoices/:invoiceId/void')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:invoices:void')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invoiceId', 'Opaque invoice identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Void an unpaid issued invoice and post balanced reversing ledger entries',
  })
  @ApiZodBody('VoidInvoiceRequest')
  @ApiZodResponse(200, 'InvoiceResponse', 'Voided invoice')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async voidInvoice(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Param('invoiceId') rawInvoiceId: string,
    @Body() rawBody: unknown
  ): Promise<{
    invoice: InvoiceRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const invoiceId = parseOrThrow(
      resourceIdSchema,
      rawInvoiceId,
      'Invalid invoiceId'
    );
    const input = parseOrThrow(voidInvoiceBodySchema, rawBody);
    const result = await this.billingCorrections.voidInvoice({
      tenantId: ctx.tenant.tenantId,
      invoiceId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      reason: input.reason,
    });
    return {
      invoice: result.invoice,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('payments/:paymentId/reverse')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:payments:reverse')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('paymentId', 'Opaque payment identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Reverse an unconfirmed clerical payment within the 24-hour reversal window',
  })
  @ApiZodBody('ReversePaymentRequest')
  @ApiZodResponse(200, 'PaymentResponse', 'Reversed payment')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async reversePayment(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Param('paymentId') rawPaymentId: string,
    @Body() rawBody: unknown
  ): Promise<{
    payment: PaymentRecord;
    allocations: [];
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const paymentId = parseOrThrow(
      resourceIdSchema,
      rawPaymentId,
      'Invalid paymentId'
    );
    const input = parseOrThrow(reversePaymentBodySchema, rawBody);
    const result = await this.billingCorrections.reversePayment({
      tenantId: ctx.tenant.tenantId,
      paymentId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      reason: input.reason,
    });
    return {
      payment: result.payment,
      allocations: [],
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('credit-notes')
  @RequireTenantPermission('tenant:invoices:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listCreditNotesQuerySchema)
  @ApiOperation({
    summary: 'List credit notes within caller branch scope',
  })
  @ApiZodResponse(200, 'ListCreditNotesResponse', 'Paginated credit notes')
  @ApiStandardErrors([400, 401, 403])
  async listCreditNotes(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: CreditNoteRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listCreditNotesQuerySchema, rawQuery);
    const result = await this.billingCorrections.listCreditNotes({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      invoiceId: query.invoiceId,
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

  @Post('credit-notes')
  @RequireTenantPermission('tenant:credit_notes:issue')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Issue an immutable credit note with proportional tax-component reversal',
  })
  @ApiZodBody('IssueCreditNoteRequest')
  @ApiZodResponse(201, 'CreditNoteResponse', 'Issued credit note')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async issueCreditNote(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    creditNote: CreditNoteRecord;
    invoiceBalanceDueMinor: number;
    customerCreditBalanceMinor: number;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(issueCreditNoteBodySchema, rawBody);
    const result = await this.billingCorrections.issueCreditNote({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      creditNote: result.creditNote,
      invoiceBalanceDueMinor: result.invoiceBalanceDueMinor,
      customerCreditBalanceMinor: result.customerCreditBalanceMinor,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('refunds')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listRefundsQuerySchema)
  @ApiOperation({
    summary: 'List refunds within caller branch scope',
  })
  @ApiZodResponse(200, 'ListRefundsResponse', 'Paginated refunds')
  @ApiStandardErrors([400, 401, 403])
  async listRefunds(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: RefundRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listRefundsQuerySchema, rawQuery);
    const result = await this.billingCorrections.listRefunds({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      paymentId: query.paymentId,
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

  @Post('refunds')
  @RequireTenantPermission('tenant:refunds:issue')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Issue an immutable money-out refund consuming refundable customer credit without double-counting',
  })
  @ApiZodBody('IssueRefundRequest')
  @ApiZodResponse(201, 'RefundResponse', 'Issued refund')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async issueRefund(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    refund: RefundRecord;
    paymentRefundedMinor: number;
    remainingCreditMinor: number;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(issueRefundBodySchema, rawBody);
    const result = await this.billingCorrections.issueRefund({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      refund: result.refund,
      paymentRefundedMinor: result.paymentRefundedMinor,
      remainingCreditMinor: result.remainingCreditMinor,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
