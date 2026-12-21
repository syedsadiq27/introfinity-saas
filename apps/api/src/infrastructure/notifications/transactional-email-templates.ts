import type {
  InvitationNotification,
  NotificationDeliveryRequest,
} from '../../foundation/notifications/notification.port';

export type ComposedEmail = {
  subject: string;
  text: string;
  html: string;
  category: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function resolveInvitationCopy(
  kind: InvitationNotification['kind'],
  tenantName: string
): { subject: string; heading: string; intro: string; ctaLabel: string } {
  switch (kind) {
    case 'owner_bootstrap':
      return {
        subject: `Activate your ${tenantName} workspace`,
        heading: `Welcome to ${tenantName}`,
        intro: `Your workspace for ${tenantName} is ready. Accept this invitation to activate your owner account and complete onboarding.`,
        ctaLabel: 'Activate Workspace',
      };
    case 'owner_recovery':
      return {
        subject: `Account recovery invitation for ${tenantName}`,
        heading: `Owner access recovery for ${tenantName}`,
        intro: `An authorized platform administrator issued an owner recovery invitation for ${tenantName}. Use the secure link below to restore owner access.`,
        ctaLabel: 'Recover Owner Access',
      };
    case 'ownership_transfer':
      return {
        subject: `Ownership transfer request for ${tenantName}`,
        heading: `Confirm ownership transfer for ${tenantName}`,
        intro: `You have been invited to become an owner of ${tenantName}. Sign in with the invited email address to accept the transfer.`,
        ctaLabel: 'Accept Ownership Transfer',
      };
    case 'customer_link':
      return {
        subject: `Link your member account at ${tenantName}`,
        heading: `Connect your ${tenantName} member portal`,
        intro: `Use this secure link to connect your sign-in account to your ${tenantName} member profile.`,
        ctaLabel: 'Link Member Account',
      };
    case 'staff':
      return {
        subject: `You are invited to join ${tenantName}`,
        heading: `Join ${tenantName} on the team portal`,
        intro: `You have been invited to join ${tenantName} as a team member. Accept this invitation to get started.`,
        ctaLabel: 'Accept Staff Invitation',
      };
  }
}

export function composeInvitationEmail(
  message: InvitationNotification,
  options: { portalOrigin: string; fromName: string }
): ComposedEmail {
  const baseOrigin = options.portalOrigin.replace(/\/+$/, '');
  const acceptUrl = `${baseOrigin}/invite?token=${encodeURIComponent(
    message.rawToken
  )}`;
  const copy = resolveInvitationCopy(message.kind, message.tenantName);

  const text = [
    copy.heading,
    '',
    copy.intro,
    '',
    `${copy.ctaLabel}: ${acceptUrl}`,
    '',
    `This invitation expires at ${message.expiresAt}.`,
    'If you did not expect this email, you can safely ignore it.',
    '',
    `— ${options.fromName}`,
  ].join('\n');

  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0f172a;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">',
    `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">${escapeHtml(copy.heading)}</h1>`,
    `<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(copy.intro)}</p>`,
    `<p style="margin:0 0 24px;"><a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;font-size:14px;">${escapeHtml(copy.ctaLabel)}</a></p>`,
    `<p style="margin:0 0 8px;font-size:12px;color:#64748b;">Or copy and paste this link into your browser:</p>`,
    `<p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#334155;">${escapeHtml(acceptUrl)}</p>`,
    `<p style="margin:0;font-size:12px;color:#64748b;">Expires at ${escapeHtml(message.expiresAt)}. If you did not expect this email, ignore it.</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');

  return {
    subject: copy.subject,
    text,
    html,
    category: `invitation:${message.kind}`,
  };
}

export function composeNotificationEmail(
  request: NotificationDeliveryRequest,
  options: { fromName: string }
): ComposedEmail {
  const subject =
    request.variables.subject?.trim() ||
    `Notification from ${options.fromName}`;
  const body = request.renderedBody.trim();
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map(
      (block) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(block).replaceAll('\n', '<br />')}</p>`
    )
    .join('');

  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0f172a;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">',
    paragraphs,
    `<p style="margin:24px 0 0;font-size:12px;color:#64748b;">— ${escapeHtml(options.fromName)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');

  return {
    subject,
    text: `${body}\n\n— ${options.fromName}`,
    html,
    category: `notification:${request.templateKey}`,
  };
}
