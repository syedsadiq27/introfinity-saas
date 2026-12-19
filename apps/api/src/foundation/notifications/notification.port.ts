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

export interface NotificationPort {
  sendInvitation(message: InvitationNotification): Promise<void>;
}
