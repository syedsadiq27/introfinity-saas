import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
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
import type {
  TenantAuthenticatedRequest,
  TenantRequestContext,
} from '../../foundation/tenants/tenant.types';
import {
  CurrentTenantContext,
  RequireTenantPermission,
} from '../../foundation/tenants/tenant-context.guard';
import { CatalogRepository } from '../../infrastructure/firebase/catalog.repository';
import {
  createCatalogItemBodySchema,
  listCatalogItemsQuerySchema,
  updateCatalogItemBodySchema,
} from './catalog.schemas';
import type { CatalogItemRecord } from './catalog.types';

@ApiTags('catalog')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/catalog/items')
export class CatalogController {
  constructor(
    @Inject(CatalogRepository)
    private readonly catalog: CatalogRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:catalog:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiZodQuery(listCatalogItemsQuerySchema)
  @ApiOperation({
    summary:
      'List branch product, service, and fee catalog items within caller branch scope',
  })
  @ApiZodResponse(
    200,
    'ListCatalogItemsResponse',
    'Paginated branch catalog items'
  )
  @ApiStandardErrors([400, 401, 403])
  async listItems(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: Record<string, unknown>
  ): Promise<{
    data: CatalogItemRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listCatalogItemsQuerySchema, rawQuery);
    const result = await this.catalog.listItems({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      itemType: query.itemType,
      application: query.application,
      status: query.status,
      q: query.q,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: {
        limit: query.limit,
        nextCursor: result.nextCursor,
      },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post()
  @RequireTenantPermission('tenant:catalog:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary: 'Create a branch-level product, service, or fee catalog item',
  })
  @ApiZodBody('CreateCatalogItemRequest')
  @ApiZodResponse(201, 'CatalogItemResponse', 'Created catalog item')
  @ApiStandardErrors([400, 401, 403, 409])
  async createItem(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    item: CatalogItemRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createCatalogItemBodySchema, rawBody);
    const result = await this.catalog.createItem({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      item: result.item,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':itemId')
  @RequireTenantPermission('tenant:catalog:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('itemId', 'Opaque catalog item identifier')
  @ApiOperation({ summary: 'Read a single branch catalog item' })
  @ApiZodResponse(200, 'CatalogItemResponse', 'Catalog item details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getItem(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('itemId') rawItemId: string
  ): Promise<{
    item: CatalogItemRecord;
    subscriptionWarning: boolean;
  }> {
    const itemId = parseOrThrow(resourceIdSchema, rawItemId, 'Invalid itemId');
    const item = await this.catalog.getItem({
      tenantId: ctx.tenant.tenantId,
      itemId,
      actorScope: ctx.membership.scope,
    });
    return {
      item,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch(':itemId')
  @RequireTenantPermission('tenant:catalog:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('itemId', 'Opaque catalog item identifier')
  @ApiOperation({
    summary: 'Update a branch catalog item configuration or status',
  })
  @ApiZodBody('UpdateCatalogItemRequest')
  @ApiZodResponse(200, 'CatalogItemResponse', 'Updated catalog item')
  @ApiStandardErrors([400, 401, 403, 404])
  async updateItem(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('itemId') rawItemId: string,
    @Body() rawBody: unknown
  ): Promise<{
    item: CatalogItemRecord;
    subscriptionWarning: boolean;
  }> {
    const itemId = parseOrThrow(resourceIdSchema, rawItemId, 'Invalid itemId');
    const input = parseOrThrow(updateCatalogItemBodySchema, rawBody);
    const item = await this.catalog.updateItem({
      tenantId: ctx.tenant.tenantId,
      itemId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      input,
    });
    return {
      item,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
