import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  ApiBinaryPdfResponse,
  ApiStandardErrors,
} from '../../common/openapi-schemas';
import { Public } from '../../foundation/identity/auth.decorators';
import { NotificationRepository } from '../../infrastructure/firebase/notification.repository';

@ApiTags('shared-documents')
@Controller('shared-documents')
export class SharedDocumentsController {
  constructor(
    @Inject(NotificationRepository)
    private readonly notificationRepository: NotificationRepository
  ) {}

  @Get(':token')
  @Public()
  @ApiParam({
    name: 'token',
    required: true,
    description: 'Short-lived opaque document share token',
    schema: { type: 'string', minLength: 16, maxLength: 256 },
  })
  @ApiOperation({
    summary:
      'Download a customer-safe PDF via a short-lived revocable share token (expires automatically; never a permanent URL)',
  })
  @ApiBinaryPdfResponse(200, 'Customer-safe invoice or receipt PDF binary')
  @ApiStandardErrors([404, 429])
  async downloadSharedDocument(
    @Param('token') rawToken: string,
    @Req() req: Request,
    @Res() res: Response
  ): Promise<void> {
    const trimmed = rawToken?.trim() ?? '';
    if (trimmed.length < 16 || trimmed.length > 256) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Shared document link is invalid or expired',
      });
    }
    const fingerprint = `${req.ip ?? 'unknown'}:${trimmed.slice(0, 8)}`;
    const result = await this.notificationRepository.resolveSharedDocumentPdf({
      rawToken: trimmed,
      callerFingerprint: fingerprint,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${result.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(200).send(result.buffer);
  }
}
