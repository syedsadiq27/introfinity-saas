import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { getCurrencyMinorUnitDigits } from '../../common/localization';
import type {
  HistoricalReceiptRecord,
  InvoiceRecord,
  PaymentAllocationRecord,
  PaymentRecord,
} from '../../business/billing/billing.types';

export type PdfBrandContext = {
  tenantName: string;
  brandTagline: string | null;
  branchName: string;
  branchCode: string | null;
  branchLocation: string | null;
  branchPhone: string | null;
  supportPhone: string | null;
  supportWebsite: string | null;
  receiptFooterNote: string | null;
  logoBuffer: Buffer | null;
  logoMimeType: string | null;
};

export type PdfCustomerContact = {
  fullName: string;
  phone: string | null;
  email: string | null;
};

export type PdfInvoiceAllocationLine = {
  allocation: PaymentAllocationRecord;
  paymentMethod: string | null;
  paymentReference: string | null;
};

export type PdfPaymentAllocatedInvoice = {
  invoiceNumber: string;
  invoiceDate: string;
  invoiceTotalMinor: number;
  allocatedMinor: number;
  remainingBalanceMinor: number;
  invoiceStatus: string;
  membershipValidity: string | null;
};

function formatPdfMoney(minor: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  const digits = getCurrencyMinorUnitDigits(code);
  const divisor = Math.pow(10, digits);
  const value = minor / divisor;
  const locale = code === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return `${code} ${formatted}`;
}

function formatMethodLabel(method: string | null | undefined): string {
  if (!method) {
    return 'OTHER';
  }
  return method.replace(/_/g, ' ').toUpperCase();
}

