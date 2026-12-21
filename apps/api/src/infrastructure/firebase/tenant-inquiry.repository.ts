import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { todayInTimeZone } from '../../business/branches/branch-policy';
import {
  buildCustomerSearchIndexFields,
  normalizeE164Phone,
} from '../../business/customers/customer-policy';
import {
  canStaffAccessInquiryBranch,
  canUpdateInquiryStatus,
  hashTenantInquiryCallerKey,
  isFollowUpDue,
} from '../../business/inquiries/inquiry-policy';
import type {
  InquiryCommunicationChannel,
  InquiryCommunicationEntry,
  TenantInquiryRecord,
  TenantInquirySource,
  TenantInquiryStatus,
} from '../../business/inquiries/inquiry.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { FirebaseService } from './firebase.service';
import {
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

const PUBLIC_TENANT_INQUIRY_WINDOW_MS = 10 * 60_000;
const PUBLIC_TENANT_INQUIRY_MAX_ATTEMPTS = 10;

function nullableTrim(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapCommunicationEntry(raw: unknown): InquiryCommunicationEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const d = raw as Record<string, unknown>;
  const channel: InquiryCommunicationChannel =
    d.channel === 'phone' ||
    d.channel === 'whatsapp' ||
    d.channel === 'email' ||
    d.channel === 'in_person'
      ? d.channel
      : 'note';
  const summary = nullableTrim(d.summary);
  if (!summary) {
    return null;
  }
  return {
    entryId: String(d.entryId ?? randomUUID()),
    channel,
    summary,
    actorUid: String(d.actorUid ?? 'system'),
    actorLabel: nullableTrim(d.actorLabel),
    createdAt: toIsoString(d.createdAt),
  };
}

function mapTenantInquiry(
  tenantId: string,
  inquiryId: string,
  data: Record<string, unknown>,
  branchNames: Map<string, string>
): TenantInquiryRecord {
  const source: TenantInquirySource =
    data.source === 'walk_in' ||
    data.source === 'phone' ||
    data.source === 'whatsapp' ||
    data.source === 'instagram' ||
    data.source === 'referral'
      ? data.source
      : 'website';
  const status: TenantInquiryStatus =
    data.status === 'contacted' ||
    data.status === 'follow_up' ||
    data.status === 'converted' ||
    data.status === 'closed'
      ? data.status
      : 'new';
  const branchId = nullableTrim(data.branchId);
  const communications = Array.isArray(data.communications)
    ? data.communications
        .map(mapCommunicationEntry)
        .filter((e): e is InquiryCommunicationEntry => e !== null)
    : [];

  return {
    inquiryId,
    tenantId,
    branchId,
    branchName: branchId
      ? (branchNames.get(branchId) ?? nullableTrim(data.branchName))
      : null,
    source,
    status,
    fullName: String(data.fullName ?? ''),
    phone: String(data.phone ?? ''),
    email: nullableTrim(data.email),
    interestedService: nullableTrim(data.interestedService),
    message: nullableTrim(data.message),
    followUpDate: nullableTrim(data.followUpDate),
    assignedStaffUid: nullableTrim(data.assignedStaffUid),
    assignedStaffLabel: nullableTrim(data.assignedStaffLabel),
    notes: nullableTrim(data.notes),
    communications,
    convertedCustomerId: nullableTrim(data.convertedCustomerId),
    convertedAt: data.convertedAt ? toIsoString(data.convertedAt) : null,
    convertedByUid: nullableTrim(data.convertedByUid),
    createdByUid: nullableTrim(data.createdByUid),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class TenantInquiryRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private async loadBranchNames(
    tenantId: string
  ): Promise<Map<string, string>> {
    const snap = await this.firebase.firestore
      .collection(`tenants/${tenantId}/branches`)
      .get();
    const map = new Map<string, string>();
    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      map.set(doc.id, String(data.name ?? ''));
    }
    return map;
  }

  private async resolveStaffLabel(
    tenantId: string,
    staffUid: string | null
  ): Promise<string | null> {
    if (!staffUid) {
      return null;
    }
    const db = this.firebase.firestore;
    const [memberSnap, userSnap] = await Promise.all([
      db.doc(`tenants/${tenantId}/memberships/${staffUid}`).get(),
      db.doc(`users/${staffUid}`).get(),
    ]);
    if (!memberSnap.exists || memberSnap.get('status') !== 'active') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Assigned staff member is not active in this tenant',
      });
    }
    if (!userSnap.exists) {
      return staffUid;
    }
    const u = userSnap.data() as Record<string, unknown>;
    return nullableTrim(u.displayName) || nullableTrim(u.email) || staffUid;
  }

  private async enforcePublicRateLimit(
    tenantId: string,
    callerKey: string
  ): Promise<void> {
    const db = this.firebase.firestore;
    const key = `pub_ten_inq:${tenantId}:${hashTenantInquiryCallerKey(callerKey)}`;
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
        nowMs - windowStartedAtMs < PUBLIC_TENANT_INQUIRY_WINDOW_MS
          ? data.attempts
          : 0;

      if (attempts >= PUBLIC_TENANT_INQUIRY_MAX_ATTEMPTS) {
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
          nowMs + PUBLIC_TENANT_INQUIRY_WINDOW_MS
        ),
        updatedAt: Timestamp.fromMillis(nowMs),
      });
    });
  }

  async submitPublicWebsiteInquiry(params: {
    tenantSlug: string;
    branchId: string | null;
    fullName: string;
    phone: string;
    email: string | null;
    interestedService: string | null;
    message: string | null;
    callerKey: string;
  }): Promise<{
    inquiryId: string;
    status: TenantInquiryStatus;
    receivedAt: string;
  }> {
    const db = this.firebase.firestore;
    const normalizedSlug = params.tenantSlug.trim().toLowerCase();
    const tenantQuery = await db
      .collection('tenants')
      .where('slug', '==', normalizedSlug)
      .limit(1)
      .get();

    if (tenantQuery.empty) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website not found',
      });
    }

    const tenantDoc = tenantQuery.docs[0]!;
    const tenantId = tenantDoc.id;
    const tenantStatus = String(tenantDoc.get('status') ?? 'archived');
    const webSnap = await db
      .doc(`tenants/${tenantId}/websiteConfig/published`)
      .get();
    const webData = webSnap.exists
      ? (webSnap.data() as Record<string, unknown>)
      : null;

    const visibility =
      webData?.visibility && typeof webData.visibility === 'object'
        ? (webData.visibility as Record<string, unknown>)
        : {};

    if (
      tenantStatus !== 'active' ||
      webData?.published !== true ||
      visibility.showInquiryForm === false
    ) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website inquiry form is unavailable',
      });
    }

    await this.enforcePublicRateLimit(tenantId, params.callerKey);

    let validatedBranchId: string | null = null;
    let validatedBranchName: string | null = null;
    if (params.branchId) {
      const branchSnap = await db
        .doc(`tenants/${tenantId}/branches/${params.branchId}`)
        .get();
      const overrides =
        webData.branchOverrides && typeof webData.branchOverrides === 'object'
          ? (webData.branchOverrides as Record<string, Record<string, unknown>>)
          : {};
      const override = overrides[params.branchId];
      if (
        !branchSnap.exists ||
        branchSnap.get('status') !== 'active' ||
        (override && override.visible === false)
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Selected branch is not available for public inquiries',
        });
      }
      validatedBranchId = branchSnap.id;
      validatedBranchName = String(branchSnap.get('name') ?? '');
    }

    const inquiryId = randomUUID();
    const now = Timestamp.now();
    const normalizedPhone = params.phone.trim().replace(/\s+/g, ' ');
    const normalizedEmail = params.email
      ? params.email.trim().toLowerCase()
      : null;

    await db.doc(`tenants/${tenantId}/inquiries/${inquiryId}`).set({
      inquiryId,
      tenantId,
      branchId: validatedBranchId,
      branchName: validatedBranchName,
      source: 'website',
      status: 'new',
      fullName: params.fullName.trim(),
      phone: normalizedPhone,
      email: normalizedEmail,
      interestedService: nullableTrim(params.interestedService),
      message: nullableTrim(params.message),
      followUpDate: null,
      assignedStaffUid: null,
      assignedStaffLabel: null,
      notes: null,
      communications: [
        {
          entryId: randomUUID(),
          channel: 'note',
          summary: 'Website inquiry submitted by prospect.',
          actorUid: 'public_website',
          actorLabel: 'Public Website',
          createdAt: now,
        },
      ],
      convertedCustomerId: null,
      convertedAt: null,
      convertedByUid: null,
      createdByUid: null,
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
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    status?: TenantInquiryStatus;
    source?: TenantInquirySource;
    assignedStaffUid?: string;
    dueOnly?: boolean;
    q?: string;
    limit: number;
  }): Promise<{
    items: TenantInquiryRecord[];
    summary: {
      total: number;
      newCount: number;
      followUpDueCount: number;
      convertedCount: number;
    };
  }> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branch is outside caller scope',
      });
    }

    const db = this.firebase.firestore;
    const [snap, branchNames] = await Promise.all([
      db
        .collection(`tenants/${params.tenantId}/inquiries`)
        .orderBy('createdAt', 'desc')
        .limit(300)
        .get(),
      this.loadBranchNames(params.tenantId),
    ]);

    const todayIso = new Date().toISOString().slice(0, 10);

    const authorized = snap.docs
      .map((doc) =>
        mapTenantInquiry(
          params.tenantId,
          doc.id,
          doc.data() as Record<string, unknown>,
          branchNames
        )
      )
      .filter((item) =>
        canStaffAccessInquiryBranch(params.actorScope, item.branchId)
      );

    const scopedForSummary = params.branchId
      ? authorized.filter((i) => i.branchId === params.branchId)
      : authorized;

    const summary = {
      total: scopedForSummary.length,
      newCount: scopedForSummary.filter((i) => i.status === 'new').length,
      followUpDueCount: scopedForSummary.filter((i) =>
        isFollowUpDue(i.status, i.followUpDate, todayIso)
      ).length,
      convertedCount: scopedForSummary.filter((i) => i.status === 'converted')
        .length,
    };

    const searchLower = params.q?.trim().toLowerCase() ?? '';
    const filtered = scopedForSummary.filter((item) => {
      if (params.status && item.status !== params.status) {
        return false;
      }
      if (params.source && item.source !== params.source) {
        return false;
      }
      if (
        params.assignedStaffUid &&
        item.assignedStaffUid !== params.assignedStaffUid
      ) {
        return false;
      }
      if (
        params.dueOnly &&
        !isFollowUpDue(item.status, item.followUpDate, todayIso)
      ) {
        return false;
      }
      if (searchLower) {
        const hay =
          `${item.fullName} ${item.phone} ${item.email ?? ''} ${item.interestedService ?? ''} ${item.message ?? ''} ${item.notes ?? ''}`.toLowerCase();
        if (!hay.includes(searchLower)) {
          return false;
        }
      }
      return true;
    });

    return {
      items: filtered.slice(0, params.limit),
      summary,
    };
  }

  async getInquiry(params: {
    tenantId: string;
    inquiryId: string;
    actorScope: TenantScope;
  }): Promise<TenantInquiryRecord> {
    const db = this.firebase.firestore;
    const [snap, branchNames] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/inquiries/${params.inquiryId}`).get(),
      this.loadBranchNames(params.tenantId),
    ]);
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Inquiry not found',
      });
    }
    const record = mapTenantInquiry(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>,
      branchNames
    );
    if (!canStaffAccessInquiryBranch(params.actorScope, record.branchId)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Inquiry is outside caller branch scope',
      });
    }
    return record;
  }

  async createPortalInquiry(params: {
    tenantId: string;
    actorUid: string;
    actorEmail: string | null;
    actorScope: TenantScope;
    requestId: string;
    input: {
      source: 'walk_in' | 'phone' | 'whatsapp' | 'instagram' | 'referral';
      branchId: string | null;
      fullName: string;
      phone: string;
      email: string | null;
      interestedService: string | null;
      message: string | null;
      followUpDate: string | null;
      assignedStaffUid: string | null;
      notes: string | null;
    };
  }): Promise<TenantInquiryRecord> {
    const db = this.firebase.firestore;
    if (
      params.input.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.input.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Target branch is outside caller scope',
      });
    }

    let branchName: string | null = null;
    if (params.input.branchId) {
      const branchSnap = await db
        .doc(`tenants/${params.tenantId}/branches/${params.input.branchId}`)
        .get();
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target branch does not exist or is archived',
        });
      }
      branchName = String(branchSnap.get('name') ?? '');
    }

    const assignedStaffLabel = await this.resolveStaffLabel(
      params.tenantId,
      params.input.assignedStaffUid
    );

    const inquiryId = randomUUID();
    const now = Timestamp.now();
    const initialChannel: InquiryCommunicationChannel =
      params.input.source === 'phone' ? 'phone' : 'in_person';
    const initialSummary =
      params.input.source === 'phone'
        ? 'Telephone inquiry recorded by staff.'
        : 'Walk-in inquiry recorded by staff.';

    const docData = {
      inquiryId,
      tenantId: params.tenantId,
      branchId: params.input.branchId,
      branchName,
      source: params.input.source,
      status: params.input.followUpDate
        ? ('follow_up' as const)
        : ('new' as const),
      fullName: params.input.fullName.trim(),
      phone: params.input.phone.trim().replace(/\s+/g, ' '),
      email: params.input.email
        ? params.input.email.trim().toLowerCase()
        : null,
      interestedService: nullableTrim(params.input.interestedService),
      message: nullableTrim(params.input.message),
      followUpDate: nullableTrim(params.input.followUpDate),
      assignedStaffUid: params.input.assignedStaffUid,
      assignedStaffLabel,
      notes: nullableTrim(params.input.notes),
      communications: [
        {
          entryId: randomUUID(),
          channel: initialChannel,
          summary: initialSummary,
          actorUid: params.actorUid,
          actorLabel: params.actorEmail,
          createdAt: now,
        },
      ],
      convertedCustomerId: null,
      convertedAt: null,
      convertedByUid: null,
      createdByUid: params.actorUid,
      createdAt: now,
      updatedAt: now,
    };

    await db.runTransaction(async (tx) => {
      await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:inquiries:write'
      );
      tx.set(
        db.doc(`tenants/${params.tenantId}/inquiries/${inquiryId}`),
        docData
      );
      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.inquiry.created',
        targetType: 'inquiry',
        targetId: inquiryId,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          source: params.input.source,
          branchId: params.input.branchId,
        },
        createdAt: now,
      });
    });

    const branchNames = new Map<string, string>();
    if (params.input.branchId && branchName) {
      branchNames.set(params.input.branchId, branchName);
    }
    return mapTenantInquiry(params.tenantId, inquiryId, docData, branchNames);
  }

  async updateInquiry(params: {
    tenantId: string;
    inquiryId: string;
    actorUid: string;
    actorEmail: string | null;
    actorScope: TenantScope;
    requestId: string;
    input: {
      status?: 'new' | 'contacted' | 'follow_up' | 'closed';
      branchId?: string | null;
      interestedService?: string | null;
      followUpDate?: string | null;
      assignedStaffUid?: string | null;
      notes?: string | null;
    };
  }): Promise<TenantInquiryRecord> {
    const db = this.firebase.firestore;
    const branchNames = await this.loadBranchNames(params.tenantId);

    if (params.input.branchId) {
      if (
        !scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [params.input.branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target branch is outside caller scope',
        });
      }
      if (!branchNames.has(params.input.branchId)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target branch does not exist',
        });
      }
    }

    const nextStaffLabel =
      params.input.assignedStaffUid !== undefined
        ? await this.resolveStaffLabel(
            params.tenantId,
            params.input.assignedStaffUid
          )
        : undefined;

    const ref = db.doc(
      `tenants/${params.tenantId}/inquiries/${params.inquiryId}`
    );
    const now = Timestamp.now();

    const updatedData = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:inquiries:write'
      );
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Inquiry not found',
        });
      }
      const raw = snap.data() as Record<string, unknown>;
      const current = mapTenantInquiry(
        params.tenantId,
        snap.id,
        raw,
        branchNames
      );
      if (
        !canStaffAccessInquiryBranch(actor.membership.scope, current.branchId)
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Inquiry is outside caller branch scope',
        });
      }

      const nextStatus: TenantInquiryStatus =
        params.input.status ?? current.status;
      if (!canUpdateInquiryStatus(current.status, nextStatus)) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Converted inquiry status cannot be reverted; log additional communication entries instead',
        });
      }

      const nextBranchId =
        params.input.branchId !== undefined
          ? params.input.branchId
          : current.branchId;
      const nextFollowUp =
        params.input.followUpDate !== undefined
          ? nullableTrim(params.input.followUpDate)
          : current.followUpDate;
      const nextAssignedUid =
        params.input.assignedStaffUid !== undefined
          ? params.input.assignedStaffUid
          : current.assignedStaffUid;
      const nextAssignedLabel =
        nextStaffLabel !== undefined
          ? nextStaffLabel
          : current.assignedStaffLabel;
      const nextNotes =
        params.input.notes !== undefined
          ? nullableTrim(params.input.notes)
          : current.notes;
      const nextService =
        params.input.interestedService !== undefined
          ? nullableTrim(params.input.interestedService)
          : current.interestedService;

      const existingComms = Array.isArray(raw.communications)
        ? [...raw.communications]
        : [];
      const changeParts: string[] = [];
      if (nextStatus !== current.status) {
        changeParts.push(
          `Status changed from ${current.status} to ${nextStatus}`
        );
      }
      if (nextFollowUp !== current.followUpDate) {
        changeParts.push(
          nextFollowUp
            ? `Follow-up scheduled for ${nextFollowUp}`
            : 'Follow-up date cleared'
        );
      }
      if (nextAssignedUid !== current.assignedStaffUid) {
        changeParts.push(
          nextAssignedLabel
            ? `Assigned to ${nextAssignedLabel}`
            : 'Unassigned staff member'
        );
      }
      if (changeParts.length > 0) {
        existingComms.push({
          entryId: randomUUID(),
          channel: 'note',
          summary: `${changeParts.join('; ')}.`,
          actorUid: params.actorUid,
          actorLabel: params.actorEmail,
          createdAt: now,
        });
      }

      const nextDoc: Record<string, unknown> = {
        ...raw,
        status: nextStatus,
        branchId: nextBranchId,
        branchName: nextBranchId
          ? (branchNames.get(nextBranchId) ?? null)
          : null,
        interestedService: nextService,
        followUpDate: nextFollowUp,
        assignedStaffUid: nextAssignedUid,
        assignedStaffLabel: nextAssignedLabel,
        notes: nextNotes,
        communications: existingComms,
        updatedAt: now,
      };

      tx.set(ref, nextDoc);

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.inquiry.updated',
        targetType: 'inquiry',
        targetId: params.inquiryId,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          previousStatus: current.status,
          nextStatus,
          branchId: nextBranchId,
        },
        createdAt: now,
      });

      return nextDoc;
    });

    return mapTenantInquiry(
      params.tenantId,
      params.inquiryId,
      updatedData,
      branchNames
    );
  }

  async addCommunication(params: {
    tenantId: string;
    inquiryId: string;
    actorUid: string;
    actorEmail: string | null;
    actorScope: TenantScope;
    requestId: string;
    input: {
      channel: InquiryCommunicationChannel;
      summary: string;
      nextFollowUpDate?: string | null;
      nextStatus?: 'contacted' | 'follow_up' | 'closed';
    };
  }): Promise<TenantInquiryRecord> {
    const db = this.firebase.firestore;
    const branchNames = await this.loadBranchNames(params.tenantId);
    const ref = db.doc(
      `tenants/${params.tenantId}/inquiries/${params.inquiryId}`
    );
    const now = Timestamp.now();

    const updatedData = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:inquiries:write'
      );
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Inquiry not found',
        });
      }
      const raw = snap.data() as Record<string, unknown>;
      const current = mapTenantInquiry(
        params.tenantId,
        snap.id,
        raw,
        branchNames
      );
      if (
        !canStaffAccessInquiryBranch(actor.membership.scope, current.branchId)
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Inquiry is outside caller branch scope',
        });
      }

      let nextStatus = current.status;
      if (params.input.nextStatus && current.status !== 'converted') {
        nextStatus = params.input.nextStatus;
      } else if (current.status === 'new' && params.input.channel !== 'note') {
        nextStatus = 'contacted';
      }

      const nextFollowUp =
        params.input.nextFollowUpDate !== undefined
          ? nullableTrim(params.input.nextFollowUpDate)
          : current.followUpDate;

      const existingComms = Array.isArray(raw.communications)
        ? [...raw.communications]
        : [];
      existingComms.push({
        entryId: randomUUID(),
        channel: params.input.channel,
        summary: params.input.summary.trim(),
        actorUid: params.actorUid,
        actorLabel: params.actorEmail,
        createdAt: now,
      });

      const nextDoc: Record<string, unknown> = {
        ...raw,
        status: nextStatus,
        followUpDate: nextFollowUp,
        communications: existingComms,
        updatedAt: now,
      };

      tx.set(ref, nextDoc);

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.inquiry.communication_logged',
        targetType: 'inquiry',
        targetId: params.inquiryId,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          channel: params.input.channel,
          nextStatus,
        },
        createdAt: now,
      });

      return nextDoc;
    });

    return mapTenantInquiry(
      params.tenantId,
      params.inquiryId,
      updatedData,
      branchNames
    );
  }

  async convertToCustomer(params: {
    tenantId: string;
    inquiryId: string;
    actorUid: string;
    actorEmail: string | null;
    requestId: string;
    input: {
      branchId: string;
      fullName?: string;
      phone?: string;
      email?: string | null;
    };
  }): Promise<{
    inquiry: TenantInquiryRecord;
    customerId: string;
    branchId: string;
  }> {
    const db = this.firebase.firestore;
    const branchNames = await this.loadBranchNames(params.tenantId);
    const inquiryRef = db.doc(
      `tenants/${params.tenantId}/inquiries/${params.inquiryId}`
    );
    const branchRef = db.doc(
      `tenants/${params.tenantId}/branches/${params.input.branchId}`
    );
    const now = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:inquiries:write'
      );
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [params.input.branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target branch is outside caller scope',
        });
      }

      const [inquirySnap, branchSnap] = await Promise.all([
        tx.get(inquiryRef),
        tx.get(branchRef),
      ]);

      if (!inquirySnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Inquiry not found',
        });
      }
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target branch does not exist or is archived',
        });
      }

      const raw = inquirySnap.data() as Record<string, unknown>;
      const current = mapTenantInquiry(
        params.tenantId,
        inquirySnap.id,
        raw,
        branchNames
      );
      if (
        !canStaffAccessInquiryBranch(actor.membership.scope, current.branchId)
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Inquiry is outside caller branch scope',
        });
      }
      if (current.status === 'converted' || current.convertedCustomerId) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'This inquiry has already been converted into a customer',
        });
      }

      const resolvedFullName = (
        params.input.fullName ?? current.fullName
      ).trim();
      const rawPhone = (params.input.phone ?? current.phone).trim();
      const phoneResult = normalizeE164Phone(rawPhone);
      if (!phoneResult.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'A valid E.164 phone number (e.g. +971501234567) is required to convert this inquiry into a customer',
        });
      }

      const resolvedEmail =
        params.input.email !== undefined
          ? params.input.email
            ? params.input.email.trim().toLowerCase()
            : null
          : current.email;

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const dateJoined = todayInTimeZone(branchTimeZone, now.toDate());

      const customerId = randomUUID();
      const customerRef = db.doc(
        `tenants/${params.tenantId}/customers/${customerId}`
      );
      const customerDoc = {
        customerId,
        tenantId: params.tenantId,
        branchId: params.input.branchId,
        fullName: resolvedFullName,
        phone: phoneResult.e164,
        email: resolvedEmail,
        ...buildCustomerSearchIndexFields({
          fullName: resolvedFullName,
          phone: phoneResult.e164,
          email: resolvedEmail,
        }),
        photoAssetPath: null,
        photoCrop: null,
        dateJoined,
        status: 'active' as const,
        communicationPreferences: {
          whatsappOptIn: true,
          whatsappOptOutAt: null,
          emailOptIn: true,
          updatedAt: now,
        },
        archivedAt: null,
        archivedByUid: null,
        linkedUid: null,
        linkedAt: null,
        sourceInquiryId: params.inquiryId,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      const existingComms = Array.isArray(raw.communications)
        ? [...raw.communications]
        : [];
      existingComms.push({
        entryId: randomUUID(),
        channel: 'note',
        summary: `Converted inquiry to customer ${customerId} in branch ${String(branchSnap.get('name') ?? params.input.branchId)}.`,
        actorUid: params.actorUid,
        actorLabel: params.actorEmail,
        createdAt: now,
      });

      const nextInquiryDoc: Record<string, unknown> = {
        ...raw,
        status: 'converted',
        branchId: params.input.branchId,
        branchName: String(branchSnap.get('name') ?? ''),
        fullName: resolvedFullName,
        phone: phoneResult.e164,
        email: resolvedEmail,
        convertedCustomerId: customerId,
        convertedAt: now,
        convertedByUid: params.actorUid,
        communications: existingComms,
        updatedAt: now,
      };

      tx.set(customerRef, customerDoc);
      tx.set(inquiryRef, nextInquiryDoc);

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.inquiry.converted',
        targetType: 'inquiry',
        targetId: params.inquiryId,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          customerId,
          branchId: params.input.branchId,
        },
        createdAt: now,
      });

      return {
        inquiryDoc: nextInquiryDoc,
        customerId,
        branchId: params.input.branchId,
      };
    });

    return {
      inquiry: mapTenantInquiry(
        params.tenantId,
        params.inquiryId,
        result.inquiryDoc,
        branchNames
      ),
      customerId: result.customerId,
      branchId: result.branchId,
    };
  }
}
