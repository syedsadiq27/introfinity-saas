import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import type {
  OperationObject,
  ParameterObject,
  ReferenceObject,
  ResponseObject,
  SchemaObject,
} from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { z } from 'zod';
import {
  accountBalanceResponseSchema,
  applyCustomerCreditBodySchema,
  applyCustomerCreditResponseSchema,
  billingReconciliationReportSchema,
  billingReconciliationResponseSchema,
  createInvoiceBodySchema,
  creditNoteRecordSchema,
  creditNoteResponseSchema,
  historicalReceiptRecordSchema,
  invoiceRecordSchema,
  invoiceResponseSchema,
  invoicesSummaryResponseSchema,
  issueCreditNoteBodySchema,
  issueRefundBodySchema,
  ledgerEntryRecordSchema,
  listAllocationsResponseSchema,
  listCreditNotesResponseSchema,
  listHistoricalReceiptsResponseSchema,
  listInvoicesResponseSchema,
  listLedgerResponseSchema,
  listOpeningBalancesResponseSchema,
  listPaymentsResponseSchema,
  listRefundsResponseSchema,
  openingBalanceRecordSchema,
  paymentAllocationRecordSchema,
  paymentRecordSchema,
  paymentResponseSchema,
  reconstructedAccountBalanceSchema,
  recordPaymentBodySchema,
  refundRecordSchema,
  refundResponseSchema,
  reversePaymentBodySchema,
  voidInvoiceBodySchema,
} from './business/billing/billing.schemas';
import { financialReportResponseSchema } from './business/billing/billing-reporting.schemas';
import {
  createPlatformExportRequestSchema,
  createPlatformExportResponseSchema,
  listExportDatasetsResponseSchema,
  previewPlatformExportRequestSchema,
  previewPlatformExportResponseSchema,
} from './business/exports/export.schemas';
import {
  executeImportRequestSchema,
  executeImportResponseSchema,
  getImportJobResponseSchema,
  listDataMovementActivityResponseSchema,
  listImportJobsResponseSchema,
  listPlatformTenantBranchesResponseSchema,
  validateCoreImportRequestSchema,
  validateImportResponseSchema,
} from './business/imports/import.schemas';
import {
  addInquiryCommunicationBodySchema,
  convertInquiryBodySchema,
  convertInquiryResponseSchema,
  createPortalInquiryBodySchema,
  getTenantInquiryResponseSchema,
  listTenantInquiriesResponseSchema,
  submitPublicTenantInquiryBodySchema,
  submitPublicTenantInquiryResponseSchema,
  tenantInquiryRecordSchema,
  updatePortalInquiryBodySchema,
} from './business/inquiries/inquiry.schemas';
import {
  getPublicWebsiteResponseSchema,
  getTenantWebsiteResponseSchema,
  publicWebsitePayloadSchema,
  resolvePublicDomainResponseSchema,
  tenantWebsiteConfigSchema,
  updateTenantWebsiteBodySchema,
  uploadWebsiteMediaResponseSchema,
  verifyCustomDomainResponseSchema,
} from './business/websites/website.schemas';
import {
  getPlatformInquiryResponseSchema,
  listPlatformInquiriesResponseSchema,
  platformInquiryRecordSchema,
  submitPublicPlatformInquiryBodySchema,
  submitPublicPlatformInquiryResponseSchema,
  updatePlatformInquiryBodySchema,
} from './foundation/inquiries/platform-inquiry.schemas';
import { validateGymImportRequestSchema } from './products/gym/gym-imports.schemas';
import {
  createDocumentShareBodySchema,
  documentShareResponseSchema,
  listNotificationDeliveriesResponseSchema,
  manualWhatsAppShareBodySchema,
  manualWhatsAppShareResponseSchema,
  notificationDeliveryResponseSchema,
  notificationPreviewResponseSchema,
  notificationTemplatesResponseSchema,
  previewNotificationBodySchema,
  sendAutomatedNotificationBodySchema,
  tenantNotificationSettingsResponseSchema,
  updateTenantNotificationSettingsBodySchema,
} from './business/notifications/notifications.schemas';
import { gymMembershipAnalyticsResponseSchema } from './products/gym/gym-analytics.schemas';
import {
  dispatchGymRemindersBodySchema,
  dispatchGymRemindersResponseSchema,
  gymReminderQueueResponseSchema,
} from './products/gym/gym-reminders.schemas';
import {
  branchRecordSchema,
  branchResponseSchema,
  createBranchBodySchema,
  listBranchesResponseSchema,
  tenantLocalizationDefaultsSchema,
  updateBranchBodySchema,
} from './business/branches/branches.schemas';
import {
  catalogItemRecordSchema,
  catalogItemResponseSchema,
  createCatalogItemBodySchema,
  listCatalogItemsResponseSchema,
  updateCatalogItemBodySchema,
} from './business/catalog/catalog.schemas';
import {
  acceptCustomerLinkBodySchema,
  acceptCustomerLinkResponseSchema,
  createCustomerBodySchema,
  createCustomerLinkInvitationBodySchema,
  customerLinkInvitationResponseSchema,
  customerLinkInvitationSummarySchema,
  customerRecordSchema,
  customerResponseSchema,
  customersSummaryResponseSchema,
  listCustomersResponseSchema,
  photoCropSchema,
  updateCustomerBodySchema,
} from './business/customers/customers.schemas';
import {
  businessSettingsRecordSchema,
  businessSettingsResponseSchema,
  patchBusinessSettingsBodySchema,
} from './business/settings/business-settings.schemas';
import {
  apiErrorEnvelopeSchema,
  pageMetadataSchema,
} from './common/api-schemas';
import { zodToOpenApiSchema } from './common/openapi-schemas';
import {
  createRoleBodySchema,
  createStaffInvitationBodySchema,
  listInvitationsResponseSchema,
  listMembershipsResponseSchema,
  listRolesResponseSchema,
  membershipResponseSchema,
  permissionCatalogEntrySchema,
  permissionCatalogResponseSchema,
  roleResponseSchema,
  transferOwnershipBodySchema,
  updateMembershipBodySchema,
  updateRoleBodySchema,
} from './foundation/access-control/access-control.schemas';
import {
  grantAdminBodySchema,
  listAdminsResponseSchema,
  meResponseSchema,
  platformAdminResponseSchema,
  platformAdminSchema,
  platformMeResponseSchema,
  revokeSessionsResponseSchema,
  tenantDiscoverySchema,
  updateMeBodySchema,
  updateMeResponseSchema,
  userProfileSchema,
} from './foundation/identity/identity.schemas';
import {
  acceptInvitationBodySchema,
  acceptInvitationResponseSchema,
  auditLogRecordSchema,
  invitationResponseSchema,
  lifecycleBodySchema,
  listAuditLogsResponseSchema,
  listOwnerInvitationsResponseSchema,
  listTenantAuditResponseSchema,
  listTenantsResponseSchema,
  ownerInvitationBodySchema,
  ownerInvitationSummarySchema,
  patchTenantSettingsBodySchema,
  platformOverviewResponseSchema,
  platformTenantSummaryResponseSchema,
  provisionTenantBodySchema,
  provisionTenantResponseSchema,
  subscriptionBodySchema,
  subscriptionResponseSchema,
  tenantMembershipSchema,
  tenantOverviewResponseSchema,
  tenantRecordResponseSchema,
  tenantRecordSchema,
  tenantRoleSchema,
  tenantScopeSchema,
  tenantSettingsSchema,
  tenantSubscriptionOverviewResponseSchema,
  tenantSubscriptionSchema,
  tenantWorkspaceContextResponseSchema,
  updateTenantSettingsResponseSchema,
} from './foundation/tenants/tenant.schemas';
import {
  livenessResponseSchema,
  readinessResponseSchema,
} from './health/health.schemas';
import {
  cancelGymMembershipBodySchema,
  createGymPlanBodySchema,
  enrollAndBillGymMembershipBodySchema,
  enrollGymMembershipBodySchema,
  gymCustomerProfileRecordSchema,
  gymCustomerProfileResponseSchema,
  gymMembershipBilledResponseSchema,
  gymMembershipCheckoutPreviewBodySchema,
  gymMembershipCheckoutPreviewResponseSchema,
  gymMembershipCorrectionImpactBodySchema,
  gymMembershipCorrectionImpactResponseSchema,
  gymMembershipHistoryEventSchema,
  gymMembershipPlanSnapshotSchema,
  gymMembershipRecordSchema,
  gymMembershipResponseSchema,
  gymMembershipsSummaryResponseSchema,
  gymPlanRecordSchema,
  gymPlanResponseSchema,
  gymReceiptSettingsSchema,
  gymSettingsRecordSchema,
  gymSettingsResponseSchema,
  listGymMembershipHistoryResponseSchema,
  listGymMembershipsResponseSchema,
  listGymPlansResponseSchema,
  patchGymCustomerProfileBodySchema,
  patchGymSettingsBodySchema,
  renewAndBillGymMembershipBodySchema,
  renewGymMembershipBodySchema,
  updateGymPlanBodySchema,
} from './products/gym/gym.schemas';

