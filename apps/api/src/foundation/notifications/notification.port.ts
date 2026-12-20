export const NOTIFICATION_PORT = Symbol('NOTIFICATION_PORT');

export type InvitationNotification = {
  recipientEmail: string;
  tenantId: string;
  tenantName: string;
  invitationId: string;
  kind:
    | 'owner_bootstrap'
    | 'owner_recovery'
    | 'staff'
    | 'ownership_transfer'
    | 'customer_link';
  rawToken: string;
  expiresAt: string;
};

export type NotificationDeliveryChannel = 'whatsapp_automated' | 'email';

export type NotificationDeliveryRequest = {
  deliveryId: string;
  tenantId: string;
  branchId: string | null;
  channel: NotificationDeliveryChannel;
  recipientPhone?: string | null;
  recipientEmail?: string | null;
  templateKey: string;
  templateVersion: number;
  variables: Record<string, string>;
  renderedBody: string;
  dedupeKey: string | null;
  attemptNumber: number;
};

export type NotificationProviderDeliveryStatus =
  'delivered' | 'failed' | 'suppressed_provider_disabled';

export type NotificationProviderDeliveryResult = {
  accepted: boolean;
  status: NotificationProviderDeliveryStatus;
  provider: string;
  providerMessageId: string | null;
  retryable: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  processedAt: string;
};

export interface NotificationPort {
  sendInvitation(message: InvitationNotification): Promise<void>;
  deliverMessage(
    request: NotificationDeliveryRequest
  ): Promise<NotificationProviderDeliveryResult>;
}