function formatRatePercent(rateBps: number): string {
  const pct = rateBps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2)}%`;
}

function extractMembershipValidity(invoice: InvoiceRecord): string | null {
  const ref =
    invoice.sourceRef ??
    invoice.lineItems.find((line) => line.sourceRef?.periodStart)?.sourceRef ??
    null;
  if (ref?.periodStart && ref?.periodEnd) {
    return `${ref.periodStart} to ${ref.periodEnd}`;
  }
  return null;
}

function buildMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return 'GY';
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function statusBadgeColors(status: string): {
  bg: string;
  fg: string;
  label: string;
} {
  switch (status) {
    case 'paid':
    case 'posted':
      return {
        bg: '#DCFCE7',
        fg: '#166534',
        label: status === 'paid' ? 'PAID' : 'POSTED',
      };
    case 'partially_paid':
      return { bg: '#FEF3C7', fg: '#92400E', label: 'PARTIALLY PAID' };
    case 'void':
    case 'reversed':
      return {
        bg: '#FEE2E2',
        fg: '#991B1B',
        label: status.toUpperCase(),
      };
    case 'historical':
      return { bg: '#FEF3C7', fg: '#92400E', label: 'HISTORICAL ARCHIVE' };
    default:
      return { bg: '#E0F2FE', fg: '#075985', label: status.toUpperCase() };
  }
}

function collectPdfBuffer(
  build: (doc: PDFKit.PDFDocument) => void
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      bufferPages: true,
      info: {
        Producer: 'Gym Operations Platform',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      build(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function drawBrandHeader(
  doc: PDFKit.PDFDocument,
  brand: PdfBrandContext,
  docTitle: string,
  docNumber: string,
  statusKey: string
): number {
  const pageWidth = doc.page.width;
  const margin = 44;
  const contentWidth = pageWidth - margin * 2;

  doc.save();
  doc.rect(0, 0, pageWidth, 8).fill('#0F172A');
  doc.restore();

  const headerTop = 28;
  const logoSize = 44;
  const canEmbedImage =
    brand.logoBuffer &&
    brand.logoBuffer.byteLength > 0 &&
    (brand.logoMimeType === 'image/png' || brand.logoMimeType === 'image/jpeg');

  if (canEmbedImage && brand.logoBuffer) {
    try {
      doc.image(brand.logoBuffer, margin, headerTop, {
        fit: [logoSize, logoSize],
        align: 'center',
        valign: 'center',
      });
    } catch {
      drawMonogramBox(doc, margin, headerTop, logoSize, brand.tenantName);
    }
  } else {
    drawMonogramBox(doc, margin, headerTop, logoSize, brand.tenantName);
  }

  const textLeft = margin + logoSize + 14;
  doc
    .font('Helvetica-Bold')
    .fontSize(15)
    .fillColor('#0F172A')
    .text(brand.tenantName, textLeft, headerTop, { width: 260 });

  const branchLine = brand.branchCode
    ? `${brand.branchName} (${brand.branchCode})`
    : brand.branchName;
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor('#334155')
    .text(branchLine, textLeft, headerTop + 19, { width: 260 });

  const contactParts: string[] = [];
  if (brand.branchLocation) {
    contactParts.push(brand.branchLocation);
  }
  const phone = brand.branchPhone ?? brand.supportPhone;
  if (phone) {
    contactParts.push(`Tel: ${phone}`);
  }
  if (brand.supportWebsite) {
    contactParts.push(brand.supportWebsite);
  }
  if (contactParts.length > 0) {
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#64748B')
      .text(contactParts.join('  |  '), textLeft, headerTop + 33, {
        width: 280,
      });
  }

  const rightX = margin + contentWidth - 190;
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#0F172A')
    .text(docTitle, rightX, headerTop, { width: 190, align: 'right' });

  doc
    .font('Helvetica')
    .fontSize(9.5)
    .fillColor('#475569')
    .text(docNumber, rightX, headerTop + 21, { width: 190, align: 'right' });

  const badge = statusBadgeColors(statusKey);
  const badgeWidth = Math.max(82, badge.label.length * 6.2 + 18);
  const badgeX = margin + contentWidth - badgeWidth;
  const badgeY = headerTop + 37;
  doc.save();
  doc.roundedRect(badgeX, badgeY, badgeWidth, 18, 4).fill(badge.bg);
  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor(badge.fg)
    .text(badge.label, badgeX, badgeY + 5, {
      width: badgeWidth,
      align: 'center',
    });
  doc.restore();

  const dividerY = headerTop + 68;
  doc
    .moveTo(margin, dividerY)
    .lineTo(margin + contentWidth, dividerY)
    .lineWidth(0.75)
    .strokeColor('#E2E8F0')
    .stroke();

  return dividerY + 14;
}

function drawMonogramBox(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  size: number,
  name: string
): void {
  doc.save();
  doc.roundedRect(x, y, size, size, 8).fill('#0F172A');
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#FFFFFF')
    .text(buildMonogram(name), x, y + 13, { width: size, align: 'center' });
  doc.restore();
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  brand: PdfBrandContext,
  extraNote?: string
): void {
  const margin = 44;
  const contentWidth = doc.page.width - margin * 2;
  const footerY = doc.page.height - 82;

  doc
    .moveTo(margin, footerY)
    .lineTo(margin + contentWidth, footerY)
    .lineWidth(0.5)
    .strokeColor('#E2E8F0')
    .stroke();

  const note =
    extraNote ??
    brand.receiptFooterNote ??
    brand.brandTagline ??
    'Thank you for training with us.';
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#475569')
    .text(note, margin, footerY + 8, {
      width: contentWidth,
      align: 'center',
      lineBreak: false,
    });

  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#94A3B8')
    .text(
      `Generated electronically by ${brand.tenantName} - valid without physical signature.`,
      margin,
      footerY + 22,
      { width: contentWidth, align: 'center', lineBreak: false }
    );
}

@Injectable()
export class BillingPdfService {
  async renderInvoicePdf(params: {
    brand: PdfBrandContext;
    invoice: InvoiceRecord;
    customer: PdfCustomerContact;
    allocations: PdfInvoiceAllocationLine[];
  }): Promise<Buffer> {
    const { brand, invoice, customer, allocations } = params;
    const currency = invoice.currency;

    return collectPdfBuffer((doc) => {
      const margin = 44;
      const contentWidth = doc.page.width - margin * 2;
      let y = drawBrandHeader(
        doc,
        brand,
        invoice.taxTotalMinor > 0 ? 'TAX INVOICE' : 'INVOICE',
        invoice.invoiceNumber,
        invoice.status
      );

      if (invoice.status === 'void') {
        doc.save();
        doc.roundedRect(margin, y, contentWidth, 24, 4).fill('#FEF2F2');
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor('#991B1B')
          .text(
            `VOIDED INVOICE${invoice.voidReason ? ` — ${invoice.voidReason}` : ''}`,
            margin + 10,
            y + 7,
            { width: contentWidth - 20 }
          );
        doc.restore();
        y += 32;
      }

      const colHalf = (contentWidth - 16) / 2;
      const boxTop = y;
      doc.save();
      doc
        .roundedRect(margin, boxTop, colHalf, 88, 6)
        .fillAndStroke('#F8FAFC', '#E2E8F0');
      doc
        .roundedRect(margin + colHalf + 16, boxTop, colHalf, 88, 6)
        .fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.restore();

      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#64748B')
        .text('BILLED TO', margin + 12, boxTop + 10);
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor('#0F172A')
        .text(
          customer.fullName || invoice.customerSnapshot.fullName,
          margin + 12,
          boxTop + 24,
          { width: colHalf - 24 }
        );
      const custLines: string[] = [];
      if (customer.phone) {
        custLines.push(`Phone: ${customer.phone}`);
      }
      if (customer.email) {
        custLines.push(`Email: ${customer.email}`);
      }
      const validity = extractMembershipValidity(invoice);
      if (validity) {
        custLines.push(`Membership Validity: ${validity}`);
      }
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#475569')
        .text(
          custLines.join('\n') || 'Registered Member',
          margin + 12,
          boxTop + 40,
          {
            width: colHalf - 24,
            lineGap: 2,
          }
        );

      const metaX = margin + colHalf + 28;
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#64748B')
        .text('INVOICE DETAILS', metaX, boxTop + 10);

      const metaRows: Array<[string, string]> = [
        ['Issue Date', invoice.effectiveDate],
        ['Due Date', invoice.dueDate],
        ['Currency', `${currency} (${invoice.branchTimeZone})`],
        ['Balance Due', formatPdfMoney(invoice.balanceDueMinor, currency)],
      ];
      let metaY = boxTop + 25;
      for (const [label, value] of metaRows) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#64748B')
          .text(label, metaX, metaY, { width: 85 });
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor('#0F172A')
          .text(value, metaX + 86, metaY, {
            width: colHalf - 110,
            align: 'right',
          });
        metaY += 14;
      }

      y = boxTop + 104;

      const colDesc = margin + 8;
      const colQty = margin + 218;
      const colUnit = margin + 256;
      const colDisc = margin + 324;
      const colTax = margin + 388;
      const colTotal = margin + 438;

      doc.save();
      doc.roundedRect(margin, y, contentWidth, 22, 4).fill('#0F172A');
      doc.restore();

      doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF');
      doc.text('DESCRIPTION', colDesc, y + 7, { width: 205 });
      doc.text('QTY', colQty, y + 7, { width: 32, align: 'right' });
      doc.text('RATE', colUnit, y + 7, { width: 62, align: 'right' });
      doc.text('DISCOUNT', colDisc, y + 7, { width: 58, align: 'right' });
      doc.text('TAX', colTax, y + 7, { width: 46, align: 'right' });
      doc.text('AMOUNT', colTotal, y + 7, { width: 64, align: 'right' });

      y += 26;

      for (let i = 0; i < invoice.lineItems.length; i += 1) {
        const line = invoice.lineItems[i]!;
        const subLines: string[] = [];
        if (line.sourceRef?.periodStart && line.sourceRef?.periodEnd) {
          subLines.push(
            `Validity: ${line.sourceRef.periodStart} to ${line.sourceRef.periodEnd}`
          );
        }
        if (line.discountReason) {
          subLines.push(`Discount note: ${line.discountReason}`);
        }
        const rowHeight = subLines.length > 0 ? 34 : 24;

        if (i % 2 === 1) {
          doc.save();
          doc.rect(margin, y - 2, contentWidth, rowHeight).fill('#F8FAFC');
          doc.restore();
        }

        doc
          .font('Helvetica-Bold')
          .fontSize(8.8)
          .fillColor('#0F172A')
          .text(line.description, colDesc, y + 3, { width: 205 });
        if (subLines.length > 0) {
          doc
            .font('Helvetica')
            .fontSize(7.5)
            .fillColor('#64748B')
            .text(subLines.join(' | '), colDesc, y + 15, { width: 205 });
        }

        doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
        doc.text(String(line.quantity), colQty, y + 4, {
          width: 32,
          align: 'right',
        });
        doc.text(
          formatPdfMoney(line.unitPriceMinor, currency),
          colUnit,
          y + 4,
          {
            width: 62,
            align: 'right',
          }
        );
        doc.text(
          line.discountMinor > 0
            ? `-${formatPdfMoney(line.discountMinor, currency)}`
            : '-',
          colDisc,
          y + 4,
          { width: 58, align: 'right' }
        );
        doc.text(
          line.taxMinor > 0 ? formatPdfMoney(line.taxMinor, currency) : '-',
          colTax,
          y + 4,
          { width: 46, align: 'right' }
        );
        doc
          .font('Helvetica-Bold')
          .fillColor('#0F172A')
          .text(formatPdfMoney(line.totalMinor, currency), colTotal, y + 4, {
            width: 64,
            align: 'right',
          });

        y += rowHeight;
        doc
          .moveTo(margin, y)
          .lineTo(margin + contentWidth, y)
          .lineWidth(0.4)
          .strokeColor('#E2E8F0')
          .stroke();
        y += 4;
      }

      y += 8;
      const summaryWidth = 232;
      const summaryX = margin + contentWidth - summaryWidth;

      const summaryRows: Array<{
        label: string;
        value: string;
        bold?: boolean;
        highlight?: boolean;
      }> = [
        {
          label: 'Subtotal',
          value: formatPdfMoney(invoice.subtotalMinor, currency),
        },
      ];
      if (invoice.discountTotalMinor > 0) {
        summaryRows.push({
          label: 'Total Discounts',
          value: `-${formatPdfMoney(invoice.discountTotalMinor, currency)}`,
        });
      }
      summaryRows.push({
        label: 'Taxable Amount',
        value: formatPdfMoney(invoice.taxableTotalMinor, currency),
      });
      for (const tax of invoice.taxSummary) {
        summaryRows.push({
          label: `${tax.name} (${tax.code} ${formatRatePercent(tax.rateBps)})`,
          value: formatPdfMoney(tax.taxMinor, currency),
        });
      }
      summaryRows.push({
        label: 'Invoice Total',
        value: formatPdfMoney(invoice.totalMinor, currency),
        bold: true,
      });
      summaryRows.push({
        label: 'Paid to Date',
        value: formatPdfMoney(invoice.allocatedMinor, currency),
      });
      if (invoice.creditedMinor > 0) {
        summaryRows.push({
          label: 'Credits / Credit Notes',
          value: `-${formatPdfMoney(invoice.creditedMinor, currency)}`,
        });
      }
      summaryRows.push({
        label: 'Balance Due',
        value: formatPdfMoney(invoice.balanceDueMinor, currency),
        bold: true,
        highlight: true,
      });

      for (const row of summaryRows) {
        if (row.highlight) {
          doc.save();
          doc
            .roundedRect(summaryX - 8, y - 3, summaryWidth + 8, 22, 4)
            .fill('#0F172A');
          doc.restore();
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor('#FFFFFF')
            .text(row.label, summaryX, y + 3, { width: 120 });
          doc.text(row.value, summaryX + 120, y + 3, {
            width: summaryWidth - 126,
            align: 'right',
          });
          y += 26;
        } else {
          doc
            .font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(row.bold ? 9.2 : 8.5)
            .fillColor(row.bold ? '#0F172A' : '#475569')
            .text(row.label, summaryX, y, { width: 130 });
          doc
            .font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(row.bold ? 9.2 : 8.5)
            .fillColor('#0F172A')
            .text(row.value, summaryX + 130, y, {
              width: summaryWidth - 134,
              align: 'right',
            });
          y += 16;
        }
      }

      if (allocations.length > 0 && y < doc.page.height - 170) {
        y += 10;
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor('#0F172A')
          .text('PAYMENT HISTORY & PARTIAL ALLOCATIONS', margin, y);
        y += 15;

        doc.save();
        doc.roundedRect(margin, y, contentWidth, 18, 3).fill('#F1F5F9');
        doc.restore();
        doc.font('Helvetica-Bold').fontSize(7.8).fillColor('#334155');
        doc.text('DATE', margin + 8, y + 5, { width: 80 });
        doc.text('TYPE / METHOD', margin + 94, y + 5, { width: 120 });
        doc.text('REFERENCE', margin + 220, y + 5, { width: 170 });
        doc.text('APPLIED', margin + 400, y + 5, {
          width: 98,
          align: 'right',
        });
        y += 22;

        for (const item of allocations.slice(0, 8)) {
          const typeLabel =
            item.allocation.kind === 'credit_application'
              ? 'CUSTOMER CREDIT'
              : item.allocation.kind === 'reversal'
                ? 'REVERSAL'
                : formatMethodLabel(item.paymentMethod);
          doc.font('Helvetica').fontSize(8.2).fillColor('#334155');
          doc.text(item.allocation.effectiveDate, margin + 8, y, { width: 80 });
          doc.text(typeLabel, margin + 94, y, { width: 120 });
          doc.text(
            item.paymentReference ?? item.allocation.paymentId ?? '-',
            margin + 220,
            y,
            { width: 170 }
          );
          doc
            .font('Helvetica-Bold')
            .fillColor('#0F172A')
            .text(
              formatPdfMoney(item.allocation.amountMinor, currency),
              margin + 400,
              y,
              { width: 98, align: 'right' }
            );
          y += 15;
        }
      }

      if (invoice.notes && y < doc.page.height - 110) {
        y += 8;
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor('#475569')
          .text('NOTES', margin, y);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#334155')
          .text(invoice.notes, margin, y + 12, { width: contentWidth });
      }

      drawFooter(doc, brand);
    });
  }

  async renderPaymentReceiptPdf(params: {
    brand: PdfBrandContext;
    payment: PaymentRecord;
    customer: PdfCustomerContact;
    allocatedInvoices: PdfPaymentAllocatedInvoice[];
  }): Promise<Buffer> {
    const { brand, payment, customer, allocatedInvoices } = params;
    const currency = payment.currency;

    return collectPdfBuffer((doc) => {
      const margin = 44;
      const contentWidth = doc.page.width - margin * 2;
      let y = drawBrandHeader(
        doc,
        brand,
        'PAYMENT RECEIPT',
        `RCT-${payment.paymentId.slice(0, 12).toUpperCase()}`,
        payment.status
      );

      if (payment.status === 'reversed') {
        doc.save();
        doc.roundedRect(margin, y, contentWidth, 24, 4).fill('#FEF2F2');
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor('#991B1B')
          .text(
            `REVERSED PAYMENT${payment.reverseReason ? ` — ${payment.reverseReason}` : ''}`,
            margin + 10,
            y + 7,
            { width: contentWidth - 20 }
          );
        doc.restore();
        y += 32;
      }

      doc.save();
      doc
        .roundedRect(margin, y, contentWidth, 64, 8)
        .fillAndStroke('#F0FDF4', '#BBF7D0');
      doc.restore();

      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor('#166534')
        .text('AMOUNT RECEIVED', margin + 16, y + 12);
      doc
        .font('Helvetica-Bold')
        .fontSize(22)
        .fillColor('#14532D')
        .text(
          formatPdfMoney(payment.amountMinor, currency),
          margin + 16,
          y + 26
        );

      const rightSummaryX = margin + contentWidth - 220;
      doc
        .font('Helvetica')
        .fontSize(8.8)
        .fillColor('#166534')
        .text(
          `Method: ${formatMethodLabel(payment.method)}`,
          rightSummaryX,
          y + 14,
          { width: 204, align: 'right' }
        );
      doc.text(`Date: ${payment.effectiveDate}`, rightSummaryX, y + 29, {
        width: 204,
        align: 'right',
      });
      doc.text(
        `Reference: ${payment.externalTransactionId ?? payment.paymentId}`,
        rightSummaryX,
        y + 44,
        { width: 204, align: 'right' }
      );

      y += 80;

      const colHalf = (contentWidth - 16) / 2;
      doc.save();
      doc
        .roundedRect(margin, y, colHalf, 76, 6)
        .fillAndStroke('#F8FAFC', '#E2E8F0');
      doc
        .roundedRect(margin + colHalf + 16, y, colHalf, 76, 6)
        .fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.restore();

      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#64748B')
        .text('RECEIVED FROM', margin + 12, y + 10);
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor('#0F172A')
        .text(customer.fullName, margin + 12, y + 24, { width: colHalf - 24 });
      const custInfo: string[] = [];
      if (customer.phone) {
        custInfo.push(`Phone: ${customer.phone}`);
      }
      if (customer.email) {
        custInfo.push(`Email: ${customer.email}`);
      }
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#475569')
        .text(custInfo.join('\n') || 'Registered Member', margin + 12, y + 40, {
          width: colHalf - 24,
        });

      const rightX = margin + colHalf + 28;
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#64748B')
        .text('ALLOCATION SUMMARY', rightX, y + 10);
      const allocMeta: Array<[string, string]> = [
        [
          'Applied to Invoices',
          formatPdfMoney(payment.allocatedMinor, currency),
        ],
        [
          'Unallocated Credit',
          formatPdfMoney(payment.unallocatedCreditMinor, currency),
        ],
        ['Refunded Amount', formatPdfMoney(payment.refundedMinor, currency)],
      ];
      let metaY = y + 26;
      for (const [label, val] of allocMeta) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#64748B')
          .text(label, rightX, metaY, { width: 112 });
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor('#0F172A')
          .text(val, rightX + 114, metaY, {
            width: colHalf - 138,
            align: 'right',
          });
        metaY += 15;
      }

      y += 94;

      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#0F172A')
        .text('APPLIED INVOICES & BALANCES', margin, y);
      y += 16;

      if (allocatedInvoices.length === 0) {
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#475569')
          .text(
            'Held as customer advance credit balance (no invoices allocated yet).',
            margin,
            y
          );
        y += 24;
      } else {
        doc.save();
        doc.roundedRect(margin, y, contentWidth, 22, 4).fill('#0F172A');
        doc.restore();
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF');
        doc.text('INVOICE #', margin + 8, y + 7, { width: 130 });
        doc.text('INVOICE TOTAL', margin + 150, y + 7, {
          width: 96,
          align: 'right',
        });
        doc.text('PAID HERE', margin + 256, y + 7, {
          width: 96,
          align: 'right',
        });
        doc.text('BALANCE DUE', margin + 362, y + 7, {
          width: 134,
          align: 'right',
        });
        y += 26;

        for (let i = 0; i < allocatedInvoices.length; i += 1) {
          const item = allocatedInvoices[i]!;
          const rowH = item.membershipValidity ? 32 : 22;
          if (i % 2 === 1) {
            doc.save();
            doc.rect(margin, y - 2, contentWidth, rowH).fill('#F8FAFC');
            doc.restore();
          }
          doc
            .font('Helvetica-Bold')
            .fontSize(8.8)
            .fillColor('#0F172A')
            .text(item.invoiceNumber, margin + 8, y + 3, { width: 136 });
          if (item.membershipValidity) {
            doc
              .font('Helvetica')
              .fontSize(7.5)
              .fillColor('#64748B')
              .text(
                `Validity: ${item.membershipValidity}`,
                margin + 8,
                y + 15,
                {
                  width: 180,
                }
              );
          }
          doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
          doc.text(
            formatPdfMoney(item.invoiceTotalMinor, currency),
            margin + 150,
            y + 4,
            { width: 96, align: 'right' }
          );
          doc
            .font('Helvetica-Bold')
            .fillColor('#166534')
            .text(
              formatPdfMoney(item.allocatedMinor, currency),
              margin + 256,
              y + 4,
              { width: 96, align: 'right' }
            );
          doc
            .font('Helvetica-Bold')
            .fillColor(item.remainingBalanceMinor > 0 ? '#92400E' : '#0F172A')
            .text(
              formatPdfMoney(item.remainingBalanceMinor, currency),
              margin + 362,
              y + 4,
              { width: 134, align: 'right' }
            );
          y += rowH;
          doc
            .moveTo(margin, y)
            .lineTo(margin + contentWidth, y)
            .lineWidth(0.4)
            .strokeColor('#E2E8F0')
            .stroke();
          y += 4;
        }
      }

      if (payment.notes && y < doc.page.height - 110) {
        y += 12;
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor('#475569')
          .text('PAYMENT NOTES', margin, y);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#334155')
          .text(payment.notes, margin, y + 12, { width: contentWidth });
      }

      drawFooter(doc, brand);
    });
  }

  async renderHistoricalReceiptPdf(params: {
    brand: PdfBrandContext;
    receipt: HistoricalReceiptRecord;
    customer: PdfCustomerContact | null;
  }): Promise<Buffer> {
    const { brand, receipt, customer } = params;
    const currency = receipt.currency;

    return collectPdfBuffer((doc) => {
      const margin = 44;
      const contentWidth = doc.page.width - margin * 2;
      let y = drawBrandHeader(
        doc,
        brand,
        'HISTORICAL RECEIPT',
        receipt.legacyTransactionId ?? receipt.legacyPaymentId,
        'historical'
      );

      doc.save();
      doc
        .roundedRect(margin, y, contentWidth, 30, 4)
        .fillAndStroke('#FFFBEB', '#FDE68A');
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor('#92400E')
        .text(
          'READ-ONLY LEGACY ARCHIVE RECORD — Imported verbatim from prior system for historical receipt continuity.',
          margin + 10,
          y + 10,
          { width: contentWidth - 20 }
        );
      doc.restore();
      y += 42;

      doc.save();
      doc
        .roundedRect(margin, y, contentWidth, 62, 8)
        .fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.restore();

      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor('#475569')
        .text('HISTORICAL AMOUNT PAID', margin + 16, y + 12);
      doc
        .font('Helvetica-Bold')
        .fontSize(22)
        .fillColor('#0F172A')
        .text(
          formatPdfMoney(receipt.amountPaidMinor, currency),
          margin + 16,
          y + 26
        );

      const rightX = margin + contentWidth - 220;
      doc
        .font('Helvetica')
        .fontSize(8.8)
        .fillColor('#334155')
        .text(`Method: ${formatMethodLabel(receipt.method)}`, rightX, y + 14, {
          width: 204,
          align: 'right',
        });
      doc.text(
        `Payment Date: ${receipt.effectiveDate ?? 'Not recorded'}`,
        rightX,
        y + 29,
        { width: 204, align: 'right' }
      );
      doc.text(`Source: ${receipt.sourceSystem}`, rightX, y + 44, {
        width: 204,
        align: 'right',
      });

      y += 80;

      const rows: Array<[string, string]> = [
        [
          'Member',
          customer
            ? `${customer.fullName}${customer.phone ? ` (${customer.phone})` : ''}`
            : `Unresolved Legacy Customer (${receipt.legacyCustomerId})`,
        ],
        [
          'Plan Snapshot',
          receipt.legacyMembershipSnapshot?.planName ?? receipt.legacyPlanId,
        ],
        [
          'Validity Period',
          receipt.periodStart && receipt.periodEnd
            ? `${receipt.periodStart} to ${receipt.periodEnd}`
            : receipt.periodEnd
              ? `Valid through ${receipt.periodEnd}`
              : 'Not recorded in legacy receipt',
        ],
        ['Legacy Payment ID', receipt.legacyPaymentId],
        ['External Reference', receipt.legacyTransactionId ?? 'Not recorded'],
        ['Legacy Status', receipt.legacyStatus.toUpperCase()],
        ['Resolution Status', receipt.resolutionStatus.replace(/_/g, ' ')],
      ];

      for (let i = 0; i < rows.length; i += 1) {
        const [label, value] = rows[i]!;
        if (i % 2 === 0) {
          doc.save();
          doc.rect(margin, y - 3, contentWidth, 22).fill('#F8FAFC');
          doc.restore();
        }
        doc
          .font('Helvetica-Bold')
          .fontSize(8.8)
          .fillColor('#475569')
          .text(label, margin + 10, y + 2, { width: 160 });
        doc
          .font('Helvetica')
          .fontSize(8.8)
          .fillColor('#0F172A')
          .text(value, margin + 178, y + 2, { width: contentWidth - 188 });
        y += 22;
      }

      drawFooter(
        doc,
        brand,
        'Historical receipt copy preserved for audit and member reference; not a newly issued operational tax invoice.'
      );
    });
  }
}
