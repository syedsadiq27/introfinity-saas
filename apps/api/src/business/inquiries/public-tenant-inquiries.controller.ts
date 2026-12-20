import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  ApiStandardErrors,
  ApiZodBody,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { Public } from '../../foundation/identity/auth.decorators';
import { TenantInquiryRepository } from '../../infrastructure/firebase/tenant-inquiry.repository';
import { detectTenantInquirySpam } from './inquiry-policy';
import { submitPublicTenantInquiryBodySchema } from './inquiry.schemas';

@ApiTags('public-sites')
@Controller('public/sites/:tenantSlug/inquiries')
export class PublicTenantInquiriesController {
  constructor(
    @Inject(TenantInquiryRepository)
    private readonly inquiryRepository: TenantInquiryRepository
  ) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({
    name: 'tenantSlug',
    required: true,
    description: 'Published tenant public web slug',
    schema: { type: 'string', minLength: 2, maxLength: 64 },
  })
  @ApiOperation({
    summary:
      'Submit a public prospect inquiry from a published tenant website (rate-limited and spam-protected)',
  })
  @ApiZodBody(
    'SubmitPublicTenantInquiryBody',
    'Prospect contact inquiry payload'
  )
  @ApiZodResponse(
    201,
    'SubmitPublicTenantInquiryResponse',
    'Tenant website inquiry accepted'
  )
  @ApiStandardErrors([400, 404, 429])
  async submitPublicInquiry(
    @Param('tenantSlug') tenantSlug: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const body = parseOrThrow(submitPublicTenantInquiryBodySchema, rawBody);
    const spamCheck = detectTenantInquirySpam({
      websiteTrap: body.websiteTrap,
      submittedAfterMs: body.submittedAfterMs,
    });
    if (spamCheck.isSpam) {
      throw new BadRequestException({
        code: 'SPAM_REJECTED',
        message: 'Inquiry submission could not be accepted',
      });
    }

    const callerKey = `${req.ip ?? 'unknown'}:${req.headers['user-agent'] ?? ''}`;
    return this.inquiryRepository.submitPublicWebsiteInquiry({
      tenantSlug,
      branchId: body.branchId ?? null,
      fullName: body.fullName,
      phone: body.phone,
      email: body.email && body.email.trim() ? body.email.trim() : null,
      interestedService: body.interestedService ?? null,
      message: body.message ?? null,
      callerKey,
    });
  }
}
