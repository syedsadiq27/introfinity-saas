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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { idempotencyKeySchema } from '../../common/api-schemas';
import {
  ApiIdempotencyHeader,
  ApiStandardErrors,
  ApiZodBody,
  ApiZodResponse,
} from '../../common/openapi-schemas';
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
import { acceptInvitationBodySchema } from './tenant.schemas';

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
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary: 'Accept an expiring single-use invitation using its raw token',
  })
  @ApiZodBody('AcceptInvitationRequest')
  @ApiZodResponse(
    200,
    'AcceptInvitationResponse',
    'Accepted invitation membership and resulting tenant status'
  )
  @ApiStandardErrors([400, 401, 403, 409, 429])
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
