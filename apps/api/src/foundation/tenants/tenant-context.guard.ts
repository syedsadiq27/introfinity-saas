import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantRepository } from '../../infrastructure/firebase/tenant.repository';
import {
  getOwnerEffectivePermissions,
  getPermissionProductKey,
  isRegisteredTenantPermission,
} from '../access-control/access-policy';
import { REQUIRE_FRESH_AUTH_KEY } from '../identity/auth.decorators';
import { isFreshAuth } from '../identity/auth-policy';
import type {
  TenantAuthenticatedRequest,
  TenantPermission,
  TenantRequestContext,
} from './tenant.types';
import { evaluateTenantAccess, isTenantRoutePath } from './tenant-policy';

export const TENANT_ACCESS_KEY = 'tenantAccessRequirement';

export type TenantAccessRequirement = {
  permission: TenantPermission;
  allowOwnerWhenSuspendedOrCanceled?: boolean;
};

export const RequireTenantPermission = (
  permission: TenantPermission,
  options?: { allowOwnerWhenSuspendedOrCanceled?: boolean }
) =>
  SetMetadata(TENANT_ACCESS_KEY, {
    permission,
    allowOwnerWhenSuspendedOrCanceled:
      options?.allowOwnerWhenSuspendedOrCanceled ?? false,
  } satisfies TenantAccessRequirement);

export const CurrentTenantContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantRequestContext => {
    const req = ctx.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    if (!req.tenantContext) {
      throw new Error('Resolved tenant context missing from request');
    }
    return req.tenantContext;
  }
);

@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<TenantAuthenticatedRequest>();
    const requestPath = `${request.baseUrl ?? ''}${request.path ?? ''}`;
    const isTenantPath = isTenantRoutePath(requestPath);

    const requirement =
      this.reflector.getAllAndOverride<TenantAccessRequirement>(
        TENANT_ACCESS_KEY,
        [context.getHandler(), context.getClass()]
      );
    if (!requirement) {
      if (isTenantPath) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Tenant endpoint requires explicit authorization metadata',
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

    const rawTenantId = request.params?.tenantId;
    const tenantId =
      typeof rawTenantId === 'string' &&
      /^[A-Za-z0-9._-]{1,128}$/.test(rawTenantId)
        ? rawTenantId
        : null;
    if (!tenantId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Tenant access denied',
      });
    }

    // Resolve authoritative tenant-side records directly (never reverse discovery indexes).
    const loaded = await this.tenantRepository.loadTenantContext(
      tenantId,
      request.identity.uid
    );
    const decision = evaluateTenantAccess({
      tenant: loaded.tenant,
      subscription: loaded.subscription,
      membership: loaded.membership,
      role: loaded.role,
      requiredPermission: requirement.permission,
      permissionLookup: {
        isRegistered: isRegisteredTenantPermission,
        getProductKey: getPermissionProductKey,
        getOwnerEffectivePermissions,
      },
      allowOwnerWhenSuspendedOrCanceled:
        requirement.allowOwnerWhenSuspendedOrCanceled,
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.code,
        message: decision.message,
      });
    }

    const requireFreshAuth = Boolean(
      this.reflector.getAllAndOverride<boolean>(REQUIRE_FRESH_AUTH_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );
    if (requireFreshAuth && !isFreshAuth(request.identity.authTime)) {
      throw new ForbiddenException({
        code: 'FRESH_AUTH_REQUIRED',
        message: 'Recent authentication is required for this operation',
      });
    }

    request.tenantContext = {
      tenant: loaded.tenant!,
      subscription: loaded.subscription,
      membership: loaded.membership!,
      role: loaded.role!,
      subscriptionWarning: decision.subscriptionWarning,
    };
    return true;
  }
}
