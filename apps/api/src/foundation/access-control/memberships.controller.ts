import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { parseOrThrow } from '../../common/validation';
import { AccessControlRepository } from '../../infrastructure/firebase/access-control.repository';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequireRevocationCheck,
} from '../identity/auth.decorators';
import type { VerifiedIdentity } from '../identity/identity.types';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../notifications/notification.port';
import type {
  OwnerInvitationSummary,
  TenantAuthenticatedRequest,
  TenantMembershipRecord,
  TenantRequestContext,
} from '../tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../tenants/tenant-context.guard';

const idParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency-Key header is required')
  .max(128);

const scopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tenant') }).strict(),
  z
    .object({
      type: z.literal('branches'),
      branchIds: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .max(128)
            .regex(/^[A-Za-z0-9._-]+$/)
        )
        .min(1)
        .max(50),
    })
    .strict(),
]);

const listMembershipsQuerySchema = z.object({
  status: z.enum(['active', 'suspended', 'removed']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

const updateMembershipBodySchema = z
  .object({
    roleId: idParamSchema.optional(),
    scope: scopeSchema.optional(),
    status: z.enum(['active', 'suspended']).optional(),
  })
  .strict();

const transferOwnershipBodySchema = z
  .object({
    toUid: idParamSchema,
    demoteCurrentOwnerToRoleId: idParamSchema.optional(),
  })
  .strict();

const listInvitationsQuerySchema = z.object({
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

const createStaffInvitationBodySchema = z
  .object({
    recipientEmail: z.string().trim().email().max(254),
    roleId: idParamSchema,
    scope: scopeSchema,
  })
  .strict();

@ApiTags('tenant-memberships')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
export class MembershipsController {
  constructor(
    @Inject(AccessControlRepository)
    private readonly accessControl: AccessControlRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort
  ) {}

  @Get('memberships')
  @RequireTenantPermission('tenant:memberships:read')
  @ApiOperation({
    summary: 'List tenant staff memberships within authorized scope',
  })
  async listMemberships(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: TenantMembershipRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listMembershipsQuerySchema, rawQuery);
    const result = await this.accessControl.listMemberships({
      ctx,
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

  @Patch('memberships/:uid')
  @RequireTenantPermission('tenant:memberships:write')
  @RequireRevocationCheck()
  @ApiOperation({
    summary: 'Update staff role, scope, or suspend/reactivate membership',
  })
  async updateMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('uid') rawUid: string,
    @Body() rawBody: unknown
  ): Promise<{ membership: TenantMembershipRecord }> {
    const targetUid = parseOrThrow(idParamSchema, rawUid, 'Invalid member UID');
    const input = parseOrThrow(updateMembershipBodySchema, rawBody);
    if (
      input.roleId === undefined &&
      input.scope === undefined &&
      input.status === undefined
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one of roleId, scope, or status must be provided',
      });
    }
    const membership = await this.accessControl.updateMembership({
      ctx,
      targetUid,
      roleId: input.roleId,
      scope: input.scope,
      status: input.status,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { membership };
  }

  @Delete('memberships/:uid')
  @RequireTenantPermission('tenant:memberships:write')
  @RequireRevocationCheck()
  @ApiOperation({ summary: 'Remove a staff membership from the tenant' })
  async removeMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('uid') rawUid: string
  ): Promise<{ membership: TenantMembershipRecord }> {
    const targetUid = parseOrThrow(idParamSchema, rawUid, 'Invalid member UID');
    const membership = await this.accessControl.removeMembership({
      ctx,
      targetUid,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { membership };
  }

  @Post('ownership/transfer')
  @RequireTenantPermission('tenant:ownership:transfer')
  @RequireFreshAuth()
  @RequireRevocationCheck()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary:
      'Initiate ownership transfer requiring explicit recipient acceptance',
  })
  async transferOwnership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(transferOwnershipBodySchema, rawBody);
    const result = await this.accessControl.initiateOwnershipTransfer({
      ctx,
      fromUid: identity.uid,
      toUid: input.toUid,
      demoteCurrentOwnerToRoleId: input.demoteCurrentOwnerToRoleId,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });

    if (!result.replayed && result.notification) {
      await this.notifications.sendInvitation(result.notification);
    }

    return result.body;
  }

  @Get('invitations')
  @RequireTenantPermission('tenant:memberships:invite')
  @ApiOperation({
    summary: 'List tenant staff invitations within authorized scope',
  })
  async listInvitations(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: OwnerInvitationSummary[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listInvitationsQuerySchema, rawQuery);
    const result = await this.accessControl.listInvitations({
      ctx,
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

  @Post('invitations')
  @RequireTenantPermission('tenant:memberships:invite')
  @RequireRevocationCheck()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Create and dispatch a staff invitation via NotificationPort',
  })
  async createStaffInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createStaffInvitationBodySchema, rawBody);
    const result = await this.accessControl.createStaffInvitation({
      ctx,
      recipientEmail: input.recipientEmail,
      roleId: input.roleId,
      scope: input.scope,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });

    if (!result.replayed && result.notification) {
      await this.notifications.sendInvitation(result.notification);
    }

    return result.body;
  }

  @Post('invitations/:invitationId/revoke')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:memberships:invite')
  @RequireRevocationCheck()
  @ApiOperation({ summary: 'Revoke a pending tenant staff invitation' })
  async revokeStaffInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('invitationId') rawInvitationId: string
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const invitationId = parseOrThrow(
      idParamSchema,
      rawInvitationId,
      'Invalid invitationId'
    );
    const invitation = await this.accessControl.revokeStaffInvitation({
      ctx,
      invitationId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { invitation };
  }
}
