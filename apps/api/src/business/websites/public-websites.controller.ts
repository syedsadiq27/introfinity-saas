import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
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
  async resolveCustomDomain(
    @Query() rawQuery: unknown,
    @Res({ passthrough: true }) res: Response
  ) {
    const query = parseOrThrow(resolvePublicDomainQuerySchema, rawQuery);
    const result = await this.websiteRepository.resolveCustomDomain(query.host);
    res.setHeader(
      'Cache-Control',
      'public, max-age=30, s-maxage=60, stale-while-revalidate=300, must-revalidate'
    );
    return result;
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
  async getPublicSite(
    @Param('tenantSlug') tenantSlug: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ) {
    const { site, version } =
      await this.websiteRepository.getPublicSiteBySlug(tenantSlug);
    const etag = `"${version}"`;
    res.setHeader(
      'Cache-Control',
      'public, max-age=30, s-maxage=60, stale-while-revalidate=300, must-revalidate'
    );
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304);
      return;
    }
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
    @Req() req: Request,
    @Res() res: Response
  ): Promise<void> {
    const slot = parseOrThrow(websiteMediaSlotSchema, rawSlot);
    const result = await this.websiteRepository.readPublicMediaBySlug(
      tenantSlug,
      slot
    );
    const etag = `"${result.version}"`;
    const requestedVersion =
      typeof req.query?.v === 'string' ? req.query.v.trim() : '';
    const isImmutableVersioned =
      requestedVersion.length > 0 && requestedVersion === result.version;
    res.setHeader(
      'Cache-Control',
      isImmutableVersioned
        ? 'public, max-age=3600, s-maxage=86400, immutable'
        : 'public, max-age=60, s-maxage=300, must-revalidate'
    );
    res.setHeader('ETag', etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.status(200).send(result.buffer);
  }
}
