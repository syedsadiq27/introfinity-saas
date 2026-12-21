import type { AppEnv } from '../../config/env';
import type {
  PlatformAdminRecord,
  PlatformPermission,
  VerifiedIdentity,
} from './identity.types';

export const FRESH_AUTH_WINDOW_SECONDS = 300;
export const ALLOWED_FUTURE_CLOCK_SKEW_SECONDS = 30;

export function extractBearerToken(
  authorizationHeader?: string
): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

export function isPlatformRoutePath(path: string): boolean {
  return /^\/v1\/platform(?:\/|$)/.test(path);
}

export function isFreshAuth(
  authTimeSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (
    !Number.isFinite(authTimeSeconds) ||
    !Number.isFinite(nowSeconds) ||
    authTimeSeconds <= 0
  ) {
    return false;
  }
  const ageSeconds = nowSeconds - authTimeSeconds;
  return (
    ageSeconds >= -ALLOWED_FUTURE_CLOCK_SKEW_SECONDS &&
    ageSeconds <= FRESH_AUTH_WINDOW_SECONDS
  );
}

export function isPlatformMfaRequired(appEnv: AppEnv['appEnv']): boolean {
  return appEnv === 'staging' || appEnv === 'production';
}

export function isPlatformEmailVerificationRequired(
  appEnv: AppEnv['appEnv']
): boolean {
  return appEnv === 'staging' || appEnv === 'production';
}

export function hasValidPlatformMfa(identity: VerifiedIdentity): boolean {
  return identity.signInSecondFactor === 'totp';
}

export type PlatformAccessDecision =
  { allowed: true } | { allowed: false; code: string; message: string };

export function evaluatePlatformAccess(params: {
  identity: VerifiedIdentity;
  admin: PlatformAdminRecord | null;
  requiredPermissions: PlatformPermission[];
  requireMfa: boolean;
  requireVerifiedEmail?: boolean;
  requireFreshAuth: boolean;
  nowSeconds?: number;
}): PlatformAccessDecision {
  const {
    identity,
    admin,
    requiredPermissions,
    requireMfa,
    requireVerifiedEmail = false,
    requireFreshAuth,
    nowSeconds,
  } = params;

  if (requiredPermissions.length === 0) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Platform endpoint requires explicit authorization metadata',
    };
  }

  if (!admin || admin.status !== 'active') {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Platform operator access is required',
    };
  }

  const hasPermission = requiredPermissions.some((permission) =>
    admin.permissions.includes(permission)
  );
  if (!hasPermission) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Insufficient platform permissions',
    };
  }

  if (requireVerifiedEmail && !identity.emailVerified) {
    return {
      allowed: false,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      message:
        'Verified email address is required for platform operator access',
    };
  }

  if (requireMfa && !hasValidPlatformMfa(identity)) {
    return {
      allowed: false,
      code: 'MFA_REQUIRED',
      message: 'TOTP multi-factor authentication is required',
    };
  }

  if (requireFreshAuth && !isFreshAuth(identity.authTime, nowSeconds)) {
    return {
      allowed: false,
      code: 'FRESH_AUTH_REQUIRED',
      message: 'Recent authentication is required for this operation',
    };
  }

  return { allowed: true };
}
