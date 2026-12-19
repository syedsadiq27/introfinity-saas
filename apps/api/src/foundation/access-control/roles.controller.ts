import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { resourceIdSchema } from '../../common/api-schemas';
import {
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { AccessControlRepository } from '../../infrastructure/firebase/access-control.repository';
import {
  CurrentIdentity,
  RequireRevocationCheck,
} from '../identity/auth.decorators';
import type { VerifiedIdentity } from '../identity/identity.types';
import type {
  TenantAuthenticatedRequest,
  TenantRequestContext,
  TenantRoleRecord,
} from '../tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../tenants/tenant-context.guard';
import {
  createRoleBodySchema,
  listRolesQuerySchema,
  updateRoleBodySchema,
} from './access-control.schemas';
import {
  getPermissionCatalogResponse,
  type PermissionCatalogEntry,
} from './access-policy';

@ApiTags('tenant-rbac')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
export class RolesController {
  constructor(
    @Inject(AccessControlRepository)
    private readonly accessControl: AccessControlRepository
  ) {}

  @Get('permissions')
  @RequireTenantPermission('tenant:roles:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Read versioned backend permission catalog' })
  @ApiZodResponse(
    200,
    'PermissionCatalogResponse',
    'Versioned backend tenant permission catalog'
  )
  @ApiStandardErrors([401, 403])
  getPermissionCatalog(@CurrentTenantContext() ctx: TenantRequestContext): {
    catalogVersion: number;
    permissions: readonly PermissionCatalogEntry[];
  } {
    return getPermissionCatalogResponse(
      ctx.subscription?.enabledProducts ?? []
    );
  }

  @Get('roles')
  @RequireTenantPermission('tenant:roles:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'List tenant roles (cursor-paginated)' })
  @ApiZodQuery(listRolesQuerySchema)
  @ApiZodResponse(200, 'ListRolesResponse', 'Paginated tenant roles')
  @ApiStandardErrors([400, 401, 403])
  async listRoles(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: TenantRoleRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listRolesQuerySchema, rawQuery);
    const result = await this.accessControl.listRoles({
      tenantId: ctx.tenant.tenantId,
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('roles')
  @RequireTenantPermission('tenant:roles:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({ summary: 'Create a custom tenant role' })
  @ApiZodBody('CreateRoleRequest')
  @ApiZodResponse(201, 'RoleResponse', 'Created custom tenant role')
  @ApiStandardErrors([400, 401, 403])
  async createRole(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{ role: TenantRoleRecord }> {
    const input = parseOrThrow(createRoleBodySchema, rawBody);
    const role = await this.accessControl.createCustomRole({
      ctx,
      name: input.name,
      permissions: input.permissions,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { role };
  }

  @Patch('roles/:roleId')
  @RequireTenantPermission('tenant:roles:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('roleId', 'Custom role identifier')
  @ApiOperation({
    summary: 'Update a custom tenant role (system owner role is immutable)',
  })
  @ApiZodBody('UpdateRoleRequest')
  @ApiZodResponse(200, 'RoleResponse', 'Updated custom tenant role')
  @ApiStandardErrors([400, 401, 403, 404])
  async updateRole(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('roleId') rawRoleId: string,
    @Body() rawBody: unknown
  ): Promise<{ role: TenantRoleRecord }> {
    const roleId = parseOrThrow(resourceIdSchema, rawRoleId, 'Invalid roleId');
    const input = parseOrThrow(updateRoleBodySchema, rawBody);
    if (input.name === undefined && input.permissions === undefined) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one of name or permissions must be provided',
      });
    }
    const role = await this.accessControl.updateCustomRole({
      ctx,
      roleId,
      name: input.name,
      permissions: input.permissions,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { role };
  }

  @Delete('roles/:roleId')
  @RequireTenantPermission('tenant:roles:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('roleId', 'Custom role identifier')
  @ApiOperation({ summary: 'Archive an unused custom tenant role' })
  @ApiZodResponse(200, 'RoleResponse', 'Archived custom tenant role')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async archiveRole(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('roleId') rawRoleId: string
  ): Promise<{ role: TenantRoleRecord }> {
    const roleId = parseOrThrow(resourceIdSchema, rawRoleId, 'Invalid roleId');
    const role = await this.accessControl.archiveCustomRole({
      ctx,
      roleId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { role };
  }
}
