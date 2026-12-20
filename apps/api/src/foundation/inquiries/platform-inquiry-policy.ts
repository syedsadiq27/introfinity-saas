import { createHash } from 'node:crypto';

const MIN_HUMAN_SUBMISSION_MS = 1200;

export function detectInquirySpam(params: {
  websiteTrap?: string;
  submittedAfterMs?: number;
}): { isSpam: boolean; reason: string | null } {
  if (
    typeof params.websiteTrap === 'string' &&
    params.websiteTrap.trim().length > 0
  ) {
    return { isSpam: true, reason: 'honeypot_triggered' };
  }
  if (
    typeof params.submittedAfterMs === 'number' &&
    params.submittedAfterMs < MIN_HUMAN_SUBMISSION_MS
  ) {
    return { isSpam: true, reason: 'submitted_too_quickly' };
  }
  return { isSpam: false, reason: null };
}

export function normalizeInquiryEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeOptionalPhone(
  phone: string | null | undefined
): string | null {
  if (!phone) {
    return null;
  }
  const cleaned = phone.trim().replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : null;
}

export function hashCallerKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}
