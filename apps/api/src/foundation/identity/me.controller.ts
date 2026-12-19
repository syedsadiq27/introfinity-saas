import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { parseOrThrow } from '../../common/validation';
import { IdentityRepository } from '../../infrastructure/firebase/identity.repository';
import { CurrentIdentity } from './auth.decorators';
import type {
  TenantDiscoveryRecord,
  UserProfileRecord,
  VerifiedIdentity,
} from './identity.types';

const updateMeSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).nullable(),
  })
  .strict();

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
  @ApiOperation({
    summary: 'Get verified user profile and tenant discovery list',
  })
  @ApiOkResponse({ description: 'Verified user profile and discovery list' })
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
  @ApiOperation({ summary: 'Update allowlisted self-profile fields' })
  @ApiOkResponse({ description: 'Updated user profile' })
  async updateMe(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() rawBody: unknown
  ): Promise<{ profile: UserProfileRecord }> {
    const input = parseOrThrow(
      updateMeSchema,
      rawBody,
      'Only allowlisted profile fields may be updated'
    );
    const profile = await this.identityRepository.updateUserProfile(
      identity,
      input.displayName
    );
    return { profile };
  }
}
