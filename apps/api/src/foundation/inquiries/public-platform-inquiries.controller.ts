import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  ApiStandardErrors,
  ApiZodBody,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { Public } from '../identity/auth.decorators';
import { PlatformInquiryRepository } from '../../infrastructure/firebase/platform-inquiry.repository';
import { detectInquirySpam } from './platform-inquiry-policy';
import { submitPublicPlatformInquiryBodySchema } from './platform-inquiry.schemas';

@ApiTags('public-platform')
@Controller('public/platform/inquiries')
export class PublicPlatformInquiriesController {
  constructor(
    @Inject(PlatformInquiryRepository)
    private readonly platformInquiryRepository: PlatformInquiryRepository
  ) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Submit a SaaS platform demo request or onboarding contact inquiry (never auto-creates tenants)',
  })
  @ApiZodBody(
    'SubmitPublicPlatformInquiryBody',
    'Public SaaS website demo or contact request'
  )
  @ApiZodResponse(
    201,
    'SubmitPublicPlatformInquiryResponse',
    'Platform inquiry accepted'
  )
  @ApiStandardErrors([400, 429])
  async submitInquiry(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const body = parseOrThrow(submitPublicPlatformInquiryBodySchema, rawBody);
    const spamCheck = detectInquirySpam({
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
    return this.platformInquiryRepository.submitPublicInquiry({
      kind: body.kind,
      fullName: body.fullName,
      businessName: body.businessName,
      email: body.email,
      phone: body.phone ?? null,
      branchCount: body.branchCount ?? null,
      message: body.message,
      callerKey,
    });
  }
}
