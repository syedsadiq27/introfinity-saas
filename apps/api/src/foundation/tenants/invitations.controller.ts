import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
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
import {
  type AcceptInvitationResponse,
  TenantRepository,
} from '../../infrastructure/firebase/tenant.repository';
import {
  CurrentIdentity,
  RequireRevocationCheck,
} from '../identity/auth.decorators';
import type {
  AuthenticatedRequest,
  VerifiedIdentity,
} from '../identity/identity.types';

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency-Key header is required')
  .max(128);

const acceptInvitationBodySchema = z
  .object({
    token: z.string().trim().min(16).max(512),
  })
  .strict();

@ApiTags('invitations')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('invitations')
export class InvitationsController {
  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @RequireRevocationCheck()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Accept an expiring single-use invitation using its raw token',
  })
  async acceptInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<AcceptInvitationResponse> {
    await this.tenantRepository.enforceInvitationAcceptRateLimit(identity.uid);
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(acceptInvitationBodySchema, rawBody);
    const result = await this.tenantRepository.acceptInvitation({
      rawToken: input.token,
      identity,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });
    return result.body;
  }
}
