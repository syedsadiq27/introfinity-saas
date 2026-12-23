import { Module } from '@nestjs/common';
import { BillingCorrectionsController } from './billing/billing-corrections.controller';
import { BillingCustomerSelfInvoicesController } from './billing/billing-customer-self-invoices.controller';
import { BillingInvoicesController } from './billing/billing-invoices.controller';
import { BillingPaymentsController } from './billing/billing-payments.controller';
import { BillingReconciliationController } from './billing/billing-reconciliation.controller';
import { BillingReportsController } from './billing/billing-reports.controller';
import { BranchesController } from './branches/branches.controller';
import { registerBusinessPermissions } from './business.permissions';
import { CatalogController } from './catalog/catalog.controller';
import { CustomerLinksController } from './customers/customer-links.controller';
import { CustomerSelfController } from './customers/customer-self.controller';
import { CustomersController } from './customers/customers.controller';
import { PlatformDataExportsController } from './exports/platform-data-exports.controller';
import { PlatformDataImportsController } from './imports/platform-data-imports.controller';
import { PublicTenantInquiriesController } from './inquiries/public-tenant-inquiries.controller';
import { TenantInquiriesController } from './inquiries/tenant-inquiries.controller';
import { NotificationsController } from './notifications/notifications.controller';
import { SharedDocumentsController } from './notifications/shared-documents.controller';
import { BusinessSettingsController } from './settings/business-settings.controller';
import { PublicWebsitesController } from './websites/public-websites.controller';
import { TenantWebsiteController } from './websites/tenant-website.controller';

@Module({
  controllers: [
    BranchesController,
    BusinessSettingsController,
    CatalogController,
    CustomerSelfController,
    BillingCustomerSelfInvoicesController,
    CustomersController,
    CustomerLinksController,
    PlatformDataImportsController,
    PlatformDataExportsController,
    BillingInvoicesController,
    BillingPaymentsController,
    BillingCorrectionsController,
    BillingReconciliationController,
    BillingReportsController,
    NotificationsController,
    SharedDocumentsController,
    TenantWebsiteController,
    PublicWebsitesController,
    TenantInquiriesController,
    PublicTenantInquiriesController,
  ],
})
export class BusinessModule {
  static registerPermissions(): void {
    registerBusinessPermissions();
  }
}