const COMPONENT_SCHEMAS: ReadonlyArray<{
  name: string;
  schema: z.ZodType;
  io: 'input' | 'output';
}> = [
  { name: 'ApiErrorEnvelope', schema: apiErrorEnvelopeSchema, io: 'output' },
  { name: 'PageMetadata', schema: pageMetadataSchema, io: 'output' },
  { name: 'LivenessResponse', schema: livenessResponseSchema, io: 'output' },
  { name: 'ReadinessResponse', schema: readinessResponseSchema, io: 'output' },
  { name: 'UserProfileRecord', schema: userProfileSchema, io: 'output' },
  {
    name: 'TenantDiscoveryRecord',
    schema: tenantDiscoverySchema,
    io: 'output',
  },
  { name: 'PlatformAdminRecord', schema: platformAdminSchema, io: 'output' },
  { name: 'MeResponse', schema: meResponseSchema, io: 'output' },
  { name: 'UpdateMeRequest', schema: updateMeBodySchema, io: 'input' },
  { name: 'UpdateMeResponse', schema: updateMeResponseSchema, io: 'output' },
  {
    name: 'ListPlatformAdminsResponse',
    schema: listAdminsResponseSchema,
    io: 'output',
  },
  {
    name: 'GrantPlatformAdminRequest',
    schema: grantAdminBodySchema,
    io: 'input',
  },
  {
    name: 'PlatformAdminResponse',
    schema: platformAdminResponseSchema,
    io: 'output',
  },
  {
    name: 'PlatformMeResponse',
    schema: platformMeResponseSchema,
    io: 'output',
  },
  {
    name: 'RevokeSessionsResponse',
    schema: revokeSessionsResponseSchema,
    io: 'output',
  },
  {
    name: 'PlatformOverviewResponse',
    schema: platformOverviewResponseSchema,
    io: 'output',
  },
  {
    name: 'ListOwnerInvitationsResponse',
    schema: listOwnerInvitationsResponseSchema,
    io: 'output',
  },
  { name: 'TenantScope', schema: tenantScopeSchema, io: 'output' },
  { name: 'TenantRecord', schema: tenantRecordSchema, io: 'output' },
  { name: 'TenantSettingsRecord', schema: tenantSettingsSchema, io: 'output' },
  {
    name: 'TenantSubscriptionRecord',
    schema: tenantSubscriptionSchema,
    io: 'output',
  },
  { name: 'TenantRoleRecord', schema: tenantRoleSchema, io: 'output' },
  {
    name: 'TenantMembershipRecord',
    schema: tenantMembershipSchema,
    io: 'output',
  },
  {
    name: 'OwnerInvitationSummary',
    schema: ownerInvitationSummarySchema,
    io: 'output',
  },
  { name: 'AuditLogRecord', schema: auditLogRecordSchema, io: 'output' },
  {
    name: 'ListTenantsResponse',
    schema: listTenantsResponseSchema,
    io: 'output',
  },
  {
    name: 'ProvisionTenantRequest',
    schema: provisionTenantBodySchema,
    io: 'input',
  },
  {
    name: 'ProvisionTenantResponse',
    schema: provisionTenantResponseSchema,
    io: 'output',
  },
  {
    name: 'PlatformTenantSummaryResponse',
    schema: platformTenantSummaryResponseSchema,
    io: 'output',
  },
  {
    name: 'TransitionTenantLifecycleRequest',
    schema: lifecycleBodySchema,
    io: 'input',
  },
  {
    name: 'TenantRecordResponse',
    schema: tenantRecordResponseSchema,
    io: 'output',
  },
  {
    name: 'SetTenantSubscriptionRequest',
    schema: subscriptionBodySchema,
    io: 'input',
  },
  {
    name: 'TenantSubscriptionResponse',
    schema: subscriptionResponseSchema,
    io: 'output',
  },
  {
    name: 'IssueOwnerInvitationRequest',
    schema: ownerInvitationBodySchema,
    io: 'input',
  },
  {
    name: 'InvitationResponse',
    schema: invitationResponseSchema,
    io: 'output',
  },
  {
    name: 'ListAuditLogsResponse',
    schema: listAuditLogsResponseSchema,
    io: 'output',
  },
  {
    name: 'AcceptInvitationRequest',
    schema: acceptInvitationBodySchema,
    io: 'input',
  },
  {
    name: 'AcceptInvitationResponse',
    schema: acceptInvitationResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantOverviewResponse',
    schema: tenantOverviewResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantWorkspaceContextResponse',
    schema: tenantWorkspaceContextResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateTenantSettingsRequest',
    schema: patchTenantSettingsBodySchema,
    io: 'input',
  },
  {
    name: 'UpdateTenantSettingsResponse',
    schema: updateTenantSettingsResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantSubscriptionOverviewResponse',
    schema: tenantSubscriptionOverviewResponseSchema,
    io: 'output',
  },
  {
    name: 'ListTenantAuditResponse',
    schema: listTenantAuditResponseSchema,
    io: 'output',
  },
  {
    name: 'PermissionCatalogEntry',
    schema: permissionCatalogEntrySchema,
    io: 'output',
  },
  {
    name: 'PermissionCatalogResponse',
    schema: permissionCatalogResponseSchema,
    io: 'output',
  },
  { name: 'ListRolesResponse', schema: listRolesResponseSchema, io: 'output' },
  { name: 'CreateRoleRequest', schema: createRoleBodySchema, io: 'input' },
  { name: 'UpdateRoleRequest', schema: updateRoleBodySchema, io: 'input' },
  { name: 'RoleResponse', schema: roleResponseSchema, io: 'output' },
  {
    name: 'ListMembershipsResponse',
    schema: listMembershipsResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateMembershipRequest',
    schema: updateMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'MembershipResponse',
    schema: membershipResponseSchema,
    io: 'output',
  },
  {
    name: 'TransferOwnershipRequest',
    schema: transferOwnershipBodySchema,
    io: 'input',
  },
  {
    name: 'ListInvitationsResponse',
    schema: listInvitationsResponseSchema,
    io: 'output',
  },
  {
    name: 'CreateStaffInvitationRequest',
    schema: createStaffInvitationBodySchema,
    io: 'input',
  },
  { name: 'BranchRecord', schema: branchRecordSchema, io: 'output' },
  {
    name: 'ListBranchesResponse',
    schema: listBranchesResponseSchema,
    io: 'output',
  },
  {
    name: 'CreateBranchRequest',
    schema: createBranchBodySchema,
    io: 'input',
  },
  {
    name: 'UpdateBranchRequest',
    schema: updateBranchBodySchema,
    io: 'input',
  },
  { name: 'BranchResponse', schema: branchResponseSchema, io: 'output' },
  {
    name: 'CatalogItemRecord',
    schema: catalogItemRecordSchema,
    io: 'output',
  },
  {
    name: 'ListCatalogItemsResponse',
    schema: listCatalogItemsResponseSchema,
    io: 'output',
  },
  {
    name: 'CreateCatalogItemRequest',
    schema: createCatalogItemBodySchema,
    io: 'input',
  },
  {
    name: 'UpdateCatalogItemRequest',
    schema: updateCatalogItemBodySchema,
    io: 'input',
  },
  {
    name: 'CatalogItemResponse',
    schema: catalogItemResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantLocalizationDefaults',
    schema: tenantLocalizationDefaultsSchema,
    io: 'output',
  },
  {
    name: 'BusinessSettingsRecord',
    schema: businessSettingsRecordSchema,
    io: 'output',
  },
  {
    name: 'BusinessSettingsResponse',
    schema: businessSettingsResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateBusinessSettingsRequest',
    schema: patchBusinessSettingsBodySchema,
    io: 'input',
  },
  {
    name: 'GymReceiptSettings',
    schema: gymReceiptSettingsSchema,
    io: 'output',
  },
  {
    name: 'GymSettingsRecord',
    schema: gymSettingsRecordSchema,
    io: 'output',
  },
  {
    name: 'GymSettingsResponse',
    schema: gymSettingsResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateGymSettingsRequest',
    schema: patchGymSettingsBodySchema,
    io: 'input',
  },
  { name: 'PhotoCrop', schema: photoCropSchema, io: 'output' },
  { name: 'CustomerRecord', schema: customerRecordSchema, io: 'output' },
  {
    name: 'ListCustomersResponse',
    schema: listCustomersResponseSchema,
    io: 'output',
  },
  {
    name: 'CreateCustomerRequest',
    schema: createCustomerBodySchema,
    io: 'input',
  },
  {
    name: 'UpdateCustomerRequest',
    schema: updateCustomerBodySchema,
    io: 'input',
  },
  {
    name: 'CustomerResponse',
    schema: customerResponseSchema,
    io: 'output',
  },
  {
    name: 'CustomerLinkInvitationSummary',
    schema: customerLinkInvitationSummarySchema,
    io: 'output',
  },
  {
    name: 'CreateCustomerLinkInvitationRequest',
    schema: createCustomerLinkInvitationBodySchema,
    io: 'input',
  },
  {
    name: 'CustomerLinkInvitationResponse',
    schema: customerLinkInvitationResponseSchema,
    io: 'output',
  },
  {
    name: 'AcceptCustomerLinkRequest',
    schema: acceptCustomerLinkBodySchema,
    io: 'input',
  },
  {
    name: 'AcceptCustomerLinkResponse',
    schema: acceptCustomerLinkResponseSchema,
    io: 'output',
  },
  {
    name: 'GymCustomerProfileRecord',
    schema: gymCustomerProfileRecordSchema,
    io: 'output',
  },
  {
    name: 'GymCustomerProfileResponse',
    schema: gymCustomerProfileResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateGymCustomerProfileRequest',
    schema: patchGymCustomerProfileBodySchema,
    io: 'input',
  },
  { name: 'GymPlanRecord', schema: gymPlanRecordSchema, io: 'output' },
  {
    name: 'ListGymPlansResponse',
    schema: listGymPlansResponseSchema,
    io: 'output',
  },
  { name: 'GymPlanResponse', schema: gymPlanResponseSchema, io: 'output' },
  {
    name: 'CreateGymPlanRequest',
    schema: createGymPlanBodySchema,
    io: 'input',
  },
  {
    name: 'UpdateGymPlanRequest',
    schema: updateGymPlanBodySchema,
    io: 'input',
  },
  {
    name: 'GymMembershipPlanSnapshot',
    schema: gymMembershipPlanSnapshotSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipRecord',
    schema: gymMembershipRecordSchema,
    io: 'output',
  },
  {
    name: 'ListGymMembershipsResponse',
    schema: listGymMembershipsResponseSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipResponse',
    schema: gymMembershipResponseSchema,
    io: 'output',
  },
  {
    name: 'EnrollGymMembershipRequest',
    schema: enrollGymMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'RenewGymMembershipRequest',
    schema: renewGymMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'CancelGymMembershipRequest',
    schema: cancelGymMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'GymMembershipHistoryEvent',
    schema: gymMembershipHistoryEventSchema,
    io: 'output',
  },
  {
    name: 'ListGymMembershipHistoryResponse',
    schema: listGymMembershipHistoryResponseSchema,
    io: 'output',
  },
  { name: 'InvoiceRecord', schema: invoiceRecordSchema, io: 'output' },
  {
    name: 'CreateInvoiceRequest',
    schema: createInvoiceBodySchema,
    io: 'input',
  },
  { name: 'InvoiceResponse', schema: invoiceResponseSchema, io: 'output' },
  {
    name: 'ListInvoicesResponse',
    schema: listInvoicesResponseSchema,
    io: 'output',
  },
  {
    name: 'InvoicesSummaryResponse',
    schema: invoicesSummaryResponseSchema,
    io: 'output',
  },
  {
    name: 'CustomersSummaryResponse',
    schema: customersSummaryResponseSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipsSummaryResponse',
    schema: gymMembershipsSummaryResponseSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipCheckoutPreviewRequest',
    schema: gymMembershipCheckoutPreviewBodySchema,
    io: 'input',
  },
  {
    name: 'GymMembershipCheckoutPreviewResponse',
    schema: gymMembershipCheckoutPreviewResponseSchema,
    io: 'output',
  },
  {
    name: 'LedgerEntryRecord',
    schema: ledgerEntryRecordSchema,
    io: 'output',
  },
  {
    name: 'ListLedgerResponse',
    schema: listLedgerResponseSchema,
    io: 'output',
  },
  {
    name: 'ReconstructedAccountBalance',
    schema: reconstructedAccountBalanceSchema,
    io: 'output',
  },
  {
    name: 'AccountBalanceResponse',
    schema: accountBalanceResponseSchema,
    io: 'output',
  },
  {
    name: 'PaymentAllocationRecord',
    schema: paymentAllocationRecordSchema,
    io: 'output',
  },
  { name: 'PaymentRecord', schema: paymentRecordSchema, io: 'output' },
  {
    name: 'RecordPaymentRequest',
    schema: recordPaymentBodySchema,
    io: 'input',
  },
  { name: 'PaymentResponse', schema: paymentResponseSchema, io: 'output' },
  {
    name: 'ListPaymentsResponse',
    schema: listPaymentsResponseSchema,
    io: 'output',
  },
  {
    name: 'HistoricalReceiptRecord',
    schema: historicalReceiptRecordSchema,
    io: 'output',
  },
  {
    name: 'ListHistoricalReceiptsResponse',
    schema: listHistoricalReceiptsResponseSchema,
    io: 'output',
  },
  {
    name: 'ApplyCustomerCreditRequest',
    schema: applyCustomerCreditBodySchema,
    io: 'input',
  },
  {
    name: 'ApplyCustomerCreditResponse',
    schema: applyCustomerCreditResponseSchema,
    io: 'output',
  },
  {
    name: 'ListAllocationsResponse',
    schema: listAllocationsResponseSchema,
    io: 'output',
  },
  {
    name: 'VoidInvoiceRequest',
    schema: voidInvoiceBodySchema,
    io: 'input',
  },
  {
    name: 'ReversePaymentRequest',
    schema: reversePaymentBodySchema,
    io: 'input',
  },
  {
    name: 'CreditNoteRecord',
    schema: creditNoteRecordSchema,
    io: 'output',
  },
  {
    name: 'IssueCreditNoteRequest',
    schema: issueCreditNoteBodySchema,
    io: 'input',
  },
  {
    name: 'CreditNoteResponse',
    schema: creditNoteResponseSchema,
    io: 'output',
  },
  {
    name: 'ListCreditNotesResponse',
    schema: listCreditNotesResponseSchema,
    io: 'output',
  },
  {
    name: 'RefundRecord',
    schema: refundRecordSchema,
    io: 'output',
  },
  {
    name: 'IssueRefundRequest',
    schema: issueRefundBodySchema,
    io: 'input',
  },
  {
    name: 'RefundResponse',
    schema: refundResponseSchema,
    io: 'output',
  },
  {
    name: 'ListRefundsResponse',
    schema: listRefundsResponseSchema,
    io: 'output',
  },
  {
    name: 'BillingReconciliationReport',
    schema: billingReconciliationReportSchema,
    io: 'output',
  },
  {
    name: 'BillingReconciliationResponse',
    schema: billingReconciliationResponseSchema,
    io: 'output',
  },
  {
    name: 'ValidateCoreImportRequest',
    schema: validateCoreImportRequestSchema,
    io: 'input',
  },
  {
    name: 'ValidateGymImportRequest',
    schema: validateGymImportRequestSchema,
    io: 'input',
  },
  {
    name: 'ValidateImportResponse',
    schema: validateImportResponseSchema,
    io: 'output',
  },
  {
    name: 'ExecuteImportRequest',
    schema: executeImportRequestSchema,
    io: 'input',
  },
  {
    name: 'ExecuteImportResponse',
    schema: executeImportResponseSchema,
    io: 'output',
  },
  {
    name: 'ListImportJobsResponse',
    schema: listImportJobsResponseSchema,
    io: 'output',
  },
  {
    name: 'GetImportJobResponse',
    schema: getImportJobResponseSchema,
    io: 'output',
  },
  {
    name: 'ListDataMovementActivityResponse',
    schema: listDataMovementActivityResponseSchema,
    io: 'output',
  },
  {
    name: 'ListPlatformTenantBranchesResponse',
    schema: listPlatformTenantBranchesResponseSchema,
    io: 'output',
  },
  {
    name: 'ListExportDatasetsResponse',
    schema: listExportDatasetsResponseSchema,
    io: 'output',
  },
  {
    name: 'PreviewPlatformExportRequest',
    schema: previewPlatformExportRequestSchema,
    io: 'input',
  },
  {
    name: 'PreviewPlatformExportResponse',
    schema: previewPlatformExportResponseSchema,
    io: 'output',
  },
  {
    name: 'CreatePlatformExportRequest',
    schema: createPlatformExportRequestSchema,
    io: 'input',
  },
  {
    name: 'CreatePlatformExportResponse',
    schema: createPlatformExportResponseSchema,
    io: 'output',
  },
  {
    name: 'OpeningBalanceRecord',
    schema: openingBalanceRecordSchema,
    io: 'output',
  },
  {
    name: 'ListOpeningBalancesResponse',
    schema: listOpeningBalancesResponseSchema,
    io: 'output',
  },
  {
    name: 'SubmitPublicPlatformInquiryBody',
    schema: submitPublicPlatformInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'SubmitPublicPlatformInquiryResponse',
    schema: submitPublicPlatformInquiryResponseSchema,
    io: 'output',
  },
  {
    name: 'PlatformInquiryRecord',
    schema: platformInquiryRecordSchema,
    io: 'output',
  },
  {
    name: 'ListPlatformInquiriesResponse',
    schema: listPlatformInquiriesResponseSchema,
    io: 'output',
  },
  {
    name: 'GetPlatformInquiryResponse',
    schema: getPlatformInquiryResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdatePlatformInquiryBody',
    schema: updatePlatformInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'TenantWebsiteConfig',
    schema: tenantWebsiteConfigSchema,
    io: 'output',
  },
  {
    name: 'UpdateTenantWebsiteBody',
    schema: updateTenantWebsiteBodySchema,
    io: 'input',
  },
  {
    name: 'GetTenantWebsiteResponse',
    schema: getTenantWebsiteResponseSchema,
    io: 'output',
  },
  {
    name: 'PublicWebsitePayload',
    schema: publicWebsitePayloadSchema,
    io: 'output',
  },
  {
    name: 'GetPublicWebsiteResponse',
    schema: getPublicWebsiteResponseSchema,
    io: 'output',
  },
  {
    name: 'ResolvePublicDomainResponse',
    schema: resolvePublicDomainResponseSchema,
    io: 'output',
  },
  {
    name: 'UploadWebsiteMediaResponse',
    schema: uploadWebsiteMediaResponseSchema,
    io: 'output',
  },
  {
    name: 'VerifyCustomDomainResponse',
    schema: verifyCustomDomainResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantInquiryRecord',
    schema: tenantInquiryRecordSchema,
    io: 'output',
  },
  {
    name: 'SubmitPublicTenantInquiryBody',
    schema: submitPublicTenantInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'SubmitPublicTenantInquiryResponse',
    schema: submitPublicTenantInquiryResponseSchema,
    io: 'output',
  },
  {
    name: 'CreatePortalInquiryBody',
    schema: createPortalInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'UpdatePortalInquiryBody',
    schema: updatePortalInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'AddInquiryCommunicationBody',
    schema: addInquiryCommunicationBodySchema,
    io: 'input',
  },
  {
    name: 'ConvertInquiryBody',
    schema: convertInquiryBodySchema,
    io: 'input',
  },
  {
    name: 'ListTenantInquiriesResponse',
    schema: listTenantInquiriesResponseSchema,
    io: 'output',
  },
  {
    name: 'GetTenantInquiryResponse',
    schema: getTenantInquiryResponseSchema,
    io: 'output',
  },
  {
    name: 'ConvertInquiryResponse',
    schema: convertInquiryResponseSchema,
    io: 'output',
  },
  {
    name: 'EnrollAndBillGymMembershipRequest',
    schema: enrollAndBillGymMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'RenewAndBillGymMembershipRequest',
    schema: renewAndBillGymMembershipBodySchema,
    io: 'input',
  },
  {
    name: 'GymMembershipBilledResponse',
    schema: gymMembershipBilledResponseSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipCorrectionImpactRequest',
    schema: gymMembershipCorrectionImpactBodySchema,
    io: 'input',
  },
  {
    name: 'GymMembershipCorrectionImpactResponse',
    schema: gymMembershipCorrectionImpactResponseSchema,
    io: 'output',
  },
  {
    name: 'FinancialReportResponse',
    schema: financialReportResponseSchema,
    io: 'output',
  },
  {
    name: 'GymMembershipAnalyticsResponse',
    schema: gymMembershipAnalyticsResponseSchema,
    io: 'output',
  },
  {
    name: 'TenantNotificationSettingsResponse',
    schema: tenantNotificationSettingsResponseSchema,
    io: 'output',
  },
  {
    name: 'UpdateTenantNotificationSettingsRequest',
    schema: updateTenantNotificationSettingsBodySchema,
    io: 'input',
  },
  {
    name: 'NotificationTemplatesResponse',
    schema: notificationTemplatesResponseSchema,
    io: 'output',
  },
  {
    name: 'CreateDocumentShareRequest',
    schema: createDocumentShareBodySchema,
    io: 'input',
  },
  {
    name: 'DocumentShareResponse',
    schema: documentShareResponseSchema,
    io: 'output',
  },
  {
    name: 'PreviewNotificationRequest',
    schema: previewNotificationBodySchema,
    io: 'input',
  },
  {
    name: 'NotificationPreviewResponse',
    schema: notificationPreviewResponseSchema,
    io: 'output',
  },
  {
    name: 'ManualWhatsAppShareRequest',
    schema: manualWhatsAppShareBodySchema,
    io: 'input',
  },
  {
    name: 'ManualWhatsAppShareResponse',
    schema: manualWhatsAppShareResponseSchema,
    io: 'output',
  },
  {
    name: 'SendAutomatedNotificationRequest',
    schema: sendAutomatedNotificationBodySchema,
    io: 'input',
  },
  {
    name: 'NotificationDeliveryResponse',
    schema: notificationDeliveryResponseSchema,
    io: 'output',
  },
  {
    name: 'ListNotificationDeliveriesResponse',
    schema: listNotificationDeliveriesResponseSchema,
    io: 'output',
  },
  {
    name: 'GymReminderQueueResponse',
    schema: gymReminderQueueResponseSchema,
    io: 'output',
  },
  {
    name: 'DispatchGymRemindersRequest',
    schema: dispatchGymRemindersBodySchema,
    io: 'input',
  },
  {
    name: 'DispatchGymRemindersResponse',
    schema: dispatchGymRemindersResponseSchema,
    io: 'output',
  },
];

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

