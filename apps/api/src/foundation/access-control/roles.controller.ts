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
import { z } from 'zod';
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
  getPermissionCatalogResponse,
  type PermissionCatalogEntry,
} from './access-policy';

const roleIdParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

const listRolesQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

const createRoleBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    permissions: z.array(z.string().trim().min(1)).min(1).max(50),
  })
  .strict();

const updateRoleBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    permissions: z.array(z.string().trim().min(1)).min(1).max(50).optional(),
  })
  .strict();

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
  @ApiOperation({ summary: 'Read versioned backend permission catalog' })
  getPermissionCatalog(): {
    catalogVersion: number;
    permissions: readonly PermissionCatalogEntry[];
  } {
    return getPermissionCatalogResponse();
  }

  @Get('roles')
  @RequireTenantPermission('tenant:roles:read')
  @ApiOperation({ summary: 'List tenant roles (cursor-paginated)' })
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
  @ApiOperation({ summary: 'Create a custom tenant role' })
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
  @ApiOperation({
    summary: 'Update a custom tenant role (system owner role is immutable)',
  })
  async updateRole(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('roleId') rawRoleId: string,
    @Body() rawBody: unknown
  ): Promise<{ role: TenantRoleRecord }> {
    const roleId = parseOrThrow(roleIdParamSchema, rawRoleId, 'Invalid roleId');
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
  @ApiOperation({ summary: 'Archive an unused custom tenant role' })
  async archiveRole(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('roleId') rawRoleId: string
  ): Promise<{ role: TenantRoleRecord }> {
    const roleId = parseOrThrow(roleIdParamSchema, rawRoleId, 'Invalid roleId');
    const role = await this.accessControl.archiveCustomRole({
      ctx,
      roleId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { role };
  }
}
