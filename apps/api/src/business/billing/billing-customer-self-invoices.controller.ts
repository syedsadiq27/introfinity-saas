import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { cursorPaginationQueryShape } from '../../common/api-schemas';
import {
  ApiBinaryPdfResponse,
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
import { BillingReportingRepository } from '../../infrastructure/firebase/billing-reporting.repository';
import { BillingPdfService } from '../../infrastructure/pdf/billing-pdf.service';
import { pdfDocumentQuerySchema } from './billing-reporting.schemas';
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
    private readonly billingInvoices: BillingInvoiceRepository,
    @Inject(BillingReportingRepository)
    private readonly reporting: BillingReportingRepository,
    @Inject(BillingPdfService)
    private readonly pdf: BillingPdfService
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

  @Get(':invoiceId/pdf')
  @RequireCustomerSelfAccess()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invoiceId', 'Opaque invoice identifier')
  @ApiZodQuery(pdfDocumentQuerySchema)
  @ApiOperation({
    summary: 'Download own branded invoice PDF for a verified linked customer',
  })
  @ApiBinaryPdfResponse(200, 'Branded customer invoice PDF document')
  @ApiStandardErrors([400, 401, 403, 404])
  async getOwnInvoicePdf(
    @CurrentCustomerSelfContext() ctx: CustomerSelfContext,
    @Param('invoiceId') invoiceId: string,
    @Query() rawQuery: Record<string, unknown>,
    @Res() res: Response
  ): Promise<void> {
    const query = parseOrThrow(pdfDocumentQuerySchema, rawQuery);
    const context = await this.reporting.loadInvoicePdfContextForSelf({
      tenantId: ctx.tenant.tenantId,
      invoiceId,
      customerId: ctx.customerId,
    });
    const buffer = await this.pdf.renderInvoicePdf(context);
    const filename = `${context.invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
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
