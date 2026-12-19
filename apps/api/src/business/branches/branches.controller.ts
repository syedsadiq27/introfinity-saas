import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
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
import { BranchRepository } from '../../infrastructure/firebase/branch.repository';
import {
  createBranchBodySchema,
  listBranchesQuerySchema,
  updateBranchBodySchema,
} from './branches.schemas';
import type { BranchRecord } from './branches.types';

@ApiTags('business-branches')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/branches')
export class BranchesController {
  constructor(
    @Inject(BranchRepository)
    private readonly branchRepository: BranchRepository
  ) {}

  @Get()
  @RequireTenantPermission('tenant:branches:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary: 'List business branches within caller scope (cursor-paginated)',
  })
  @ApiZodQuery(listBranchesQuerySchema)
  @ApiZodResponse(200, 'ListBranchesResponse', 'Paginated business branches')
  @ApiStandardErrors([400, 401, 403])
  async listBranches(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: BranchRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listBranchesQuerySchema, rawQuery);
    const result = await this.branchRepository.listBranches({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post()
  @RequireTenantPermission('tenant:branches:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Create a business branch with transactional code uniqueness and idempotency',
  })
  @ApiZodBody('CreateBranchRequest')
  @ApiZodResponse(201, 'BranchResponse', 'Created business branch')
  @ApiStandardErrors([400, 401, 403, 409])
  async createBranch(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    branch: BranchRecord;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(createBranchBodySchema, rawBody);
    const result = await this.branchRepository.createBranch({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      branch: result.branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get(':branchId')
  @RequireTenantPermission('tenant:branches:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('branchId', 'Opaque branch identifier')
  @ApiOperation({
    summary:
      'Read business branch details (including archived branches for history)',
  })
  @ApiZodResponse(200, 'BranchResponse', 'Business branch details')
  @ApiStandardErrors([400, 401, 403, 404])
  async getBranch(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Param('branchId') rawBranchId: string
  ): Promise<{
    branch: BranchRecord;
    subscriptionWarning: boolean;
  }> {
    const branchId = parseOrThrow(
      resourceIdSchema,
      rawBranchId,
      'Invalid branchId'
    );
    const branch = await this.branchRepository.getBranch({
      tenantId: ctx.tenant.tenantId,
      branchId,
      actorScope: ctx.membership.scope,
    });
    return {
      branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch(':branchId')
  @RequireTenantPermission('tenant:branches:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('branchId', 'Opaque branch identifier')
  @ApiOperation({
    summary:
      'Update business branch details (code/currency/timezone require tenant-wide scope)',
  })
  @ApiZodBody('UpdateBranchRequest')
  @ApiZodResponse(200, 'BranchResponse', 'Updated business branch')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async updateBranch(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('branchId') rawBranchId: string,
    @Body() rawBody: unknown
  ): Promise<{
    branch: BranchRecord;
    subscriptionWarning: boolean;
  }> {
    const branchId = parseOrThrow(
      resourceIdSchema,
      rawBranchId,
      'Invalid branchId'
    );
    const patch = parseOrThrow(updateBranchBodySchema, rawBody);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one allowlisted branch field must be provided',
      });
    }
    const branch = await this.branchRepository.updateBranch({
      tenantId: ctx.tenant.tenantId,
      branchId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':branchId/archive')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:branches:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('branchId', 'Opaque branch identifier')
  @ApiOperation({
    summary: 'Soft-archive a business branch (tenant-wide authority required)',
  })
  @ApiZodResponse(200, 'BranchResponse', 'Archived business branch')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async archiveBranch(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('branchId') rawBranchId: string
  ): Promise<{
    branch: BranchRecord;
    subscriptionWarning: boolean;
  }> {
    const branchId = parseOrThrow(
      resourceIdSchema,
      rawBranchId,
      'Invalid branchId'
    );
    const branch = await this.branchRepository.transitionBranchStatus({
      tenantId: ctx.tenant.tenantId,
      branchId,
      targetStatus: 'archived',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':branchId/reactivate')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:branches:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('branchId', 'Opaque branch identifier')
  @ApiOperation({
    summary:
      'Reactivate an archived business branch (tenant-wide authority required)',
  })
  @ApiZodResponse(200, 'BranchResponse', 'Reactivated business branch')
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async reactivateBranch(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('branchId') rawBranchId: string
  ): Promise<{
    branch: BranchRecord;
    subscriptionWarning: boolean;
  }> {
    const branchId = parseOrThrow(
      resourceIdSchema,
      rawBranchId,
      'Invalid branchId'
    );
    const branch = await this.branchRepository.transitionBranchStatus({
      tenantId: ctx.tenant.tenantId,
      branchId,
      targetStatus: 'active',
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
