import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type {
  AuthenticatedRequest,
  PlatformPermission,
  VerifiedIdentity,
} from './identity.types';

export const IS_PUBLIC_KEY = 'isPublic';
export const PLATFORM_PERMISSION_KEY = 'platformPermissions';
export const REQUIRE_FRESH_AUTH_KEY = 'requireFreshAuth';
export const REQUIRE_REVOCATION_CHECK_KEY = 'requireRevocationCheck';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const RequirePlatformPermission = (
  ...permissions: [PlatformPermission, ...PlatformPermission[]]
) => SetMetadata(PLATFORM_PERMISSION_KEY, permissions);

export const RequireFreshAuth = () => SetMetadata(REQUIRE_FRESH_AUTH_KEY, true);

export const RequireRevocationCheck = () =>
  SetMetadata(REQUIRE_REVOCATION_CHECK_KEY, true);

export const CurrentIdentity = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedIdentity => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.identity) {
      throw new Error('Verified identity missing from authenticated request');
    }
    return req.identity;
  }
);
