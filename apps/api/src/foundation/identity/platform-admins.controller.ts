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
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { parseOrThrow } from '../../common/validation';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import {
  CurrentIdentity,
  RequireFreshAuth,
  RequirePlatformPermission,
} from './auth.decorators';
import {
  type AuthenticatedRequest,
  PLATFORM_PERMISSIONS,
  type PlatformAdminRecord,
  type VerifiedIdentity,
} from './identity.types';

const listAdminsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
});

const grantAdminBodySchema = z
  .object({
    uid: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9._-]+$/),
    permissions: z.array(z.enum(PLATFORM_PERMISSIONS)).min(1),
  })
  .strict();

const uidParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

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
  @ApiOkResponse({ description: 'Paginated platform operators' })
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
  @ApiOkResponse({ description: 'Platform operator record' })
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
  @ApiOkResponse({ description: 'Revoked platform operator record' })
  async revokeAdmin(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Param('uid') rawUid: string
  ): Promise<{ admin: PlatformAdminRecord }> {
    const uid = parseOrThrow(uidParamSchema, rawUid, 'Invalid operator UID');
    const admin = await this.identityRepository.revokePlatformAdmin({
      uid,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return { admin };
  }
}
