import {
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiStandardErrors,
  ApiZodBody,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import { CurrentIdentity, RequireRevocationCheck } from './auth.decorators';
import { updateMeBodySchema } from './identity.schemas';
import type {
  AuthenticatedRequest,
  TenantDiscoveryRecord,
  UserProfileRecord,
  VerifiedIdentity,
} from './identity.types';

type MeResponse = {
  profile: UserProfileRecord;
  tenants: TenantDiscoveryRecord[];
};

@ApiTags('identity')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('me')
export class MeController {
  constructor(
    @Inject(IdentityRepository)
    private readonly identityRepository: IdentityRepository
  ) {}

  @Get()
  @RequireRevocationCheck()
  @ApiOperation({
    summary: 'Get verified user profile and tenant discovery list',
  })
  @ApiZodResponse(200, 'MeResponse', 'Verified user profile and discovery list')
  @ApiStandardErrors([401, 403])
  async getMe(
    @CurrentIdentity() identity: VerifiedIdentity
  ): Promise<MeResponse> {
    const [profile, tenants] = await Promise.all([
      this.identityRepository.getOrCreateUserProfile(identity),
      this.identityRepository.listUserTenantDiscoveries(identity.uid),
    ]);

    return { profile, tenants };
  }

  @Patch()
  @RequireRevocationCheck()
  @ApiOperation({ summary: 'Update allowlisted self-profile fields' })
  @ApiZodBody('UpdateMeRequest')
  @ApiZodResponse(200, 'UpdateMeResponse', 'Updated user profile')
  @ApiStandardErrors([400, 401, 403])
  async updateMe(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() rawBody: unknown
  ): Promise<{ profile: UserProfileRecord }> {
    const input = parseOrThrow(
      updateMeBodySchema,
      rawBody,
      'Only allowlisted profile fields may be updated'
    );
    const profile = await this.identityRepository.updateUserProfile(
      identity,
      input.displayName
    );
    return { profile };
  }

  @Post('revoke-sessions')
  @RequireRevocationCheck()
  @ApiOperation({
    summary: 'Revoke all active refresh tokens for the authenticated user',
  })
  @ApiZodResponse(
    201,
    'RevokeSessionsResponse',
    'Session revocation confirmation'
  )
  @ApiStandardErrors([401, 403])
  async revokeMySessions(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest
  ): Promise<{ uid: string; revokedAt: string }> {
    return this.identityRepository.revokeUserSessions({
      targetUid: identity.uid,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
  }
}
