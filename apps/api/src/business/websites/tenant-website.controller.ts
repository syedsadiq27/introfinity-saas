import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiBinaryImageBody,
  ApiBinaryImageResponse,
  ApiIdParam,
  ApiStandardErrors,
  ApiZodBody,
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
import { WebsiteRepository } from '../../infrastructure/firebase/website.repository';
import {
  updateTenantWebsiteBodySchema,
  websiteMediaSlotSchema,
} from './website.schemas';

@ApiTags('business-website')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/website')
export class TenantWebsiteController {
  constructor(
    @Inject(WebsiteRepository)
    private readonly websiteRepository: WebsiteRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:website:read')
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary:
      'Get tenant public website configuration and branch visibility options',
  })
  @ApiZodResponse(
    200,
    'GetTenantWebsiteResponse',
    'Tenant website configuration'
  )
  @ApiStandardErrors([401, 403, 404])
  async getWebsiteConfig(
    @CurrentTenantContext() context: TenantRequestContext,
    @Res({ passthrough: true }) res: Response
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.websiteRepository.getTenantWebsiteConfig(
      context.tenant.tenantId
    );
  }

  @Put()
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary:
      'Update tenant website branding, contact visibility, branch overrides, and product sections',
  })
  @ApiZodBody('UpdateTenantWebsiteBody', 'Website configuration update payload')
  @ApiZodResponse(
    200,
    'GetTenantWebsiteResponse',
    'Updated tenant website configuration'
  )
  @ApiStandardErrors([400, 401, 403, 409])
  async updateWebsiteConfig(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Body() rawBody: unknown,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const body = parseOrThrow(updateTenantWebsiteBodySchema, rawBody);
    await this.websiteRepository.updateTenantWebsiteConfig({
      tenantId: context.tenant.tenantId,
      enabledProducts: context.subscription?.enabledProducts ?? [],
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
      input: body,
    });
    return this.websiteRepository.getTenantWebsiteConfig(
      context.tenant.tenantId
    );
  }

  @Get('preview')
  @RequireTenantPermission('tenant:website:read')
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary:
      'Preview the exact projected public website payload before publishing',
  })
  @ApiZodResponse(
    200,
    'GetPublicWebsiteResponse',
    'Projected public website preview'
  )
  @ApiStandardErrors([401, 403, 404])
  async previewWebsite(
    @CurrentTenantContext() context: TenantRequestContext,
    @Res({ passthrough: true }) res: Response
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    const site = await this.websiteRepository.getTenantPreview(
      context.tenant.tenantId
    );
    return { site };
  }

  @Post('publish')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary: 'Publish the tenant public website',
  })
  @ApiZodResponse(
    200,
    'GetTenantWebsiteResponse',
    'Published tenant website configuration'
  )
  @ApiStandardErrors([400, 401, 403])
  async publishWebsite(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() req: TenantAuthenticatedRequest
  ) {
    await this.websiteRepository.setPublishedState({
      tenantId: context.tenant.tenantId,
      publish: true,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
    return this.websiteRepository.getTenantWebsiteConfig(
      context.tenant.tenantId
    );
  }

  @Post('unpublish')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary: 'Unpublish the tenant public website immediately',
  })
  @ApiZodResponse(
    200,
    'GetTenantWebsiteResponse',
    'Unpublished tenant website configuration'
  )
  @ApiStandardErrors([401, 403])
  async unpublishWebsite(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() req: TenantAuthenticatedRequest
  ) {
    await this.websiteRepository.setPublishedState({
      tenantId: context.tenant.tenantId,
      publish: false,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
    return this.websiteRepository.getTenantWebsiteConfig(
      context.tenant.tenantId
    );
  }

  @Post('custom-domain/verify')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiOperation({
    summary: 'Verify DNS TXT ownership for the configured tenant custom domain',
  })
  @ApiZodResponse(
    200,
    'VerifyCustomDomainResponse',
    'Custom domain ownership verification result'
  )
  @ApiStandardErrors([400, 401, 403])
  async verifyCustomDomain(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Req() req: TenantAuthenticatedRequest
  ) {
    return this.websiteRepository.verifyCustomDomainOwnership({
      tenantId: context.tenant.tenantId,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Put('media/:slot')
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiParam({
    name: 'slot',
    required: true,
    description:
      'Website media slot (logo, hero, gallery_1, gallery_2, gallery_3)',
    schema: {
      type: 'string',
      enum: ['logo', 'hero', 'gallery_1', 'gallery_2', 'gallery_3'],
    },
  })
  @ApiOperation({
    summary: 'Upload a validated branding image for a website media slot',
  })
  @ApiBinaryImageBody('JPEG, PNG, or WebP website image (max 5 MiB)')
  @ApiZodResponse(200, 'UploadWebsiteMediaResponse', 'Website image uploaded')
  @ApiStandardErrors([400, 401, 403])
  async uploadMedia(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Param('slot') rawSlot: string,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const slot = parseOrThrow(websiteMediaSlotSchema, rawSlot);
    return this.websiteRepository.uploadMedia({
      tenantId: context.tenant.tenantId,
      slot,
      rawContentType: req.headers['content-type'],
      buffer: req.body,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
  }

  @Get('media/:slot')
  @RequireTenantPermission('tenant:website:read')
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiParam({
    name: 'slot',
    required: true,
    description: 'Website media slot',
    schema: {
      type: 'string',
      enum: ['logo', 'hero', 'gallery_1', 'gallery_2', 'gallery_3'],
    },
  })
  @ApiOperation({
    summary: 'Preview an uploaded tenant website image while authenticated',
  })
  @ApiBinaryImageResponse(200, 'Website image binary')
  @ApiStandardErrors([400, 401, 403, 404])
  async getMedia(
    @CurrentTenantContext() context: TenantRequestContext,
    @Param('slot') rawSlot: string,
    @Res() res: Response
  ): Promise<void> {
    const slot = parseOrThrow(websiteMediaSlotSchema, rawSlot);
    const result = await this.websiteRepository.readTenantMedia(
      context.tenant.tenantId,
      slot
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(result.buffer);
  }

  @Delete('media/:slot')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:website:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Tenant identifier')
  @ApiParam({
    name: 'slot',
    required: true,
    description: 'Website media slot',
    schema: {
      type: 'string',
      enum: ['logo', 'hero', 'gallery_1', 'gallery_2', 'gallery_3'],
    },
  })
  @ApiOperation({
    summary: 'Delete an uploaded website branding image',
  })
  @ApiZodResponse(
    200,
    'GetTenantWebsiteResponse',
    'Updated website configuration after image deletion'
  )
  @ApiStandardErrors([400, 401, 403])
  async deleteMedia(
    @CurrentTenantContext() context: TenantRequestContext,
    @CurrentIdentity() identity: VerifiedIdentity,
    @Param('slot') rawSlot: string,
    @Req() req: TenantAuthenticatedRequest
  ) {
    const slot = parseOrThrow(websiteMediaSlotSchema, rawSlot);
    await this.websiteRepository.deleteMedia({
      tenantId: context.tenant.tenantId,
      slot,
      actorUid: identity.uid,
      requestId: req.requestId ?? 'unknown',
    });
    return this.websiteRepository.getTenantWebsiteConfig(
      context.tenant.tenantId
    );
  }
}
