import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { BranchRepository } from '../../infrastructure/firebase/branch.repository';
import { TenantRepository } from '../../infrastructure/firebase/tenant.repository';
import {
  getOwnerEffectivePermissions,
  getPermissionProductKey,
  isRegisteredTenantPermission,
} from '../access-control/access-policy';
import {
  CurrentIdentity,
  RequireRevocationCheck,
} from '../identity/auth.decorators';
import type { VerifiedIdentity } from '../identity/identity.types';
import {
  listTenantAuditQuerySchema,
  patchTenantSettingsBodySchema,
} from './tenant.schemas';
import {
  OWNER_ROLE_ID,
  type AuditLogRecord,
  type TenantAuthenticatedRequest,
  type TenantRecord,
  type TenantRequestContext,
  type TenantScope,
  type TenantSettingsRecord,
  type TenantSubscriptionRecord,
} from './tenant.types';
import {
  CurrentTenantContext,
  RequireTenantMembership,
  RequireTenantPermission,
} from './tenant-context.guard';
import {
  computeCallerEnabledProducts,
  computeEffectivePermissions,
} from './tenant-policy';

@ApiTags('tenants')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
export class TenantController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository,
    @Inject(BranchRepository)
    private readonly branchRepository: BranchRepository
  ) {}

  @Get('context')
  @RequireTenantMembership()
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Read minimal authenticated tenant workspace initialization context for the caller',
  })
  @ApiZodResponse(
    200,
    'TenantWorkspaceContextResponse',
    'Minimal tenant identity, caller-relevant products, effective permissions, authorized branches, and subscription warning'
  )
  @ApiStandardErrors([401, 403])
  async getWorkspaceContext(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    tenant: {
      tenantId: string;
      name: string;
      slug: string;
      status: TenantRecord['status'];
      defaultCountryCallingCode?: string | null;
    };
    enabledProducts: string[];
    membership: {
      roleId: string;
      isOwner: boolean;
      scope: TenantScope;
      effectivePermissions: string[];
    };
    authorizedBranches: Array<{
      branchId: string;
      name: string;
      currency: string;
      defaultCountryCallingCode?: string | null;
    }>;
    subscriptionWarning: boolean;
  }> {
    const permissionLookup = {
      isRegistered: isRegisteredTenantPermission,
      getProductKey: getPermissionProductKey,
      getOwnerEffectivePermissions,
    };
    const tenantEnabledProducts = ctx.subscription?.enabledProducts ?? [];
    const effectivePermissions = computeEffectivePermissions({
      role: ctx.role,
      enabledProducts: tenantEnabledProducts,
      permissionLookup,
    });
    const enabledProducts = computeCallerEnabledProducts({
      role: ctx.role,
      enabledProducts: tenantEnabledProducts,
      effectivePermissions,
      permissionLookup,
    });
    const [branchResult, tenantSettings] = await Promise.all([
      this.branchRepository.listBranches({
        tenantId: ctx.tenant.tenantId,
        actorScope: ctx.membership.scope,
        status: 'active',
        limit: 50,
      }),
      this.tenantRepository.getTenantSettings(ctx.tenant.tenantId),
    ]);

    return {
      tenant: {
        tenantId: ctx.tenant.tenantId,
        name: ctx.tenant.name,
        slug: ctx.tenant.slug,
        status: ctx.tenant.status,
        defaultCountryCallingCode:
          tenantSettings?.defaultCountryCallingCode ?? null,
      },
      enabledProducts,
      membership: {
        roleId: ctx.membership.roleId,
        isOwner: ctx.role.isSystem && ctx.role.roleId === OWNER_ROLE_ID,
        scope: ctx.membership.scope,
        effectivePermissions,
      },
      authorizedBranches: branchResult.items.map((branch) => ({
        branchId: branch.branchId,
        name: branch.name,
        currency: branch.currency,
        defaultCountryCallingCode: branch.defaultCountryCallingCode ?? null,
      })),
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get()
  @RequireTenantPermission('tenant:settings:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Read tenant overview and settings' })
  @ApiZodResponse(
    200,
    'TenantOverviewResponse',
    'Tenant overview, settings, and subscription warning flag'
  )
  @ApiStandardErrors([401, 403])
  async getTenant(@CurrentTenantContext() ctx: TenantRequestContext): Promise<{
    tenant: TenantRecord;
    settings: TenantSettingsRecord | null;
    subscriptionWarning: boolean;
  }> {
    const settings = await this.tenantRepository.getTenantSettings(
      ctx.tenant.tenantId
    );
    return {
      tenant: ctx.tenant,
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch()
  @RequireTenantPermission('tenant:settings:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Update allowlisted tenant settings' })
  @ApiZodBody('UpdateTenantSettingsRequest')
  @ApiZodResponse(
    200,
    'UpdateTenantSettingsResponse',
    'Updated tenant settings'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: TenantSettingsRecord;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(patchTenantSettingsBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted settings field must be provided',
      });
    }
    const settings = await this.tenantRepository.updateTenantSettings({
      tenantId: ctx.tenant.tenantId,
      patch,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('subscription')
  @RequireTenantPermission('tenant:subscription:read', {
    allowOwnerWhenSuspendedOrCanceled: true,
  })
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Read tenant manual SaaS subscription status' })
  @ApiZodResponse(
    200,
    'TenantSubscriptionOverviewResponse',
    'Tenant lifecycle and subscription status'
  )
  @ApiStandardErrors([401, 403])
  async getSubscription(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    tenantStatus: TenantRecord['status'];
    subscription: TenantSubscriptionRecord | null;
    subscriptionWarning: boolean;
  }> {
    return {
      tenantStatus: ctx.tenant.status,
      subscription: ctx.subscription,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('audit')
  @RequireTenantPermission('tenant:audit:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'List tenant audit logs (cursor-paginated)' })
  @ApiZodQuery(listTenantAuditQuerySchema)
  @ApiZodResponse(
    200,
    'ListTenantAuditResponse',
    'Paginated tenant audit log entries'
  )
  @ApiStandardErrors([400, 401, 403])
  async listAuditLogs(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: AuditLogRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listTenantAuditQuerySchema, rawQuery);
    const result = await this.tenantRepository.listTenantAuditLogs({
      tenantId: ctx.tenant.tenantId,
      action: query.action,
      actorUid: query.actorUid,
      from: query.from,
      to: query.to,
      search: query.search,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
