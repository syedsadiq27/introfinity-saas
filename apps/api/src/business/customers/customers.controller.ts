import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ApiBinaryImageBody,
  ApiBinaryImageResponse,
  ApiIdempotencyHeader,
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
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../../foundation/notifications/notification.port';
import type {
  TenantAuthenticatedRequest,
  TenantRequestContext,
} from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { CustomerRepository } from '../../infrastructure/firebase/customer.repository';
import {
  createCustomerBodySchema,
  createCustomerLinkInvitationBodySchema,
  customersSummaryQuerySchema,
  listCustomersQuerySchema,
  updateCustomerBodySchema,
} from './customers.schemas';
import type {
  CustomerLinkInvitationSummary,
  CustomerRecord,
} from './customers.types';

@ApiTags('business-customers')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/customers')
export class CustomersController {
  constructor(
    @Inject(CustomerRepository)
    private readonly customerRepository: CustomerRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: NotificationPort
  ) {}

  @Get()
  @RequireTenantPermission('tenant:customers:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List business customers within caller branch scope (cursor-paginated)',
  })
  @ApiZodQuery(listCustomersQuerySchema)
  @ApiZodResponse(200, 'ListCustomersResponse', 'Paginated business customers')
  @ApiStandardErrors([400, 401, 403])
  async listCustomers(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: CustomerRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listCustomersQuerySchema, rawQuery);
    const result = await this.customerRepository.listCustomers({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      status: query.status,
      phone: query.phone,
      q: query.q,
      includeBalances: query.includeBalances,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('summary')
  @RequireTenantPermission('tenant:customers:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Summarize business customer counts within caller branch scope independent of pagination',
  })
  @ApiZodQuery(customersSummaryQuerySchema)
  @ApiZodResponse(
    200,
    'CustomersSummaryResponse',
    'Branch-scoped customer counts'
  )
  @ApiStandardErrors([400, 401, 403])
  async getCustomersSummary(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    summary: {
      activeCount: number;
      archivedCount: number;
      linkedCount: number;
      totalCount: number;
    };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(customersSummaryQuerySchema, rawQuery);
    const summary = await this.customerRepository.getCustomersSummary({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
    });
    return {
      summary,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post()
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Create a business customer in an active branch within caller scope (idempotent)',
  })
  @ApiZodBody('CreateCustomerRequest')
  @ApiZodResponse(201, 'CustomerResponse', 'Created business customer')
  @ApiStandardErrors([400, 401, 403, 409])
  async createCustomer(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createCustomerBodySchema, rawBody);
    const result = await this.customerRepository.createCustomer({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      customer: result.customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':customerId')
  @RequireTenantPermission('tenant:customers:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Read business customer details within caller scope (including archived history)',
  })
  @ApiZodResponse(200, 'CustomerResponse', 'Business customer details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getCustomer(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('customerId') rawCustomerId: string
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const customer = await this.customerRepository.getCustomerForStaff({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorScope: ctx.membership.scope,
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch(':customerId')
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Update business customer identity/contact fields within caller branch scope',
  })
  @ApiZodBody('UpdateCustomerRequest')
  @ApiZodResponse(200, 'CustomerResponse', 'Updated business customer')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updateCustomer(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string,
    @Body() rawBody: unknown
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const patch = parseOrThrow(updateCustomerBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted customer field must be provided',
      });
    }
    const customer = await this.customerRepository.updateCustomer({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':customerId/archive')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary: 'Soft-delete (archive) a business customer within caller scope',
  })
  @ApiZodResponse(200, 'CustomerResponse', 'Archived business customer')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async archiveCustomer(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const customer = await this.customerRepository.transitionCustomerStatus({
      tenantId: ctx.tenant.tenantId,
      customerId,
      targetStatus: 'archived',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':customerId/restore')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary: 'Restore an archived business customer within caller scope',
  })
  @ApiZodResponse(200, 'CustomerResponse', 'Restored business customer')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async restoreCustomer(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const customer = await this.customerRepository.transitionCustomerStatus({
      tenantId: ctx.tenant.tenantId,
      customerId,
      targetStatus: 'active',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Put(':customerId/photo')
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Upload customer profile photo to private tenant-scoped storage (magic-byte validated)',
  })
  @ApiBinaryImageBody(
    'Raw image binary (image/jpeg, image/png, or image/webp; max 5 MiB)'
  )
  @ApiZodResponse(
    200,
    'CustomerResponse',
    'Updated business customer with private photo asset path'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async uploadPhoto(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string,
    @Headers('content-type') rawContentType: string | undefined
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const customer = await this.customerRepository.uploadCustomerPhoto({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      rawContentType,
      rawBody: request.body,
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':customerId/photo')
  @RequireTenantPermission('tenant:customers:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Download customer profile photo from private storage within caller scope',
  })
  @ApiBinaryImageResponse(200, 'Private customer profile image binary')
  @ApiStandardErrors([400, 401, 403, 404])
  async downloadPhoto(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('customerId') rawCustomerId: string,
    @Res() res: Response
  ): Promise<void> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const asset = await this.customerRepository.downloadCustomerPhotoForStaff({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorScope: ctx.membership.scope,
    });
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(asset.buffer);
  }

  @Post(':customerId/link-invitation')
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Issue a single-use verified customer portal link invitation (no implicit staff membership)',
  })
  @ApiZodBody('CreateCustomerLinkInvitationRequest')
  @ApiZodResponse(
    201,
    'CustomerLinkInvitationResponse',
    'Issued customer link invitation summary'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async createLinkInvitation(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    invitation: CustomerLinkInvitationSummary;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createCustomerLinkInvitationBodySchema, rawBody);
    const result = await this.customerRepository.createCustomerLinkInvitation({
      tenantId: ctx.tenant.tenantId,
      customerId,
      recipientEmail: input.recipientEmail,
      expiresInHours: input.expiresInHours,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
    });
    if (!result.replayed && result.notification) {
      await this.notifications.sendInvitation(result.notification);
    }
    return {
      invitation: result.invitation,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Delete(':customerId/link')
  @RequireTenantPermission('tenant:customers:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('customerId', 'Opaque customer identifier')
  @ApiOperation({
    summary:
      'Unlink a customer portal identity without affecting staff memberships',
  })
  @ApiZodResponse(200, 'CustomerResponse', 'Unlinked business customer')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async unlinkIdentity(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('customerId') rawCustomerId: string
  ): Promise<{
    customer: CustomerRecord;
    subscriptionWarning: boolean;
  }> {
    const customerId = parseOrThrow(
      resourceIdSchema,
      rawCustomerId,
      'Invalid customerId'
    );
    const customer = await this.customerRepository.unlinkCustomerIdentity({
      tenantId: ctx.tenant.tenantId,
      customerId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      customer,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
