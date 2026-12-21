import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  InvoiceRecord,
  PaymentRecord,
} from '../../business/billing/billing.types';
import {
  idempotencyKeySchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  ApiIdempotencyHeader,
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
import { GymBillingRepository } from '../../infrastructure/firebase/gym-billing.repository';
import {
  enrollAndBillGymMembershipBodySchema,
  gymMembershipCheckoutPreviewBodySchema,
  gymMembershipCorrectionImpactBodySchema,
  renewAndBillGymMembershipBodySchema,
} from './gym.schemas';
import type {
  GymMembershipCheckoutPreview,
  GymMembershipHistoryEvent,
  GymMembershipRecord,
  MembershipActivationBasis,
  MembershipCorrectionImpactDecision,
} from './gym.types';

@ApiTags('gym-memberships')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/gym/memberships')
export class GymBillingController {
  constructor(
    @Inject(GymBillingRepository)
    private readonly gymBilling: GymBillingRepository
  ) {}

  @Post('checkout-preview')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Compute a backend-authoritative checkout preview (dates, exact taxes, discounts, payable total, and remaining balance) without persisting writes',
  })
  @ApiZodBody('GymMembershipCheckoutPreviewRequest')
  @ApiZodResponse(
    200,
    'GymMembershipCheckoutPreviewResponse',
    'Backend-authoritative membership checkout preview'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async previewCheckout(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Body() rawBody: unknown
  ): Promise<{
    preview: GymMembershipCheckoutPreview;
    subscriptionWarning: boolean;
  }> {
    const input = parseOrThrow(gymMembershipCheckoutPreviewBodySchema, rawBody);
    const preview = await this.gymBilling.previewCheckout({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      input,
    });
    return {
      preview,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('enroll-and-bill')
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Atomically enroll a customer in a gym plan, issue an immutable invoice with taxes/discounts, and record optional partial/full payment or authorized unpaid/complimentary activation',
  })
  @ApiZodBody('EnrollAndBillGymMembershipRequest')
  @ApiZodResponse(
    201,
    'GymMembershipBilledResponse',
    'Enrolled gym membership with immutable invoice and optional initial payment'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async enrollAndBill(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    invoice: InvoiceRecord;
    payment: PaymentRecord | null;
    activationBasis: MembershipActivationBasis;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const input = parseOrThrow(enrollAndBillGymMembershipBodySchema, rawBody);
    const result = await this.gymBilling.enrollAndBill({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      membership: result.membership,
      invoice: result.invoice,
      payment: result.payment,
      activationBasis: result.activationBasis,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':membershipId/renew-and-bill')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Atomically renew a gym membership preserving inclusive renewal boundaries, issue cycle-locked invoice, and record optional payment or authorized unpaid/complimentary activation',
  })
  @ApiZodBody('RenewAndBillGymMembershipRequest')
  @ApiZodResponse(
    200,
    'GymMembershipBilledResponse',
    'Renewed gym membership with cycle-locked invoice and optional initial payment'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async renewAndBill(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Param('membershipId') rawMembershipId: string,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    invoice: InvoiceRecord;
    payment: PaymentRecord | null;
    activationBasis: MembershipActivationBasis;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const input = parseOrThrow(
      renewAndBillGymMembershipBodySchema,
      rawBody ?? {}
    );
    const result = await this.gymBilling.renewAndBill({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      membership: result.membership,
      invoice: result.invoice,
      payment: result.payment,
      activationBasis: result.activationBasis,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post(':membershipId/correction-impact')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('gym:memberships:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('membershipId', 'Opaque membership identifier')
  @ApiIdempotencyHeader()
  @ApiOperation({
    summary:
      'Record an explicit, authorized membership impact decision (keep active or cancel) following a financial correction without automatic cancellation',
  })
  @ApiZodBody('GymMembershipCorrectionImpactRequest')
  @ApiZodResponse(
    200,
    'GymMembershipCorrectionImpactResponse',
    'Audited membership impact decision and updated membership record'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async recordCorrectionImpact(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Param('membershipId') rawMembershipId: string,
    @Body() rawBody: unknown
  ): Promise<{
    membership: GymMembershipRecord;
    decision: MembershipCorrectionImpactDecision;
    historyEvent: GymMembershipHistoryEvent;
    subscriptionWarning: boolean;
  }> {
    const idempotencyKey = parseOrThrow(
      idempotencyKeySchema,
      rawIdempotencyKey,
      'Idempotency-Key header is required'
    );
    const membershipId = parseOrThrow(
      resourceIdSchema,
      rawMembershipId,
      'Invalid membershipId'
    );
    const input = parseOrThrow(
      gymMembershipCorrectionImpactBodySchema,
      rawBody
    );
    const result = await this.gymBilling.recordCorrectionImpact({
      tenantId: ctx.tenant.tenantId,
      membershipId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      idempotencyKey,
      input,
    });
    return {
      membership: result.membership,
      decision: result.decision,
      historyEvent: result.historyEvent,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
