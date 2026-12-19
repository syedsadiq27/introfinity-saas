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
  CurrentIdentity,
  RequireRevocationCheck,
} from '../../foundation/identity/auth.decorators';
import type {
  AuthenticatedRequest,
  VerifiedIdentity,
} from '../../foundation/identity/identity.types';
import { CustomerRepository } from '../../infrastructure/firebase/customer.repository';
import { acceptCustomerLinkBodySchema } from './customers.schemas';
import type { CustomerRecord } from './customers.types';

@ApiTags('customer-portal')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('customer-links')
export class CustomerLinksController {
  constructor(
    @Inject(CustomerRepository)
    private readonly customerRepository: CustomerRepository
  ) {}

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @RequireRevocationCheck()
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Accept a single-use verified customer portal link invitation (no implicit staff access)',
  })
  @ApiZodBody('AcceptCustomerLinkRequest')
  @ApiZodResponse(
    200,
    'AcceptCustomerLinkResponse',
    'Linked customer record and tenant ID'
  )
  @ApiStandardErrors([400, 401, 403, 409, 429])
  async acceptLink(
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{ tenantId: string; customer: CustomerRecord }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(acceptCustomerLinkBodySchema, rawBody);
    await this.customerRepository.enforceCustomerLinkAcceptRateLimit(
      identity.uid
    );
    const result = await this.customerRepository.acceptCustomerLink({
      rawToken: input.token,
      identity,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });
    return result.body;
  }
}
