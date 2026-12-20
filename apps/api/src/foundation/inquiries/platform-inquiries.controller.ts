import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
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
import {
  CurrentIdentity,
  RequirePlatformPermission,
  RequireRevocationCheck,
} from '../identity/auth.decorators';
import type {
  AuthenticatedRequest,
  VerifiedIdentity,
} from '../identity/identity.types';
import { PlatformInquiryRepository } from '../../infrastructure/firebase/platform-inquiry.repository';
import {
  listPlatformInquiriesQuerySchema,
  updatePlatformInquiryBodySchema,
} from './platform-inquiry.schemas';

@ApiTags('platform-inquiries')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('platform/inquiries')
export class PlatformInquiriesController {
  constructor(
    @Inject(PlatformInquiryRepository)
    private readonly platformInquiryRepository: PlatformInquiryRepository
  ) {}

  @Get()
  @RequirePlatformPermission('platform:inquiries:read')
  @ApiOperation({
    summary: 'List SaaS website onboarding and demo inquiries',
  })
  @ApiZodQuery(listPlatformInquiriesQuerySchema)
  @ApiZodResponse(
    200,
    'ListPlatformInquiriesResponse',
    'Platform onboarding inquiries'
  )
  @ApiStandardErrors([400, 401, 403])
  async listInquiries(@Query() rawQuery: unknown) {
    const query = parseOrThrow(listPlatformInquiriesQuerySchema, rawQuery);
    return this.platformInquiryRepository.listInquiries(query);
  }

  @Get(':inquiryId')
  @RequirePlatformPermission('platform:inquiries:read')
  @ApiIdParam('inquiryId', 'Platform inquiry identifier')
  @ApiOperation({
    summary: 'Get details of a single platform onboarding inquiry',
  })
  @ApiZodResponse(
    200,
    'GetPlatformInquiryResponse',
    'Platform onboarding inquiry detail'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async getInquiry(@Param('inquiryId') rawInquiryId: string) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const inquiry = await this.platformInquiryRepository.getInquiry(inquiryId);
    return { inquiry };
  }

  @Patch(':inquiryId')
  @RequirePlatformPermission('platform:inquiries:write')
  @RequireRevocationCheck()
  @ApiIdParam('inquiryId', 'Platform inquiry identifier')
  @ApiOperation({
    summary: 'Update status or operator notes on a platform onboarding inquiry',
  })
  @ApiZodBody(
    'UpdatePlatformInquiryBody',
    'Updated status and/or operator notes'
  )
  @ApiZodResponse(
    200,
    'GetPlatformInquiryResponse',
    'Updated platform onboarding inquiry'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async updateInquiry(
    @Param('inquiryId') rawInquiryId: string,
    @Body() rawBody: unknown,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() req: AuthenticatedRequest
  ) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const body = parseOrThrow(updatePlatformInquiryBodySchema, rawBody);
    const inquiry = await this.platformInquiryRepository.updateInquiry({
      inquiryId,
      status: body.status,
      operatorNotes: body.operatorNotes,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
    return { inquiry };
  }
}