export const EXPECTED_FOUNDATION_OPERATIONS: ReadonlyArray<{
  method: (typeof HTTP_METHODS)[number];
  path: string;
  public?: boolean;
  expectsBody?: boolean;
  expectsBinaryBody?: boolean;
  binaryResponse?: boolean;
  binaryPdfResponse?: boolean;
  binaryExportResponse?: boolean;
  expectsIdempotencyKey?: boolean;
  successStatus: string;
}> = [
  { method: 'get', path: '/v1/health', public: true, successStatus: '200' },
  { method: 'get', path: '/v1/ready', public: true, successStatus: '200' },
  { method: 'get', path: '/v1/me', successStatus: '200' },
  {
    method: 'patch',
    path: '/v1/me',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/me/revoke-sessions',
    successStatus: '201',
  },
  { method: 'get', path: '/v1/platform/me', successStatus: '200' },
  { method: 'get', path: '/v1/platform/overview', successStatus: '200' },
  { method: 'get', path: '/v1/platform/admins', successStatus: '200' },
  {
    method: 'post',
    path: '/v1/platform/admins',
    expectsBody: true,
    successStatus: '201',
  },
  { method: 'delete', path: '/v1/platform/admins/{uid}', successStatus: '200' },
  {
    method: 'post',
    path: '/v1/platform/admins/{uid}/revoke-sessions',
    successStatus: '201',
  },
  { method: 'get', path: '/v1/platform/tenants', successStatus: '200' },
  {
    method: 'post',
    path: '/v1/platform/tenants',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/owner-invitations',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/subscription-history',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/lifecycle',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'put',
    path: '/v1/platform/tenants/{tenantId}/subscription',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/invitations/owner',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  { method: 'get', path: '/v1/platform/audit', successStatus: '200' },
  {
    method: 'post',
    path: '/v1/invitations/accept',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  { method: 'get', path: '/v1/tenants/{tenantId}', successStatus: '200' },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/context',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/subscription',
    successStatus: '200',
  },
  { method: 'get', path: '/v1/tenants/{tenantId}/audit', successStatus: '200' },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/permissions',
    successStatus: '200',
  },
  { method: 'get', path: '/v1/tenants/{tenantId}/roles', successStatus: '200' },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/roles',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/roles/{roleId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'delete',
    path: '/v1/tenants/{tenantId}/roles/{roleId}',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/memberships',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/memberships/{uid}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'delete',
    path: '/v1/tenants/{tenantId}/memberships/{uid}',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/ownership/transfer',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/invitations',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/invitations',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/invitations/{invitationId}/revoke',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/branches',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/branches',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/branches/{branchId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/branches/{branchId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/branches/{branchId}/archive',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/branches/{branchId}/reactivate',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/catalog/items',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/catalog/items',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/catalog/items/{itemId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/catalog/items/{itemId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/business/settings',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/business/settings',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/settings',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/gym/settings',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/me',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/me/photo',
    binaryResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/customers',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/{customerId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/customers/{customerId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/archive',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/restore',
    successStatus: '200',
  },
  {
    method: 'put',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/photo',
    expectsBinaryBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/photo',
    binaryResponse: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/link-invitation',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'delete',
    path: '/v1/tenants/{tenantId}/customers/{customerId}/link',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/customer-links/accept',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/gym/customers/{customerId}/profile',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/customers/me/memberships',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/plans',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/plans',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/plans/{planId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/gym/plans/{planId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/plans/{planId}/archive',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/plans/{planId}/reactivate',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/memberships',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/renew',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/cancel',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/history',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/me/invoices',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/invoices',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/invoices',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/ledger',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/accounts/{customerId}/balance',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/payments',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/historical-receipts',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/payments',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/payments/{paymentId}',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/credits/apply',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}/allocations',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}/void',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/payments/{paymentId}/reverse',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/credit-notes',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/credit-notes',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/refunds',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/billing/refunds',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/reconciliation',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/enroll-and-bill',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/renew-and-bill',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/{membershipId}/correction-impact',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/summary',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/memberships/summary',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/invoices/summary',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/memberships/checkout-preview',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/reports/financial',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/invoices/{invoiceId}/pdf',
    binaryPdfResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/payments/{paymentId}/pdf',
    binaryPdfResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/historical-receipts/{receiptId}/pdf',
    binaryPdfResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/customers/me/invoices/{invoiceId}/pdf',
    binaryPdfResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/analytics/memberships',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/notifications/settings',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/notifications/settings',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/notifications/templates',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/document-shares',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/document-shares/{shareId}/revoke',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/preview',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/manual-whatsapp',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/confirm-manual',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/send-automated',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/notifications/deliveries/{deliveryId}/retry',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/notifications/deliveries',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/shared-documents/{token}',
    public: true,
    binaryPdfResponse: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/gym/reminders/queue',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/gym/reminders/dispatch',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/billing/opening-balances',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/branches',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/imports/validate',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/imports/{jobId}/execute',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/imports',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/imports/{jobId}',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/activity',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/gym/imports/validate',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/gym/imports/{jobId}/execute',
    expectsBody: true,
    expectsIdempotencyKey: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/exports/datasets',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/exports/preview',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/platform/tenants/{tenantId}/data/exports',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/platform/tenants/{tenantId}/data/exports/{exportId}/download',
    binaryExportResponse: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/public/platform/inquiries',
    public: true,
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/platform/inquiries',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/platform/inquiries/{inquiryId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/platform/inquiries/{inquiryId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/public/sites/resolve',
    public: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/public/sites/{tenantSlug}',
    public: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/public/sites/{tenantSlug}/media/{slot}',
    public: true,
    binaryResponse: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/public/sites/{tenantSlug}/inquiries',
    public: true,
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/website',
    successStatus: '200',
  },
  {
    method: 'put',
    path: '/v1/tenants/{tenantId}/website',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/website/preview',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/website/publish',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/website/unpublish',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/website/custom-domain/verify',
    successStatus: '200',
  },
  {
    method: 'put',
    path: '/v1/tenants/{tenantId}/website/media/{slot}',
    expectsBinaryBody: true,
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/website/media/{slot}',
    binaryResponse: true,
    successStatus: '200',
  },
  {
    method: 'delete',
    path: '/v1/tenants/{tenantId}/website/media/{slot}',
    successStatus: '200',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/inquiries',
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/inquiries',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'get',
    path: '/v1/tenants/{tenantId}/inquiries/{inquiryId}',
    successStatus: '200',
  },
  {
    method: 'patch',
    path: '/v1/tenants/{tenantId}/inquiries/{inquiryId}',
    expectsBody: true,
    successStatus: '200',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/inquiries/{inquiryId}/communications',
    expectsBody: true,
    successStatus: '201',
  },
  {
    method: 'post',
    path: '/v1/tenants/{tenantId}/inquiries/{inquiryId}/convert',
    expectsBody: true,
    successStatus: '200',
  },
];

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Multi-Tenant SaaS Foundation API')
    .setDescription(
      'Versioned REST API for the multi-tenant SaaS foundation and product modules.'
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Firebase Auth ID token',
      },
      'FirebaseBearerAuth'
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);

  document.components = document.components ?? {};
  const schemas: Record<string, SchemaObject | ReferenceObject> = {
    ...(document.components.schemas ?? {}),
  };
  for (const entry of COMPONENT_SCHEMAS) {
    schemas[entry.name] = zodToOpenApiSchema(entry.schema, entry.io);
  }
  document.components.schemas = schemas;

  document.components.headers = {
    ...(document.components.headers ?? {}),
    'X-Request-Id': {
      description:
        'Correlation ID echoed from request or generated per request',
      required: true,
      schema: { type: 'string' },
    },
  };

  for (const pathItem of Object.values(document.paths ?? {})) {
    if (!pathItem) {
      continue;
    }
    for (const method of HTTP_METHODS) {
      const op = pathItem[method] as OperationObject | undefined;
      if (!op?.responses) {
        continue;
      }
      for (const response of Object.values(op.responses)) {
        if (response && !('$ref' in response)) {
          const respObj = response as ResponseObject;
          respObj.headers = {
            ...(respObj.headers ?? {}),
            'X-Request-Id': { $ref: '#/components/headers/X-Request-Id' },
          };
        }
      }
    }
  }

  return document;
}

