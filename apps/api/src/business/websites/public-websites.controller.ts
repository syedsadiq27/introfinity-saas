import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiBinaryImageResponse,
  ApiStandardErrors,
  ApiZodQuery,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import { parseOrThrow } from '../../common/validation';
import { Public } from '../../foundation/identity/auth.decorators';
import { WebsiteRepository } from '../../infrastructure/firebase/website.repository';
import {
  resolvePublicDomainQuerySchema,
  websiteMediaSlotSchema,
} from './website.schemas';

@ApiTags('public-sites')
@Controller('public/sites')
export class PublicWebsitesController {
  constructor(
    @Inject(WebsiteRepository)
    private readonly websiteRepository: WebsiteRepository
  ) {}

  @Get('resolve')
  @Public()
  @ApiOperation({
    summary:
      'Resolve a published tenant public website slug from a custom domain hostname',
  })
  @ApiZodQuery(resolvePublicDomainQuerySchema)
  @ApiZodResponse(
    200,
    'ResolvePublicDomainResponse',
    'Resolved tenant slug for custom domain'
  )
  @ApiStandardErrors([400, 404])
  async resolveCustomDomain(@Query() rawQuery: unknown) {
    const query = parseOrThrow(resolvePublicDomainQuerySchema, rawQuery);
    return this.websiteRepository.resolveCustomDomain(query.host);
  }

  @Get(':tenantSlug')
  @Public()
  @ApiParam({
    name: 'tenantSlug',
    required: true,
    description: 'Tenant public web slug',
    schema: { type: 'string', minLength: 2, maxLength: 64 },
  })
  @ApiOperation({
    summary:
      'Retrieve strictly published public website content for an active tenant',
  })
  @ApiZodResponse(
    200,
    'GetPublicWebsiteResponse',
    'Published tenant public website payload'
  )
  @ApiStandardErrors([404])
  async getPublicSite(@Param('tenantSlug') tenantSlug: string) {
    const site = await this.websiteRepository.getPublicSiteBySlug(tenantSlug);
    return { site };
  }

  @Get(':tenantSlug/media/:slot')
  @Public()
  @ApiParam({
    name: 'tenantSlug',
    required: true,
    description: 'Tenant public web slug',
    schema: { type: 'string', minLength: 2, maxLength: 64 },
  })
  @ApiParam({
    name: 'slot',
    required: true,
    description: 'Published website media slot',
    schema: {
      type: 'string',
      enum: ['logo', 'hero', 'gallery_1', 'gallery_2', 'gallery_3'],
    },
  })
  @ApiOperation({
    summary:
      'Serve an uploaded branding image for a published tenant public website',
  })
  @ApiBinaryImageResponse(200, 'Published website branding image')
  @ApiStandardErrors([400, 404])
  async getPublicMedia(
    @Param('tenantSlug') tenantSlug: string,
    @Param('slot') rawSlot: string,
    @Res() res: Response
  ): Promise<void> {
    const slot = parseOrThrow(websiteMediaSlotSchema, rawSlot);
    const result = await this.websiteRepository.readPublicMediaBySlug(
      tenantSlug,
      slot
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(result.buffer);
  }
}
