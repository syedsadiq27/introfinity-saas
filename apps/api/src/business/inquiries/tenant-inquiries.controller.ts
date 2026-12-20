import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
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
  RequireRevocationCheck,
} from '../../foundation/identity/auth.decorators';
import type { VerifiedIdentity } from '../../foundation/identity/identity.types';
import type {
  TenantAuthenticatedRequest,
  TenantRequestContext,
} from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { TenantInquiryRepository } from '../../infrastructure/firebase/tenant-inquiry.repository';
import {
  addInquiryCommunicationBodySchema,
  convertInquiryBodySchema,
  createPortalInquiryBodySchema,
  listTenantInquiriesQuerySchema,
  updatePortalInquiryBodySchema,
} from './inquiry.schemas';

@ApiTags('business-inquiries')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/inquiries')
export class TenantInquiriesController {
  constructor(
    @Inject(TenantInquiryRepository)
    private readonly inquiryRepository: TenantInquiryRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:inquiries:read')
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary:
      'List website, walk-in, and telephone prospect inquiries within authorized branch scope',
  })
  @ApiZodQuery(listTenantInquiriesQuerySchema)
  @ApiZodResponse(
    200,
    'ListTenantInquiriesResponse',
    'Tenant prospect inquiries and summary counts'
  )
  @ApiStandardErrors([400, 401, 403])
  async listInquiries(
    @CurrentTenantContext() context: TenantRequestContext,
    @Query() rawQuery: unknown
  ) {
    const query = parseOrThrow(listTenantInquiriesQuerySchema, rawQuery);
    return this.inquiryRepository.listInquiries({
      tenantId: context.tenant.tenantId,
      actorScope: context.membership.scope,
      branchId: query.branchId,
      status: query.status,
      source: query.source,
      assignedStaffUid: query.assignedStaffUid,
      dueOnly: query.dueOnly === 'true',
      q: query.q,
      limit: query.limit ?? 50,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequireTenantPermission('tenant:inquiries:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary: 'Record a walk-in or telephone inquiry from the tenant portal',
  })
  @ApiZodBody('CreatePortalInquiryBody', 'Walk-in or telephone inquiry details')
  @ApiZodResponse(201, 'GetTenantInquiryResponse', 'Created inquiry record')
  @ApiStandardErrors([400, 401, 403])
  async createPortalInquiry(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() rawBody: unknown,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const body = parseOrThrow(createPortalInquiryBodySchema, rawBody);
    const inquiry = await this.inquiryRepository.createPortalInquiry({
      tenantId: context.tenant.tenantId,
      actorUid: identity.uid,
      actorEmail: identity.email,
      actorScope: context.membership.scope,
      requestId: req.requestId ?? 'unknown',
      input: {
        source: body.source,
        branchId: body.branchId ?? null,
        fullName: body.fullName,
        phone: body.phone,
        email: body.email && body.email.trim() ? body.email.trim() : null,
        interestedService: body.interestedService ?? null,
        message: body.message ?? null,
        followUpDate: body.followUpDate ?? null,
        assignedStaffUid: body.assignedStaffUid ?? null,
        notes: body.notes ?? null,
      },
    });
    return { inquiry };
  }

  @Get(':inquiryId')
  @RequireTenantPermission('tenant:inquiries:read')
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiIdParam('inquiryId', 'Inquiry identifier')
  @ApiOperation({
    summary: 'Get a single inquiry with full communication history',
  })
  @ApiZodResponse(200, 'GetTenantInquiryResponse', 'Tenant inquiry details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getInquiry(
    @CurrentTenantContext() context: TenantRequestContext,
    @Param('inquiryId') rawInquiryId: string
  ) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const inquiry = await this.inquiryRepository.getInquiry({
      tenantId: context.tenant.tenantId,
      inquiryId,
      actorScope: context.membership.scope,
    });
    return { inquiry };
  }

  @Patch(':inquiryId')
  @RequireTenantPermission('tenant:inquiries:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiIdParam('inquiryId', 'Inquiry identifier')
  @ApiOperation({
    summary:
      'Update inquiry status, branch, follow-up date, staff assignment, or notes',
  })
  @ApiZodBody('UpdatePortalInquiryBody', 'Inquiry update payload')
  @ApiZodResponse(200, 'GetTenantInquiryResponse', 'Updated inquiry record')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updateInquiry(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Param('inquiryId') rawInquiryId: string,
    @Body() rawBody: unknown,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const body = parseOrThrow(updatePortalInquiryBodySchema, rawBody);
    const inquiry = await this.inquiryRepository.updateInquiry({
      tenantId: context.tenant.tenantId,
      inquiryId,
      actorUid: identity.uid,
      actorEmail: identity.email,
      actorScope: context.membership.scope,
      requestId: req.requestId ?? 'unknown',
      input: body,
    });
    return { inquiry };
  }

  @Post(':inquiryId/communications')
  @HttpCode(HttpStatus.CREATED)
  @RequireTenantPermission('tenant:inquiries:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiIdParam('inquiryId', 'Inquiry identifier')
  @ApiOperation({
    summary:
      'Append a communication entry (call, WhatsApp, email, in-person, or note) to inquiry history',
  })
  @ApiZodBody('AddInquiryCommunicationBody', 'Communication history log entry')
  @ApiZodResponse(
    201,
    'GetTenantInquiryResponse',
    'Inquiry with appended communication entry'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async addCommunication(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Param('inquiryId') rawInquiryId: string,
    @Body() rawBody: unknown,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const body = parseOrThrow(addInquiryCommunicationBodySchema, rawBody);
    const inquiry = await this.inquiryRepository.addCommunication({
      tenantId: context.tenant.tenantId,
      inquiryId,
      actorUid: identity.uid,
      actorEmail: identity.email,
      actorScope: context.membership.scope,
      requestId: req.requestId ?? 'unknown',
      input: body,
    });
    return { inquiry };
  }

  @Post(':inquiryId/convert')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:inquiries:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiIdParam('inquiryId', 'Inquiry identifier')
  @ApiOperation({
    summary:
      'Convert an inquiry into an active customer without duplicate data entry while preserving inquiry history',
  })
  @ApiZodBody(
    'ConvertInquiryBody',
    'Target branch and optional overrides for customer conversion'
  )
  @ApiZodResponse(
    200,
    'ConvertInquiryResponse',
    'Converted inquiry and newly created customer reference'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async convertToCustomer(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Param('inquiryId') rawInquiryId: string,
    @Body() rawBody: unknown,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const inquiryId = parseOrThrow(resourceIdSchema, rawInquiryId);
    const body = parseOrThrow(convertInquiryBodySchema, rawBody);
    return this.inquiryRepository.convertToCustomer({
      tenantId: context.tenant.tenantId,
      inquiryId,
      actorUid: identity.uid,
      actorEmail: identity.email,
      requestId: req.requestId ?? 'unknown',
      input: {
        branchId: body.branchId,
        fullName: body.fullName,
        phone: body.phone,
        email:
          body.email !== undefined
            ? body.email && body.email.trim()
              ? body.email.trim()
              : null
            : undefined,
      },
    });
  }
}
