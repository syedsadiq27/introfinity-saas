import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpException,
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
import { CurrentIdentity } from '../identity/auth.decorators';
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

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ATTEMPTS = 20;

@ApiTags('invitations')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('invitations')
export class InvitationsController {
  private readonly attemptTimestamps = new Map<string, number[]>();

  constructor(
    @Inject(TenantRepository)
    private readonly tenantRepository: TenantRepository
  ) {}

  private enforceRateLimit(uid: string): void {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const recent = (this.attemptTimestamps.get(uid) ?? []).filter(
      (timestamp) => timestamp > cutoff
    );
    if (recent.length >= RATE_LIMIT_MAX_ATTEMPTS) {
      this.attemptTimestamps.set(uid, recent);
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many invitation acceptance attempts; retry later',
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
    recent.push(now);
    this.attemptTimestamps.set(uid, recent);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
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
    this.enforceRateLimit(identity.uid);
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
