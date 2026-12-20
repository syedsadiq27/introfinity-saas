import { randomUUID } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  hashCallerKey,
  normalizeInquiryEmail,
  normalizeOptionalPhone,
} from '../../foundation/inquiries/platform-inquiry-policy';
import type {
  PlatformInquiryKind,
  PlatformInquiryRecord,
  PlatformInquiryStatus,
} from '../../foundation/inquiries/platform-inquiry.types';
import { FirebaseService } from './firebase.service';
import { toIsoString } from './firestore-helpers';

const PUBLIC_PLATFORM_INQUIRY_WINDOW_MS = 10 * 60_000;
const PUBLIC_PLATFORM_INQUIRY_MAX_ATTEMPTS = 10;

function mapPlatformInquiry(
  inquiryId: string,
  data: Record<string, unknown>
): PlatformInquiryRecord {
  const kind: PlatformInquiryKind =
    data.kind === 'contact' || data.kind === 'migration'
      ? data.kind
      : 'demo_request';
  const status: PlatformInquiryStatus =
    data.status === 'contacted' ||
    data.status === 'qualified' ||
    data.status === 'archived'
      ? data.status
      : 'new';

  return {
    inquiryId,
    kind,
    status,
    fullName: String(data.fullName ?? ''),
    businessName: String(data.businessName ?? ''),
    email: String(data.email ?? ''),
    phone: typeof data.phone === 'string' && data.phone ? data.phone : null,
    branchCount:
      typeof data.branchCount === 'number' && Number.isFinite(data.branchCount)
        ? Math.trunc(data.branchCount)
        : null,
    message: String(data.message ?? ''),
    operatorNotes:
      typeof data.operatorNotes === 'string' && data.operatorNotes.trim()
        ? data.operatorNotes
        : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' && data.updatedByUid
        ? data.updatedByUid
        : null,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class PlatformInquiryRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private async enforceRateLimit(callerKey: string): Promise<void> {
    const db = this.firebase.firestore;
    const key = `pub_plat_inq:${hashCallerKey(callerKey)}`;
    const ref = db.doc(`rateLimits/${key}`);
    const nowMs = Date.now();

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists
        ? (snap.data() as Record<string, unknown>)
        : null;
      const windowStartedAtMs =
        typeof data?.windowStartedAtMs === 'number'
          ? data.windowStartedAtMs
          : 0;
      const attempts =
        typeof data?.attempts === 'number' &&
        nowMs - windowStartedAtMs < PUBLIC_PLATFORM_INQUIRY_WINDOW_MS
          ? data.attempts
          : 0;

      if (attempts >= PUBLIC_PLATFORM_INQUIRY_MAX_ATTEMPTS) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Too many inquiry submissions. Please try again shortly.',
          },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }

      tx.set(ref, {
        key,
        windowStartedAtMs: attempts === 0 ? nowMs : windowStartedAtMs || nowMs,
        attempts: attempts + 1,
        expiresAt: Timestamp.fromMillis(
          nowMs + PUBLIC_PLATFORM_INQUIRY_WINDOW_MS
        ),
        updatedAt: Timestamp.fromMillis(nowMs),
      });
    });
  }

  async submitPublicInquiry(params: {
    kind: PlatformInquiryKind;
    fullName: string;
    businessName: string;
    email: string;
    phone: string | null;
    branchCount: number | null;
    message: string;
    callerKey: string;
  }): Promise<{
    inquiryId: string;
    status: PlatformInquiryStatus;
    receivedAt: string;
  }> {
    await this.enforceRateLimit(params.callerKey);

    const db = this.firebase.firestore;
    const inquiryId = randomUUID();
    const now = Timestamp.now();

    await db.doc(`platformInquiries/${inquiryId}`).set({
      inquiryId,
      kind: params.kind,
      status: 'new',
      fullName: params.fullName.trim(),
      businessName: params.businessName.trim(),
      email: normalizeInquiryEmail(params.email),
      phone: normalizeOptionalPhone(params.phone),
      branchCount: params.branchCount,
      message: params.message.trim(),
      operatorNotes: null,
      updatedByUid: null,
      createdAt: now,
      updatedAt: now,
    });

    return {
      inquiryId,
      status: 'new',
      receivedAt: now.toDate().toISOString(),
    };
  }

  async listInquiries(params: {
    status?: PlatformInquiryStatus;
    kind?: PlatformInquiryKind;
    search?: string;
    limit?: number;
  }): Promise<{
    items: PlatformInquiryRecord[];
    summary: {
      total: number;
      newCount: number;
      contactedCount: number;
      qualifiedCount: number;
    };
  }> {
    const db = this.firebase.firestore;
    const snap = await db
      .collection('platformInquiries')
      .orderBy('createdAt', 'desc')
      .limit(200)
      .get();

    const all = snap.docs.map((doc) =>
      mapPlatformInquiry(doc.id, doc.data() as Record<string, unknown>)
    );

    const summary = {
      total: all.length,
      newCount: all.filter((i) => i.status === 'new').length,
      contactedCount: all.filter((i) => i.status === 'contacted').length,
      qualifiedCount: all.filter((i) => i.status === 'qualified').length,
    };

    const searchLower = params.search?.trim().toLowerCase() ?? '';
    const filtered = all.filter((item) => {
      if (params.status && item.status !== params.status) {
        return false;
      }
      if (params.kind && item.kind !== params.kind) {
        return false;
      }
      if (searchLower) {
        const hay =
          `${item.fullName} ${item.businessName} ${item.email} ${item.phone ?? ''} ${item.message}`.toLowerCase();
        if (!hay.includes(searchLower)) {
          return false;
        }
      }
      return true;
    });

    const limit = params.limit ?? 50;
    return {
      items: filtered.slice(0, limit),
      summary,
    };
  }

  async getInquiry(inquiryId: string): Promise<PlatformInquiryRecord> {
    const snap = await this.firebase.firestore
      .doc(`platformInquiries/${inquiryId}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Platform inquiry not found',
      });
    }
    return mapPlatformInquiry(snap.id, snap.data() as Record<string, unknown>);
  }

  async updateInquiry(params: {
    inquiryId: string;
    status?: PlatformInquiryStatus;
    operatorNotes?: string | null;
    actorUid: string;
    requestId: string;
  }): Promise<PlatformInquiryRecord> {
    const db = this.firebase.firestore;
    const ref = db.doc(`platformInquiries/${params.inquiryId}`);
    const now = Timestamp.now();

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Platform inquiry not found',
        });
      }

      const current = mapPlatformInquiry(
        snap.id,
        snap.data() as Record<string, unknown>
      );
      const nextStatus = params.status ?? current.status;
      const nextNotes =
        params.operatorNotes !== undefined
          ? params.operatorNotes && params.operatorNotes.trim()
            ? params.operatorNotes.trim()
            : null
          : current.operatorNotes;

      tx.update(ref, {
        status: nextStatus,
        operatorNotes: nextNotes,
        updatedByUid: params.actorUid,
        updatedAt: now,
      });

      const auditId = randomUUID();
      tx.set(db.doc(`platformAuditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'platform.inquiry.updated',
        targetType: 'platform_inquiry',
        targetId: params.inquiryId,
        tenantId: null,
        requestId: params.requestId,
        metadata: {
          previousStatus: current.status,
          nextStatus,
          hasNotes: Boolean(nextNotes),
        },
        createdAt: now,
      });

      return {
        ...current,
        status: nextStatus,
        operatorNotes: nextNotes,
        updatedByUid: params.actorUid,
        updatedAt: now.toDate().toISOString(),
      };
    });
  }
}
