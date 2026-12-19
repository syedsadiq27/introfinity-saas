import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import {
  IS_PUBLIC_KEY,
  PLATFORM_PERMISSION_KEY,
  REQUIRE_FRESH_AUTH_KEY,
  REQUIRE_REVOCATION_CHECK_KEY,
} from './auth.decorators';
import { extractBearerToken, isPlatformRoutePath } from './auth-policy';
import type {
  AuthenticatedRequest,
  PlatformPermission,
} from './identity.types';

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdentityRepository)
    private readonly identityRepository: IdentityRepository
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(request.header('authorization'));
    if (!token) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Missing or invalid Authorization Bearer token',
      });
    }

    const requiredPlatformPermissions = this.reflector.getAllAndOverride<
      PlatformPermission[]
    >(PLATFORM_PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    const requiresFreshAuth = Boolean(
      this.reflector.getAllAndOverride<boolean>(REQUIRE_FRESH_AUTH_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );
    const requiresRevocationCheck = Boolean(
      this.reflector.getAllAndOverride<boolean>(REQUIRE_REVOCATION_CHECK_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );

    const requestPath = `${request.baseUrl ?? ''}${request.path ?? ''}`;
    const checkRevoked =
      Boolean(requiredPlatformPermissions?.length) ||
      requiresFreshAuth ||
      requiresRevocationCheck ||
      isPlatformRoutePath(requestPath);
    const identity = await this.identityRepository.verifyIdToken(
      token,
      checkRevoked
    );

    const status = await this.identityRepository.getUserStatus(identity.uid);
    if (status === 'disabled') {
      throw new ForbiddenException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled',
      });
    }

    request.identity = identity;
    return true;
  }
}
