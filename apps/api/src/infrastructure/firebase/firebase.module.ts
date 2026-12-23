import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { AppEnv } from '../../config/env';
import { NOTIFICATION_PORT } from '../../foundation/notifications/notification.port';
import { CdnCachePurgeService } from '../cdn/cdn-cache-purge.service';
import { DnsTxtResolver } from '../dns/dns-txt-resolver.service';
import { LocalNotificationAdapter } from '../notifications/notification.adapter';
import { NotificationDispatcherAdapter } from '../notifications/notification-dispatcher.adapter';
import { TransactionalEmailAdapter } from '../notifications/transactional-email.adapter';
import { PlatformExportRegistry } from '../../business/exports/platform-export-registry.service';
import { PublicWebsiteRegistry } from '../../business/websites/public-website-registry.service';
import { AccessControlRepository } from './access-control.repository';
import { BillingCorrectionRepository } from './billing-correction.repository';
import { BillingInvoiceRepository } from './billing-invoice.repository';
import { BillingPaymentRepository } from './billing-payment.repository';
import { BillingReconciliationRepository } from './billing-reconciliation.repository';
import { BillingReportingRepository } from './billing-reporting.repository';
import { BranchRepository } from './branch.repository';
import { BusinessSettingsRepository } from './business-settings.repository';
import { CatalogRepository } from './catalog.repository';
import { CustomerRepository } from './customer.repository';
import { ExportRepository } from './export.repository';
import { APP_ENV_TOKEN, FirebaseService } from './firebase.service';
import { GymAnalyticsRepository } from './gym-analytics.repository';
import { GymBillingRepository } from './gym-billing.repository';
import { GymCustomerProfileRepository } from './gym-customer-profile.repository';
import { GymExportRepository } from './gym-export.repository';
import { GymPublicContentRepository } from './gym-public-content.repository';
import { GymMembershipRepository } from './gym-membership.repository';
import { GymPlanRepository } from './gym-plan.repository';
import { GymRemindersRepository } from './gym-reminders.repository';
import { GymRepository } from './gym.repository';
import { IdentityRepository } from './identity.repository';
import { ImportRepository } from './import.repository';
import { InvitationRepository } from './invitation.repository';
import { NotificationRepository } from './notification.repository';
import { PlatformInquiryRepository } from './platform-inquiry.repository';
import { PrivateStorageService } from './private-storage.service';
import { PublicWebsiteSnapshotService } from './public-website-snapshot.service';
import { TenantInquiryRepository } from './tenant-inquiry.repository';
import { TenantRepository } from './tenant.repository';
import { WebsiteRepository } from './website.repository';
import { BillingPdfService } from '../pdf/billing-pdf.service';
import { GcsObjectStorageAdapter } from '../storage/gcs-object-storage.adapter';
import { TenantMediaBackupService } from '../storage/media-backup.service';
import { OBJECT_STORAGE_PORT } from '../storage/object-storage.port';

@Global()
@Module({})
export class FirebaseModule {
  static forRoot(env: AppEnv): DynamicModule {
    return {
      module: FirebaseModule,
      providers: [
        { provide: APP_ENV_TOKEN, useValue: env },
        FirebaseService,
        GcsObjectStorageAdapter,
        {
          provide: OBJECT_STORAGE_PORT,
          useExisting: GcsObjectStorageAdapter,
        },
        TenantMediaBackupService,
        PrivateStorageService,
        IdentityRepository,
        ImportRepository,
        PlatformExportRegistry,
        PublicWebsiteRegistry,
        ExportRepository,
        GymExportRepository,
        GymPublicContentRepository,
        PlatformInquiryRepository,
        PublicWebsiteSnapshotService,
        WebsiteRepository,
        TenantInquiryRepository,
        TenantRepository,
        AccessControlRepository,
        InvitationRepository,
        BranchRepository,
        BusinessSettingsRepository,
        CatalogRepository,
        CustomerRepository,
        BillingInvoiceRepository,
        BillingPaymentRepository,
        BillingCorrectionRepository,
        BillingReconciliationRepository,
        BillingReportingRepository,
        BillingPdfService,
        GymAnalyticsRepository,
        GymBillingRepository,
        GymRepository,
        GymCustomerProfileRepository,
        GymPlanRepository,
        GymMembershipRepository,
        GymRemindersRepository,
        NotificationRepository,
        DnsTxtResolver,
        CdnCachePurgeService,
        LocalNotificationAdapter,
        TransactionalEmailAdapter,
        NotificationDispatcherAdapter,
        {
          provide: NOTIFICATION_PORT,
          useExisting: NotificationDispatcherAdapter,
        },
      ],
      exports: [
        APP_ENV_TOKEN,
        FirebaseService,
        GcsObjectStorageAdapter,
        OBJECT_STORAGE_PORT,
        TenantMediaBackupService,
        PrivateStorageService,
        IdentityRepository,
        ImportRepository,
        PlatformExportRegistry,
        PublicWebsiteRegistry,
        ExportRepository,
        GymExportRepository,
        GymPublicContentRepository,
        PlatformInquiryRepository,
        PublicWebsiteSnapshotService,
        WebsiteRepository,
        TenantInquiryRepository,
        TenantRepository,
        AccessControlRepository,
        InvitationRepository,
        BranchRepository,
        BusinessSettingsRepository,
        CatalogRepository,
        CustomerRepository,
        BillingInvoiceRepository,
        BillingPaymentRepository,
        BillingCorrectionRepository,
        BillingReconciliationRepository,
        BillingReportingRepository,
        BillingPdfService,
        GymAnalyticsRepository,
        GymBillingRepository,
        GymRepository,
        GymCustomerProfileRepository,
        GymPlanRepository,
        GymMembershipRepository,
        GymRemindersRepository,
        NotificationRepository,
        DnsTxtResolver,
        CdnCachePurgeService,
        LocalNotificationAdapter,
        TransactionalEmailAdapter,
        NotificationDispatcherAdapter,
        NOTIFICATION_PORT,
      ],
    };
  }
}
