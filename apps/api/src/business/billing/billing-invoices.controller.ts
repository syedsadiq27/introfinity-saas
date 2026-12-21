import {
  Body,
  Controller,
  Get,
  Headers,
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
import { BillingInvoiceRepository } from '../../infrastructure/firebase/billing-invoice.repository';
import {
  accountBalanceQuerySchema,
  createInvoiceBodySchema,
  invoicesSummaryQuerySchema,
  listInvoicesQuerySchema,
  listLedgerQuerySchema,
} from './billing.schemas';
import type {
  InvoiceRecord,
  LedgerEntryRecord,
  ReconstructedAccountBalance,
} from './billing.types';

@ApiTags('billing')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/billing')
export class BillingInvoicesController {
  constructor(
    @Inject(BillingInvoiceRepository)
    private readonly billingInvoices: BillingInvoiceRepository
  ) {}

  @Get('invoices')
  @RequireTenantPermission('tenant:invoices:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listInvoicesQuerySchema)
  @ApiOperation({
    summary:
      'List billing invoices within caller branch scope (cursor-paginated)',
  })
  @ApiZodResponse(200, 'ListInvoicesResponse', 'Paginated billing invoices')
  @ApiStandardErrors([400, 401, 403])
  async listInvoices(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: InvoiceRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listInvoicesQuerySchema, rawQuery);
    const result = await this.billingInvoices.listInvoices({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      status: query.status,
      q: query.q,
      from: query.from,
      to: query.to,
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

  @Get('invoices/summary')
  @RequireTenantPermission('tenant:invoices:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(invoicesSummaryQuerySchema)
  @ApiOperation({
    summary:
      'Summarize open receivables and invoice counts within caller branch scope independent of pagination',
  })
  @ApiZodResponse(
    200,
    'InvoicesSummaryResponse',
    'Branch-scoped invoice counts and open receivables by currency'
  )
  @ApiStandardErrors([400, 401, 403])
  async getInvoicesSummary(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    summary: {
      openInvoiceCount: number;
      paidInvoiceCount: number;
      voidInvoiceCount: number;
      totalInvoiceCount: number;
      openReceivablesByCurrency: Array<{
        currency: string;
        amountMinor: number;
      }>;
    };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(invoicesSummaryQuerySchema, rawQuery);
    const summary = await this.billingInvoices.getInvoicesSummary({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
    });
    return {
      summary,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('invoices')
  @RequireTenantPermission('tenant:invoices:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Issue an immutable billing invoice with deterministic taxes and balanced subledger entry',
  })
  @ApiZodBody('CreateInvoiceRequest')
  @ApiZodResponse(201, 'InvoiceResponse', 'Issued immutable billing invoice')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async issueInvoice(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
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
    const input = parseOrThrow(createInvoiceBodySchema, rawBody);
    const result = await this.billingInvoices.issueInvoice({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      invoice: result.invoice,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('invoices/:invoiceId')
  @RequireTenantPermission('tenant:invoices:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invoiceId', 'Opaque invoice identifier')
  @ApiOperation({
    summary: 'Read a single immutable invoice with current payment projection',
  })
  @ApiZodResponse(200, 'InvoiceResponse', 'Billing invoice details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getInvoice(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('invoiceId') rawInvoiceId: string
  ): Promise<{
    invoice: InvoiceRecord;
    subscriptionWarning: boolean;
  }> {
    const invoiceId = parseOrThrow(
      resourceIdSchema,
      rawInvoiceId,
      'Invalid invoiceId'
    );
    const invoice = await this.billingInvoices.getInvoice({
      tenantId: ctx.tenant.tenantId,
      invoiceId,
      actorScope: ctx.membership.scope,
    });
    return {
      invoice,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('ledger')
  @RequireTenantPermission('tenant:ledger:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listLedgerQuerySchema)
  @ApiOperation({
    summary:
      'List immutable double-entry subledger entries within caller branch scope',
  })
  @ApiZodResponse(
    200,
    'ListLedgerResponse',
    'Paginated double-entry ledger entries'
  )
  @ApiStandardErrors([400, 401, 403])
  async listLedger(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: LedgerEntryRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listLedgerQuerySchema, rawQuery);
    const result = await this.billingInvoices.listLedgerEntries({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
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

  @Get('accounts/:customerId/balance')
  @RequireTenantPermission('tenant:ledger:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiZodQuery(accountBalanceQuerySchema)
  @ApiOperation({
    summary:
      'Reconstruct current or historical (asOfDate) customer billing balances from the immutable subledger',
  })
  @ApiZodResponse(
    200,
    'AccountBalanceResponse',
    'Reconstructed subledger balance'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async getReconstructedBalance(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('customerId') rawCustomerId: string,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    balance: ReconstructedAccountBalance;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const query = parseOrThrow(accountBalanceQuerySchema, rawQuery);
    const balance = await this.billingInvoices.reconstructAccountBalance({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      asOfDate: query.asOfDate,
    });
    return {
      balance,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
