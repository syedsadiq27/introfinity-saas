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
  evaluateCustomerSelfAccess,
  getOwnerEffectivePermissions,
  getPermissionProductKey,
  isRegisteredTenantPermission,
} from '../access-control/access-policy';
import { REQUIRE_FRESH_AUTH_KEY } from '../identity/auth.decorators';
import { isFreshAuth } from '../identity/auth-policy';
import type {
  CustomerSelfContext,
  TenantAuthenticatedRequest,
  TenantPermission,
  TenantRequestContext,
} from './tenant.types';
import { evaluateTenantAccess, isTenantRoutePath } from './tenant-policy';

export const TENANT_ACCESS_KEY = 'tenantAccessRequirement';
export const TENANT_MEMBERSHIP_ACCESS_KEY = 'tenantMembershipAccessRequirement';
export const CUSTOMER_SELF_ACCESS_KEY = 'customerSelfAccessRequirement';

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

export const RequireTenantMembership = () =>
  SetMetadata(TENANT_MEMBERSHIP_ACCESS_KEY, true);

export const RequireCustomerSelfAccess = () =>
  SetMetadata(CUSTOMER_SELF_ACCESS_KEY, true);

export const CurrentTenantContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantRequestContext => {
    const req = ctx.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    if (!req.tenantContext) {
      throw new Error('Resolved tenant context missing from request');
    }
    return req.tenantContext;
  }
);

export const CurrentCustomerSelfContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CustomerSelfContext => {
    const req = ctx.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    if (!req.customerSelfContext) {
      throw new Error('Resolved customer self context missing from request');
    }
    return req.customerSelfContext;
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

    const isCustomerSelfAccess = Boolean(
      this.reflector.getAllAndOverride<boolean>(CUSTOMER_SELF_ACCESS_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );
    const isTenantMembershipAccess = Boolean(
      this.reflector.getAllAndOverride<boolean>(TENANT_MEMBERSHIP_ACCESS_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );
    const requirement =
      this.reflector.getAllAndOverride<TenantAccessRequirement>(
        TENANT_ACCESS_KEY,
        [context.getHandler(), context.getClass()]
      );

    if (!requirement && !isCustomerSelfAccess && !isTenantMembershipAccess) {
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

    if (isCustomerSelfAccess) {
      const loaded = await this.tenantRepository.loadCustomerSelfContext(
        tenantId,
        request.identity.uid
      );
      const decision = evaluateCustomerSelfAccess({
        tenant: loaded.tenant,
        subscription: loaded.subscription,
        customerLink: loaded.customerLink,
        verifiedUid: request.identity.uid,
      });
      if (!decision.allowed) {
        throw new ForbiddenException({
          code: decision.code,
          message: decision.message,
        });
      }

      request.customerSelfContext = {
        tenant: loaded.tenant!,
        subscription: loaded.subscription,
        customerId: decision.customerId,
        subscriptionWarning: decision.subscriptionWarning,
      };
      return true;
    }

    const loaded = await this.tenantRepository.loadTenantContext(
      tenantId,
      request.identity.uid
    );
    const decision = evaluateTenantAccess({
      tenant: loaded.tenant,
      subscription: loaded.subscription,
      membership: loaded.membership,
      role: loaded.role,
      requiredPermission: requirement?.permission,
      permissionLookup: {
        isRegistered: isRegisteredTenantPermission,
        getProductKey: getPermissionProductKey,
        getOwnerEffectivePermissions,
      },
      allowOwnerWhenSuspendedOrCanceled:
        requirement?.allowOwnerWhenSuspendedOrCanceled,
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
