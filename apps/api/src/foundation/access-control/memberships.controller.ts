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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ApiIdempotencyHeader,
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { AccessControlRepository } from '../../infrastructure/firebase/access-control.repository';
import { InvitationRepository } from '../../infrastructure/firebase/invitation.repository';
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
import {
  createStaffInvitationBodySchema,
  listInvitationsQuerySchema,
  listMembershipsQuerySchema,
  transferOwnershipBodySchema,
  updateMembershipBodySchema,
} from './access-control.schemas';

@ApiTags('tenant-memberships')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId')
export class MembershipsController {
  constructor(
    @Inject(AccessControlRepository)
    private readonly accessControl: AccessControlRepository,
    @Inject(InvitationRepository)
    private readonly invitations: InvitationRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort
  ) {}

  @Get('memberships')
  @RequireTenantPermission('tenant:memberships:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List tenant staff memberships within authorized scope',
  })
  @ApiZodQuery(listMembershipsQuerySchema)
  @ApiZodResponse(
    200,
    'ListMembershipsResponse',
    'Paginated tenant staff memberships within authorized scope'
  )
  @ApiStandardErrors([400, 401, 403])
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('uid', 'Firebase Auth UID of the staff member')
  @ApiOperation({
    summary: 'Update staff role, scope, or suspend/reactivate membership',
  })
  @ApiZodBody('UpdateMembershipRequest')
  @ApiZodResponse(200, 'MembershipResponse', 'Updated staff membership')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updateMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('uid') rawUid: string,
    @Body() rawBody: unknown
  ): Promise<{ membership: TenantMembershipRecord }> {
    const targetUid = parseOrThrow(
      resourceIdSchema,
      rawUid,
      'Invalid member UID'
    );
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('uid', 'Firebase Auth UID of the staff member')
  @ApiOperation({ summary: 'Remove a staff membership from the tenant' })
  @ApiZodResponse(200, 'MembershipResponse', 'Removed staff membership')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async removeMembership(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('uid') rawUid: string
  ): Promise<{ membership: TenantMembershipRecord }> {
    const targetUid = parseOrThrow(
      resourceIdSchema,
      rawUid,
      'Invalid member UID'
    );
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Initiate ownership transfer requiring explicit recipient acceptance',
  })
  @ApiZodBody('TransferOwnershipRequest')
  @ApiZodResponse(
    201,
    'InvitationResponse',
    'Created pending ownership transfer invitation summary'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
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
    const result = await this.invitations.initiateOwnershipTransfer({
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List tenant staff invitations within authorized scope',
  })
  @ApiZodQuery(listInvitationsQuerySchema)
  @ApiZodResponse(
    200,
    'ListInvitationsResponse',
    'Paginated tenant invitations within authorized scope'
  )
  @ApiStandardErrors([400, 401, 403])
  async listInvitations(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: OwnerInvitationSummary[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listInvitationsQuerySchema, rawQuery);
    const result = await this.invitations.listInvitations({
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary: 'Create and dispatch a staff invitation via NotificationPort',
  })
  @ApiZodBody('CreateStaffInvitationRequest')
  @ApiZodResponse(
    201,
    'InvitationResponse',
    'Created pending staff invitation summary'
  )
  @ApiStandardErrors([400, 401, 403, 409])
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
    const result = await this.invitations.createStaffInvitation({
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
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('invitationId', 'Invitation identifier')
  @ApiOperation({ summary: 'Revoke a pending tenant staff invitation' })
  @ApiZodResponse(200, 'InvitationResponse', 'Revoked invitation summary')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async revokeStaffInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('invitationId') rawInvitationId: string
  ): Promise<{ invitation: OwnerInvitationSummary }> {
    const invitationId = parseOrThrow(
      resourceIdSchema,
      rawInvitationId,
      'Invalid invitationId'
    );
    const invitation = await this.invitations.revokeStaffInvitation({
      ctx,
      invitationId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { invitation };
  }
}
