import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiBinaryPdfResponse,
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
import { BillingReportingRepository } from '../../infrastructure/firebase/billing-reporting.repository';
import { BillingPdfService } from '../../infrastructure/pdf/billing-pdf.service';
import {
  financialReportQuerySchema,
  pdfDocumentQuerySchema,
} from './billing-reporting.schemas';
import type { FinancialReportResponse } from './billing-reporting.types';

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'document';
}

@ApiTags('billing')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/billing')
export class BillingReportsController {
  constructor(
    @Inject(BillingReportingRepository)
    private readonly reporting: BillingReportingRepository,
    @Inject(BillingPdfService)
    private readonly pdf: BillingPdfService
  ) {}

  @Get('reports/financial')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(financialReportQuerySchema)
  @ApiOperation({
    summary:
      'Server-side financial report with currency-separated collections, invoiced, earned revenue, payment methods, branch comparisons, and previous-period deltas',
  })
  @ApiZodResponse(
    200,
    'FinancialReportResponse',
    'Server-side financial report'
  )
  @ApiStandardErrors([400, 401, 403])
  async getFinancialReport(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<FinancialReportResponse & { subscriptionWarning: boolean }> {
    const query = parseOrThrow(financialReportQuerySchema, rawQuery);
    const report = await this.reporting.getFinancialReport({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      period: query.period,
      from: query.from,
      to: query.to,
      branchId: query.branchId,
      includeHistorical: query.includeHistorical,
    });
    return {
      ...report,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('invoices/:invoiceId/pdf')
  @RequireTenantPermission('tenant:invoices:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invoiceId', 'Opaque invoice identifier')
  @ApiZodQuery(pdfDocumentQuerySchema)
  @ApiOperation({
    summary:
      'Download branded PDF invoice with itemized pricing, tax breakdown, and payment history',
  })
  @ApiBinaryPdfResponse(200, 'Branded invoice PDF document')
  @ApiStandardErrors([400, 401, 403, 404])
  async getInvoicePdf(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('invoiceId') invoiceId: string,
    @Query() rawQuery: Record<string, unknown>,
    @Res() res: Response
  ): Promise<void> {
    const query = parseOrThrow(pdfDocumentQuerySchema, rawQuery);
    const context = await this.reporting.loadInvoicePdfContext({
      tenantId: ctx.tenant.tenantId,
      invoiceId,
      actorScope: ctx.membership.scope,
    });
    const buffer = await this.pdf.renderInvoicePdf(context);
    const filename = `${sanitizeFilenameSegment(context.invoice.invoiceNumber)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${query.download ? 'attachment' : 'inline'}; filename="${filename}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  }

  @Get('payments/:paymentId/pdf')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('paymentId', 'Opaque payment identifier')
  @ApiZodQuery(pdfDocumentQuerySchema)
  @ApiOperation({
    summary:
      'Download branded PDF payment receipt with allocated invoices and remaining balances',
  })
  @ApiBinaryPdfResponse(200, 'Branded payment receipt PDF document')
  @ApiStandardErrors([400, 401, 403, 404])
  async getPaymentReceiptPdf(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('paymentId') paymentId: string,
    @Query() rawQuery: Record<string, unknown>,
    @Res() res: Response
  ): Promise<void> {
    const query = parseOrThrow(pdfDocumentQuerySchema, rawQuery);
    const context = await this.reporting.loadPaymentPdfContext({
      tenantId: ctx.tenant.tenantId,
      paymentId,
      actorScope: ctx.membership.scope,
    });
    const buffer = await this.pdf.renderPaymentReceiptPdf(context);
    const filename = `receipt-${sanitizeFilenameSegment(context.payment.paymentId)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${query.download ? 'attachment' : 'inline'}; filename="${filename}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  }

  @Get('historical-receipts/:receiptId/pdf')
  @RequireTenantPermission('tenant:payments:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('receiptId', 'Opaque historical receipt identifier')
  @ApiZodQuery(pdfDocumentQuerySchema)
  @ApiOperation({
    summary:
      'Download read-only PDF copy of an archived legacy historical receipt',
  })
  @ApiBinaryPdfResponse(200, 'Archived historical receipt PDF document')
  @ApiStandardErrors([400, 401, 403, 404])
  async getHistoricalReceiptPdf(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('receiptId') receiptId: string,
    @Query() rawQuery: Record<string, unknown>,
    @Res() res: Response
  ): Promise<void> {
    const query = parseOrThrow(pdfDocumentQuerySchema, rawQuery);
    const context = await this.reporting.loadHistoricalReceiptPdfContext({
      tenantId: ctx.tenant.tenantId,
      receiptId,
      actorScope: ctx.membership.scope,
    });
    const buffer = await this.pdf.renderHistoricalReceiptPdf(context);
    const filename = `historical-${sanitizeFilenameSegment(context.receipt.legacyPaymentId)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${query.download ? 'attachment' : 'inline'}; filename="${filename}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  }
}
