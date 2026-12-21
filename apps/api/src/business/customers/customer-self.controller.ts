import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiBinaryImageResponse,
  ApiIdParam,
  ApiStandardErrors,
  ApiZodResponse,
} from '../../common/openapi-schemas';
import type { CustomerSelfContext } from '../../foundation/tenants/tenant.types';
import {
  CurrentCustomerSelfContext,
  RequireCustomerSelfAccess,
} from '../../foundation/tenants/tenant-context.guard';
import { BranchRepository } from '../../infrastructure/firebase/branch.repository';
import { CustomerRepository } from '../../infrastructure/firebase/customer.repository';
import type { CustomerRecord } from './customers.types';

@ApiTags('customer-portal')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/customers/me')
export class CustomerSelfController {
  constructor(
    @Inject(CustomerRepository)
    private readonly customerRepository: CustomerRepository,
    @Inject(BranchRepository)
    private readonly branchRepository: BranchRepository
  ) {}

  @Get()
  @RequireCustomerSelfAccess()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Read own verified customer record (bound strictly to verifiedUid === customer.linkedUid)',
  })
  @ApiZodResponse(200, 'CustomerResponse', 'Verified own customer record')
  @ApiStandardErrors([401, 403, 404])
  async getOwnCustomer(
    @CurrentCustomerSelfContext() ctx: CustomerSelfContext
  ): Promise<{
    customer: CustomerRecord;
    tenantName: string;
    branch: {
      branchId: string;
      name: string;
      location: string;
      phone: string | null;
    } | null;
    subscriptionWarning: boolean;
  }> {
    const customer = await this.customerRepository.getCustomerById({
      tenantId: ctx.tenant.tenantId,
      customerId: ctx.customerId,
    });
    let branch: {
      branchId: string;
      name: string;
      location: string;
      phone: string | null;
    } | null;
    try {
      const b = await this.branchRepository.getBranch({
        tenantId: ctx.tenant.tenantId,
        branchId: customer.branchId,
        actorScope: { type: 'tenant' },
      });
      branch = {
        branchId: b.branchId,
        name: b.name,
        location: b.location,
        phone: b.phone,
      };
    } catch {
      branch = null;
    }
    return {
      customer,
      tenantName: ctx.tenant.name,
      branch,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('photo')
  @RequireCustomerSelfAccess()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Download own verified customer profile photo from private storage',
  })
  @ApiBinaryImageResponse(200, 'Private customer profile image binary')
  @ApiStandardErrors([401, 403, 404])
  async getOwnPhoto(
    @CurrentCustomerSelfContext() ctx: CustomerSelfContext,
    @Res() res: Response
  ): Promise<void> {
    const asset = await this.customerRepository.downloadCustomerPhotoForSelf({
      tenantId: ctx.tenant.tenantId,
      customerId: ctx.customerId,
    });
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(asset.buffer);
  }
}
