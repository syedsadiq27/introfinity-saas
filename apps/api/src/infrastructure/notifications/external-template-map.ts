export type ExternalProviderTemplateMapping = {
  provider: 'whatsapp_business_cloud';
  externalTemplateName: string;
  languageCode: string;
  orderedParameterKeys: readonly string[];
  approvalStatus: 'disabled_pending_approval';
};

const EXTERNAL_WHATSAPP_TEMPLATE_MAP: Record<
  string,
  ExternalProviderTemplateMapping
> = {
  'membership_renewal_reminder:v1': {
    provider: 'whatsapp_business_cloud',
    externalTemplateName: 'gym_renewal_reminder_v1',
    languageCode: 'en',
    orderedParameterKeys: [
      'customerName',
      'planName',
      'timingPhrase',
      'endDate',
      'branchName',
      'tenantName',
    ],
    approvalStatus: 'disabled_pending_approval',
  },
  'membership_enrolled:v1': {
    provider: 'whatsapp_business_cloud',
    externalTemplateName: 'gym_membership_enrolled_v1',
    languageCode: 'en',
    orderedParameterKeys: [
      'customerName',
      'planName',
      'startDate',
      'endDate',
      'branchName',
      'tenantName',
    ],
    approvalStatus: 'disabled_pending_approval',
  },
  'membership_renewed:v1': {
    provider: 'whatsapp_business_cloud',
    externalTemplateName: 'gym_membership_renewed_v1',
    languageCode: 'en',
    orderedParameterKeys: [
      'customerName',
      'planName',
      'startDate',
      'endDate',
      'branchName',
      'tenantName',
    ],
    approvalStatus: 'disabled_pending_approval',
  },
  'payment_receipt:v1': {
    provider: 'whatsapp_business_cloud',
    externalTemplateName: 'billing_payment_receipt_v1',
    languageCode: 'en',
    orderedParameterKeys: [
      'customerName',
      'amountPaid',
      'paymentDate',
      'paymentMethod',
      'branchName',
      'tenantName',
    ],
    approvalStatus: 'disabled_pending_approval',
  },
  'invoice_summary:v1': {
    provider: 'whatsapp_business_cloud',
    externalTemplateName: 'billing_invoice_summary_v1',
    languageCode: 'en',
    orderedParameterKeys: [
      'customerName',
      'invoiceNumber',
      'totalAmount',
      'balanceDue',
      'branchName',
      'tenantName',
    ],
    approvalStatus: 'disabled_pending_approval',
  },
};

export function resolveExternalProviderTemplateMapping(
  templateKey: string,
  templateVersion: number
): ExternalProviderTemplateMapping | null {
  return (
    EXTERNAL_WHATSAPP_TEMPLATE_MAP[`${templateKey}:v${templateVersion}`] ?? null
  );
}
