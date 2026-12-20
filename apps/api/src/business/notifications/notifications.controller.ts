import {
  BadRequestException,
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
import { NotificationRepository } from '../../infrastructure/firebase/notification.repository';
import { NOTIFICATION_TEMPLATE_CATALOG } from './notification-policy';
import {
  createDocumentShareBodySchema,
  listNotificationDeliveriesQuerySchema,
  manualWhatsAppShareBodySchema,
  previewNotificationBodySchema,
  sendAutomatedNotificationBodySchema,
  updateTenantNotificationSettingsBodySchema,
} from './notifications.schemas';
import type {
  DocumentShareTokenSummary,
  NotificationDeliveryRecord,
  NotificationPreviewResponse,
  NotificationTemplateDefinition,
  TenantNotificationSettingsRecord,
} from './notifications.types';

@ApiTags('business-notifications')
@ApiBearerAuth('FirebaseBearerAuth')
@Controller('tenants/:tenantId/notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationRepository)
    private readonly notificationRepository: NotificationRepository
  ) {}

  @Get('settings')
  @RequireTenantPermission('tenant:notifications:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Read tenant notification preferences (external WhatsApp provider status is disabled pending approval)',
  })
  @ApiZodResponse(
    200,
    'TenantNotificationSettingsResponse',
    'Tenant notification preferences'
  )
  @ApiStandardErrors([401, 403])
  async getSettings(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    settings: TenantNotificationSettingsRecord;
    subscriptionWarning: boolean;
  }> {
    const settings = await this.notificationRepository.getSettings(
      ctx.tenant.tenantId
    );
    return {
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Patch('settings')
  @RequireTenantPermission('tenant:settings:write')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Update tenant notification preferences (tenant-wide scope required)',
  })
  @ApiZodBody('UpdateTenantNotificationSettingsRequest')
  @ApiZodResponse(
    200,
    'TenantNotificationSettingsResponse',
    'Updated tenant notification preferences'
  )
  @ApiStandardErrors([400, 401, 403])
  async updateSettings(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    settings: TenantNotificationSettingsRecord;
    subscriptionWarning: boolean;
  }> {
    const patch = parseOrThrow(
      updateTenantNotificationSettingsBodySchema,
      rawBody
    );
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one notification setting field must be provided',
      });
    }
    const settings = await this.notificationRepository.updateSettings({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      patch,
    });
    return {
      settings,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('templates')
  @RequireTenantPermission('tenant:notifications:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List versioned code-defined message templates and approved variable keys',
  })
  @ApiZodResponse(
    200,
    'NotificationTemplatesResponse',
    'Versioned message template definitions'
  )
  @ApiStandardErrors([401, 403])
  async listTemplates(
    @CurrentTenantContext() ctx: TenantRequestContext
  ): Promise<{
    templates: readonly NotificationTemplateDefinition[];
    externalProviderStatus: 'disabled_pending_approval';
    subscriptionWarning: boolean;
  }> {
    return {
      templates: NOTIFICATION_TEMPLATE_CATALOG,
      externalProviderStatus: 'disabled_pending_approval',
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('document-shares')
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Create a short-lived revocable PDF share token for an invoice, payment receipt, or historical receipt (never permanent)',
  })
  @ApiZodBody('CreateDocumentShareRequest')
  @ApiZodResponse(
    201,
    'DocumentShareResponse',
    'Short-lived tokenized document share summary'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async createDocumentShare(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    share: DocumentShareTokenSummary;
    subscriptionWarning: boolean;
  }> {
    const body = parseOrThrow(createDocumentShareBodySchema, rawBody);
    const share = await this.notificationRepository.createDocumentShareToken({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      actorScope: ctx.membership.scope,
      requestId: request.requestId ?? 'unknown',
      documentKind: body.documentKind,
      documentId: body.documentId,
      expiresInMinutes: body.expiresInMinutes,
    });
    return {
      share,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('document-shares/:shareId/revoke')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('shareId', 'Opaque document share identifier')
  @ApiOperation({
    summary: 'Immediately revoke a previously created document share token',
  })
  @ApiZodResponse(
    200,
    'DocumentShareResponse',
    'Revoked document share token summary'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async revokeDocumentShare(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('shareId') rawShareId: string
  ): Promise<{
    share: DocumentShareTokenSummary;
    subscriptionWarning: boolean;
  }> {
    const shareId = parseOrThrow(
      resourceIdSchema,
      rawShareId,
      'Invalid shareId'
    );
    const share = await this.notificationRepository.revokeDocumentShareToken({
      tenantId: ctx.tenant.tenantId,
      shareId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      share,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Render an editable notification message preview with tenant branding and optional short-lived PDF share link',
  })
  @ApiZodBody('PreviewNotificationRequest')
  @ApiZodResponse(
    200,
    'NotificationPreviewResponse',
    'Rendered message preview and manual WhatsApp launch metadata'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async previewNotification(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    preview: NotificationPreviewResponse;
    subscriptionWarning: boolean;
  }> {
    const body = parseOrThrow(previewNotificationBodySchema, rawBody);
    const preview = await this.notificationRepository.previewNotification({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      actorScope: ctx.membership.scope,
      requestId: request.requestId ?? 'unknown',
      customerId: body.customerId,
      templateKey: body.templateKey,
      contextKind: body.contextKind,
      contextId: body.contextId,
      variables: body.variables,
      includeDocumentShare: body.includeDocumentShare,
      documentKind: body.documentKind,
      documentId: body.documentId,
      publicApiBaseUrl: body.publicApiBaseUrl,
    });
    return {
      preview,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('manual-whatsapp')
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Record a user-initiated manual WhatsApp share (logged as whatsapp_opened, explicitly distinct from confirmed delivery)',
  })
  @ApiZodBody('ManualWhatsAppShareRequest')
  @ApiZodResponse(
    201,
    'ManualWhatsAppShareResponse',
    'Recorded manual WhatsApp share and wa.me launch URL'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async recordManualWhatsApp(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    delivery: NotificationDeliveryRecord;
    whatsappUrl: string;
    subscriptionWarning: boolean;
  }> {
    const body = parseOrThrow(manualWhatsAppShareBodySchema, rawBody);
    const result = await this.notificationRepository.recordManualWhatsAppShare({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      customerId: body.customerId,
      templateKey: body.templateKey,
      contextKind: body.contextKind,
      contextId: body.contextId,
      messageBody: body.messageBody,
      documentShareId: body.documentShareId,
      dedupeKey: body.dedupeKey,
    });
    return {
      delivery: result.delivery,
      whatsappUrl: result.whatsappUrl,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('deliveries/:deliveryId/confirm-manual')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('deliveryId', 'Opaque notification delivery identifier')
  @ApiOperation({
    summary:
      'Optionally mark a whatsapp_opened manual share as manually confirmed by staff',
  })
  @ApiZodResponse(
    200,
    'NotificationDeliveryResponse',
    'Updated manual confirmation delivery record'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async confirmManualDelivery(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('deliveryId') rawDeliveryId: string
  ): Promise<{
    delivery: NotificationDeliveryRecord;
    subscriptionWarning: boolean;
  }> {
    const deliveryId = parseOrThrow(
      resourceIdSchema,
      rawDeliveryId,
      'Invalid deliveryId'
    );
    const delivery =
      await this.notificationRepository.confirmManualWhatsAppDelivery({
        tenantId: ctx.tenant.tenantId,
        deliveryId,
        actorUid: identity.uid,
        requestId: request.requestId ?? 'unknown',
      });
    return {
      delivery,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('send-automated')
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'Dispatch an automated notification via the provider-independent NotificationPort (local deterministic adapter only; external providers disabled)',
  })
  @ApiZodBody('SendAutomatedNotificationRequest')
  @ApiZodResponse(
    201,
    'NotificationDeliveryResponse',
    'Recorded automated notification delivery outcome'
  )
  @ApiStandardErrors([400, 401, 403, 404])
  async sendAutomated(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Body() rawBody: unknown
  ): Promise<{
    delivery: NotificationDeliveryRecord;
    deduplicated: boolean;
    subscriptionWarning: boolean;
  }> {
    const body = parseOrThrow(sendAutomatedNotificationBodySchema, rawBody);
    const result = await this.notificationRepository.sendAutomatedNotification({
      tenantId: ctx.tenant.tenantId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
      customerId: body.customerId,
      templateKey: body.templateKey,
      contextKind: body.contextKind,
      contextId: body.contextId,
      variables: body.variables,
      dedupeKey: body.dedupeKey,
    });
    return {
      delivery: result.delivery,
      deduplicated: result.deduplicated,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Post('deliveries/:deliveryId/retry')
  @HttpCode(HttpStatus.OK)
  @RequireTenantPermission('tenant:notifications:send')
  @RequireRevocationCheck()
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiIdParam('deliveryId', 'Opaque notification delivery identifier')
  @ApiOperation({
    summary:
      'Retry a failed or retrying automated notification delivery within configured retry bounds',
  })
  @ApiZodResponse(
    200,
    'NotificationDeliveryResponse',
    'Updated notification delivery outcome after retry'
  )
  @ApiStandardErrors([400, 401, 403, 404, 409])
  async retryDelivery(
    @CurrentIdentity() identity: VerifiedIdentity,
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Req() request: TenantAuthenticatedRequest,
    @Param('deliveryId') rawDeliveryId: string
  ): Promise<{
    delivery: NotificationDeliveryRecord;
    subscriptionWarning: boolean;
  }> {
    const deliveryId = parseOrThrow(
      resourceIdSchema,
      rawDeliveryId,
      'Invalid deliveryId'
    );
    const delivery = await this.notificationRepository.retryAutomatedDelivery({
      tenantId: ctx.tenant.tenantId,
      deliveryId,
      actorUid: identity.uid,
      requestId: request.requestId ?? 'unknown',
    });
    return {
      delivery,
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }

  @Get('deliveries')
  @RequireTenantPermission('tenant:notifications:read')
  @ApiIdParam('tenantId', 'Opaque tenant identifier')
  @ApiOperation({
    summary:
      'List branch-scoped communication history and delivery outcomes (cursor-paginated)',
  })
  @ApiZodQuery(listNotificationDeliveriesQuerySchema)
  @ApiZodResponse(
    200,
    'ListNotificationDeliveriesResponse',
    'Paginated notification delivery history'
  )
  @ApiStandardErrors([400, 401, 403])
  async listDeliveries(
    @CurrentTenantContext() ctx: TenantRequestContext,
    @Query() rawQuery: unknown
  ): Promise<{
    data: NotificationDeliveryRecord[];
    page: { nextCursor: string | null; limit: number };
    subscriptionWarning: boolean;
  }> {
    const query = parseOrThrow(listNotificationDeliveriesQuerySchema, rawQuery);
    const result = await this.notificationRepository.listDeliveries({
      tenantId: ctx.tenant.tenantId,
      actorScope: ctx.membership.scope,
      branchId: query.branchId,
      customerId: query.customerId,
      mode: query.mode,
      status: query.status,
      templateKey: query.templateKey,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor, limit: query.limit },
      subscriptionWarning: ctx.subscriptionWarning,
    };
  }
}
