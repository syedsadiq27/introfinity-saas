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
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequirePlatformPermission,
} from './auth.decorators';
import {
  grantAdminBodySchema,
  listAdminsQuerySchema,
} from './identity.schemas';
import type {
  AuthenticatedRequest,
  PlatformAdminRecord,
  VerifiedIdentity,
} from './identity.types';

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
  @ApiStandardErrors([400, 401, 403, 409])
  async grantAdmin(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{ admin: PlatformAdminRecord }> {
    const input = parseOrThrow(grantAdminBodySchema, rawBody);
    const admin = await this.identityRepository.upsertPlatformAdmin({
      uid: input.uid,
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
}