function collectRefs(node: unknown, refs: Set<string>, issues: string[]): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectRefs(item, refs, issues);
    }
    return;
  }
  const record = node as Record<string, unknown>;
  if ('$schema' in record) {
    issues.push(
      'Found forbidden JSON Schema $schema keyword in OpenAPI document'
    );
  }
  if (typeof record.$ref === 'string') {
    refs.add(record.$ref);
  }
  for (const value of Object.values(record)) {
    collectRefs(value, refs, issues);
  }
}

export function validateOpenApiDocument(document: OpenAPIObject): void {
  const issues: string[] = [];

  if (!document.openapi?.startsWith('3.0.')) {
    issues.push(`Expected OpenAPI 3.0.x version, got ${document.openapi}`);
  }
  if (!document.components?.securitySchemes?.FirebaseBearerAuth) {
    issues.push('Missing FirebaseBearerAuth security scheme');
  }

  const schemas = document.components?.schemas ?? {};
  const headers = document.components?.headers ?? {};
  if (Object.keys(schemas).length === 0) {
    issues.push('components.schemas must not be empty');
  }
  if (!schemas.ApiErrorEnvelope) {
    issues.push('Missing ApiErrorEnvelope schema in components.schemas');
  }
  if (!headers['X-Request-Id']) {
    issues.push('Missing X-Request-Id header in components.headers');
  }

  const actualOperations = new Set<string>();
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    if (!pathItem) {
      continue;
    }
    for (const method of HTTP_METHODS) {
      if (pathItem[method]) {
        actualOperations.add(`${method.toUpperCase()} ${path}`);
      }
    }
  }

  for (const expected of EXPECTED_FOUNDATION_OPERATIONS) {
    const key = `${expected.method.toUpperCase()} ${expected.path}`;
    const op = document.paths?.[expected.path]?.[expected.method] as
      OperationObject | undefined;
    if (!op) {
      issues.push(`Missing expected operation: ${key}`);
      continue;
    }

    const params = (op.parameters ?? []).filter(
      (param): param is ParameterObject => !('$ref' in param)
    );

    const templateParams = [...expected.path.matchAll(/\{([^}]+)\}/g)].map(
      (match) => match[1]
    );
    for (const paramName of templateParams) {
      const declared = params.find(
        (param) => param.in === 'path' && param.name === paramName
      );
      if (!declared || !declared.required || !declared.schema) {
        issues.push(
          `${key} is missing required path parameter definition for {${paramName}}`
        );
      }
    }

    if (expected.expectsIdempotencyKey) {
      const idemHeader = params.find(
        (param) =>
          param.in === 'header' &&
          param.name.toLowerCase() === 'idempotency-key'
      );
      if (!idemHeader || !idemHeader.required) {
        issues.push(`${key} is missing required Idempotency-Key header`);
      }
    }

    const hasBearerSecurity = Boolean(
      op.security?.some((entry) => 'FirebaseBearerAuth' in entry)
    );
    if (expected.public && hasBearerSecurity) {
      issues.push(`Public operation ${key} must not require Bearer auth`);
    }
    if (!expected.public && !hasBearerSecurity) {
      issues.push(`Protected operation ${key} must require FirebaseBearerAuth`);
    }

    if (expected.expectsBody) {
      const body =
        op.requestBody && !('$ref' in op.requestBody) ? op.requestBody : null;
      const jsonSchema = body?.content?.['application/json']?.schema;
      if (!jsonSchema) {
        issues.push(`${key} is missing application/json requestBody schema`);
      }
    }

    if (expected.expectsBinaryBody) {
      const body =
        op.requestBody && !('$ref' in op.requestBody) ? op.requestBody : null;
      const hasImageMedia =
        Boolean(body?.content?.['image/jpeg']?.schema) &&
        Boolean(body?.content?.['image/png']?.schema) &&
        Boolean(body?.content?.['image/webp']?.schema);
      if (!hasImageMedia) {
        issues.push(
          `${key} is missing binary image requestBody schemas (image/jpeg, image/png, image/webp)`
        );
      }
    }

    const successResp = op.responses?.[expected.successStatus];
    if (!successResp || '$ref' in successResp) {
      issues.push(
        `${key} is missing success response ${expected.successStatus}`
      );
    } else {
      const respObj = successResp as ResponseObject;
      if (expected.binaryResponse) {
        const hasImageResp =
          Boolean(respObj.content?.['image/jpeg']?.schema) &&
          Boolean(respObj.content?.['image/png']?.schema) &&
          Boolean(respObj.content?.['image/webp']?.schema);
        if (!hasImageResp) {
          issues.push(
            `${key} response ${expected.successStatus} is missing binary image schemas`
          );
        }
      } else if (expected.binaryPdfResponse) {
        if (!respObj.content?.['application/pdf']?.schema) {
          issues.push(
            `${key} response ${expected.successStatus} is missing application/pdf schema`
          );
        }
      } else if (expected.binaryExportResponse) {
        const hasExportResp =
          Boolean(respObj.content?.['text/csv']?.schema) &&
          Boolean(
            respObj.content?.[
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            ]?.schema
          ) &&
          Boolean(respObj.content?.['application/zip']?.schema);
        if (!hasExportResp) {
          issues.push(
            `${key} response ${expected.successStatus} is missing binary export schemas`
          );
        }
      } else if (!respObj.content?.['application/json']?.schema) {
        issues.push(
          `${key} response ${expected.successStatus} is missing application/json schema`
        );
      }
      if (!respObj.headers?.['X-Request-Id']) {
        issues.push(
          `${key} response ${expected.successStatus} is missing X-Request-Id header`
        );
      }
    }

    const errorCodes = Object.keys(op.responses ?? {}).filter((code) =>
      /^[45]\d\d$/.test(code)
    );
    if (errorCodes.length === 0) {
      issues.push(`${key} must document error responses`);
    }
    for (const errorCode of errorCodes) {
      const errResp = op.responses?.[errorCode];
      if (!errResp || '$ref' in errResp) {
        continue;
      }
      const errSchema = (errResp as ResponseObject).content?.[
        'application/json'
      ]?.schema;
      if (
        !errSchema ||
        !('$ref' in errSchema) ||
        errSchema.$ref !== '#/components/schemas/ApiErrorEnvelope'
      ) {
        issues.push(
          `${key} error response ${errorCode} must reference ApiErrorEnvelope`
        );
      }
    }
  }

  const expectedSet = new Set(
    EXPECTED_FOUNDATION_OPERATIONS.map(
      (entry) => `${entry.method.toUpperCase()} ${entry.path}`
    )
  );
  for (const actual of actualOperations) {
    if (!expectedSet.has(actual)) {
      issues.push(`Undocumented operation present in OpenAPI: ${actual}`);
    }
  }

  const refs = new Set<string>();
  collectRefs(document, refs, issues);
  for (const ref of refs) {
    if (ref.startsWith('#/components/schemas/')) {
      const name = ref.slice('#/components/schemas/'.length);
      if (!schemas[name]) {
        issues.push(`Unresolved schema $ref: ${ref}`);
      }
    } else if (ref.startsWith('#/components/headers/')) {
      const name = ref.slice('#/components/headers/'.length);
      if (!headers[name]) {
        issues.push(`Unresolved header $ref: ${ref}`);
      }
    } else {
      issues.push(`Unsupported $ref target: ${ref}`);
    }
  }

  if (issues.length > 0) {
    throw new Error(
      `OpenAPI structural validation failed (${issues.length} issue(s)):\n- ${issues.join('\n- ')}`
    );
  }
}
