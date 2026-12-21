import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN } from '../../infrastructure/firebase/firebase.service';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import {
  PLATFORM_PERMISSION_KEY,
  REQUIRE_FRESH_AUTH_KEY,
} from './auth.decorators';
import {
  evaluatePlatformAccess,
  isPlatformEmailVerificationRequired,
  isPlatformMfaRequired,
  isPlatformRoutePath,
} from './auth-policy';
import type {
  AuthenticatedRequest,
  PlatformPermission,
} from './identity.types';

@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Inject(IdentityRepository)
    private readonly identityRepository: IdentityRepository
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const requestPath = `${request.baseUrl ?? ''}${request.path ?? ''}`;
    const isPlatformPath = isPlatformRoutePath(requestPath);

    const requiredPermissions = this.reflector.getAllAndOverride<
      PlatformPermission[]
    >(PLATFORM_PERMISSION_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      // Fail closed if any /v1/platform/* route lacks explicit platform permission metadata.
      if (isPlatformPath) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Platform endpoint requires explicit authorization metadata',
        });
      }
      return true;
    }

    if (!request.identity) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required',
      });
    }

    const requireFreshAuth = Boolean(
      this.reflector.getAllAndOverride<boolean>(REQUIRE_FRESH_AUTH_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );

    const admin = await this.identityRepository.getPlatformAdmin(
      request.identity.uid
    );
    const decision = evaluatePlatformAccess({
      identity: request.identity,
      admin,
      requiredPermissions,
      requireMfa: isPlatformMfaRequired(this.env.appEnv),
      requireVerifiedEmail: isPlatformEmailVerificationRequired(
        this.env.appEnv
      ),
      requireFreshAuth,
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.code,
        message: decision.message,
      });
    }

    request.platformAdmin = admin!;
    return true;
  }
}
