export type ParsedApiErrors = {
  summary: string;
  fieldErrors: Record<string, string>;
};

export function extractApiFieldErrors(error: unknown): ParsedApiErrors {
  if (!error || typeof error !== 'object') {
    return { summary: 'An unexpected error occurred.', fieldErrors: {} };
  }

  const errObj = error as {
    message?: unknown;
    details?: unknown;
  };

  const summary =
    typeof errObj.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : 'Request failed. Please check the highlighted fields.';

  const fieldErrors: Record<string, string> = {};
  const details = errObj.details;
  if (details && typeof details === 'object' && 'issues' in details) {
    const rawIssues = (details as { issues?: unknown }).issues;
    if (Array.isArray(rawIssues)) {
      for (const issue of rawIssues) {
        if (!issue || typeof issue !== 'object') {
          continue;
        }
        const issueObj = issue as { path?: unknown; message?: unknown };
        const msg =
          typeof issueObj.message === 'string' ? issueObj.message : '';
        if (!msg) {
          continue;
        }
        const pathParts = Array.isArray(issueObj.path)
          ? issueObj.path.map(String).filter(Boolean)
          : typeof issueObj.path === 'string' && issueObj.path
            ? [issueObj.path]
            : [];
        const fieldKey = pathParts.join('.');
        if (fieldKey && !fieldErrors[fieldKey]) {
          fieldErrors[fieldKey] = msg;
        }
      }
    }
  }

  return { summary, fieldErrors };
}

const ACTION_LABEL_OVERRIDES: Record<string, string> = {
  'tenant.provisioned': 'Organization provisioned',
  'tenant.lifecycle_changed': 'Organization status changed',
  'tenant.settings_updated': 'Business settings updated',
  'tenant.website.published': 'Website published',
  'tenant.website.updated': 'Website updated',
  'subscription.updated': 'Subscription updated',
  'branch.created': 'Branch created',
  'branch.updated': 'Branch updated',
  'branch.archived': 'Branch archived',
  'customer.created': 'Member added',
  'customer.updated': 'Member updated',
  'customer.archived': 'Member archived',
  'role.created': 'Role created',
  'role.updated': 'Role updated',
  'role.archived': 'Role archived',
  'membership.updated': 'Staff access updated',
  'membership.removed': 'Staff member removed',
  'invitation.created': 'Invitation sent',
  'invitation.accepted': 'Invitation accepted',
  'invitation.revoked': 'Invitation revoked',
  'gym.plan.created': 'Membership plan created',
  'gym.plan.updated': 'Membership plan updated',
  'gym.plan.archived': 'Membership plan archived',
  'gym.membership.enrolled': 'Membership enrolled',
  'gym.membership.renewed': 'Membership renewed',
  'gym.membership.canceled': 'Membership canceled',
  'billing.invoice.issued': 'Invoice issued',
  'billing.invoice.voided': 'Invoice voided',
  'billing.payment.recorded': 'Payment recorded',
  'billing.payment.reversed': 'Payment reversed',
  'billing.credit_note.issued': 'Credit note issued',
  'billing.refund.issued': 'Refund issued',
};

export function formatAuditActionLabel(action: string): string {
  if (ACTION_LABEL_OVERRIDES[action]) {
    return ACTION_LABEL_OVERRIDES[action];
  }
  return action
    .replace(/[._]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatStatusLabel(status: string): string {
  return status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => `${c}${c}`)
          .join('')
      : cleaned;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const rgbA = parseHexRgb(hexA);
  const rgbB = parseHexRgb(hexB);
  if (!rgbA || !rgbB) {
    return 1;
  }
  const lA = relativeLuminance(rgbA);
  const lB = relativeLuminance(rgbB);
  const lighter = Math.max(lA, lB);
  const darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getReadableContrastText(backgroundHex: string): string {
  const darkText = '#0f172a';
  const lightText = '#ffffff';
  const darkRatio = getContrastRatio(darkText, backgroundHex);
  const lightRatio = getContrastRatio(lightText, backgroundHex);
  return darkRatio >= lightRatio ? darkText : lightText;
}
