import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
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
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN } from '../../infrastructure/firebase/firebase.service';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import { getRegisteredProductKeys } from '../access-control/access-policy';
import { formatProductKeyLabel } from '../tenants/platform-overview-policy';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequirePlatformPermission,
} from './auth.decorators';
import {
  FRESH_AUTH_WINDOW_SECONDS,
  hasValidPlatformMfa,
  isPlatformMfaRequired,
} from './auth-policy';
import {
  grantAdminBodySchema,
  listAdminsQuerySchema,
} from './identity.schemas';
import {
  type AuthenticatedRequest,
  PLATFORM_PERMISSION_CATALOG,
  PLATFORM_PERMISSIONS,
  type PlatformAdminRecord,
  type VerifiedIdentity,
} from './identity.types';

@ApiTags('platform-admins')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform')
@RequirePlatformPermission(...PLATFORM_PERMISSIONS)
export class PlatformSessionController {
  constructor(
    @Inject(IdentityRepository)
    private readonly identityRepository: IdentityRepository,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv
  ) {}

  @Get('me')
  @ApiOperation({
    summary:
      'Get authenticated platform operator permissions, security state, and registered product catalog',
  })
  @ApiZodResponse(
    200,
    'PlatformMeResponse',
    'Authenticated platform operator context and product catalog'
  )
  @ApiStandardErrors([401, 403])
  async getPlatformMe(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest
  ) {
    const [profile, enrolledSecondFactors] = await Promise.all([
      this.identityRepository.getOrCreateUserProfile(identity),
      this.identityRepository.getOperatorMfaStatus(identity.uid),
    ]);
    const admin = request.platformAdmin!;
    const registeredProducts = getRegisteredProductKeys().map((key) => ({
      key,
      label: formatProductKeyLabel(key),
    }));
    const freshAuthExpiresAt = new Date(
      (identity.authTime + FRESH_AUTH_WINDOW_SECONDS) * 1000
    ).toISOString();

    return {
      operator: {
        uid: identity.uid,
        email: profile.email ?? identity.email,
        displayName: profile.displayName,
        emailVerified: identity.emailVerified,
        status: admin.status,
        permissions: admin.permissions,
        mfaRequired: isPlatformMfaRequired(this.env.appEnv),
        mfaVerified: hasValidPlatformMfa(identity),
        enrolledSecondFactors,
        authTime: identity.authTime,
        freshAuthExpiresAt,
      },
      registeredProducts,
      availablePermissions: PLATFORM_PERMISSION_CATALOG.map((entry) => ({
        key: entry.key,
        label: entry.label,
        description: entry.description,
      })),
    };
  }
}

@ApiTags('platform-admins')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/admins')
@RequirePlatformPermission('platform:admins:manage')
export class PlatformAdminsController {
  constructor(
    @Inject(IdentityRepository)
    private readonly identityRepository: IdentityRepository
  ) {}

  @Get()
  @ApiOperation({ summary: 'List platform operators (cursor-paginated)' })
  @ApiZodQuery(listAdminsQuerySchema)
  @ApiZodResponse(
    200,
    'ListPlatformAdminsResponse',
    'Paginated platform operators'
  )
  @ApiStandardErrors([400, 401, 403])
  async listAdmins(@Query() rawQuery: unknown): Promise<{
    data: PlatformAdminRecord[];
    page: { nextCursor: string | null; limit: number };
  }> {
    const query = parseOrThrow(listAdminsQuerySchema, rawQuery);
    const result = await this.identityRepository.listPlatformAdmins(
      query.limit,
      query.cursor
    );
    return {
      data: result.items,
      page: {
        nextCursor: result.nextCursor,
        limit: query.limit,
      },
    };
  }

  @Post()
  @RequireFreshAuth()
  @ApiOperation({ summary: 'Grant or update platform operator permissions' })
  @ApiZodBody('GrantPlatformAdminRequest')
  @ApiZodResponse(201, 'PlatformAdminResponse', 'Platform operator record')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async grantAdmin(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{ admin: PlatformAdminRecord }> {
    const input = parseOrThrow(grantAdminBodySchema, rawBody);
    const targetUid =
      input.uid ??
      (await this.identityRepository.resolveUserUidByEmail(input.email!));
    const admin = await this.identityRepository.upsertPlatformAdmin({
      uid: targetUid,
      permissions: input.permissions,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { admin };
  }

  @Delete(':uid')
  @RequireFreshAuth()
  @ApiOperation({ summary: 'Revoke platform operator permissions' })
  @ApiIdParam('uid', 'Firebase Auth UID of the platform operator')
  @ApiZodResponse(
    200,
    'PlatformAdminResponse',
    'Revoked platform operator record'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async revokeAdmin(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('uid') rawUid: string
  ): Promise<{ admin: PlatformAdminRecord }> {
    const uid = parseOrThrow(resourceIdSchema, rawUid, 'Invalid operator UID');
    const admin = await this.identityRepository.revokePlatformAdmin({
      uid,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { admin };
  }

  @Post(':uid/revoke-sessions')
  @RequireFreshAuth()
  @ApiOperation({
    summary:
      'Revoke active Firebase Auth refresh tokens for a platform operator',
  })
  @ApiIdParam('uid', 'Firebase Auth UID of the target operator')
  @ApiZodResponse(
    201,
    'RevokeSessionsResponse',
    'Session revocation confirmation'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async revokeAdminSessions(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('uid') rawUid: string
  ): Promise<{ uid: string; revokedAt: string }> {
    const uid = parseOrThrow(resourceIdSchema, rawUid, 'Invalid operator UID');
    return this.identityRepository.revokeUserSessions({
      targetUid: uid,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      platformAuditAction: 'platform_admin.sessions_revoked',
    });
  }
}
