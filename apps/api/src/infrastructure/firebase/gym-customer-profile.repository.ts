import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  evaluateCustomerMutationAuthority,
  normalizeE164Phone,
} from '../../business/customers/customer-policy';
import type { CustomerStatus } from '../../business/customers/customers.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { buildDefaultGymCustomerProfile } from '../../products/gym/gym-policy';
import type { GymCustomerProfileRecord } from '../../products/gym/gym.types';
import { FirebaseService } from './firebase.service';
import {
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function mapGymCustomerProfile(
  tenantId: string,
  customerId: string,
  branchId: string,
  data: Record<string, unknown>
): GymCustomerProfileRecord {
  return {
    customerId,
    tenantId,
    branchId,
    memberCode:
      typeof data.memberCode === 'string' && data.memberCode.trim()
        ? data.memberCode
        : null,
    emergencyContactName:
      typeof data.emergencyContactName === 'string' &&
      data.emergencyContactName.trim()
        ? data.emergencyContactName
        : null,
    emergencyContactPhone:
      typeof data.emergencyContactPhone === 'string' &&
      data.emergencyContactPhone.trim()
        ? data.emergencyContactPhone
        : null,
    healthNotes:
      typeof data.healthNotes === 'string' && data.healthNotes.trim()
        ? data.healthNotes
        : null,
    fitnessGoal:
      typeof data.fitnessGoal === 'string' && data.fitnessGoal.trim()
        ? data.fitnessGoal
        : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' && data.updatedByUid.trim()
        ? data.updatedByUid
        : null,
    updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : null,
  };
}

@Injectable()
export class GymCustomerProfileRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async getProfile(params: {
    tenantId: string;
    customerId: string;
    actorScope: TenantScope;
    canReadHealthNotes: boolean;
  }): Promise<GymCustomerProfileRecord> {
    const db = this.firebase.firestore;
    const [customerSnap, profileSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/customers/${params.customerId}`).get(),
      db
        .doc(
          `tenants/${params.tenantId}/gymCustomerProfiles/${params.customerId}`
        )
        .get(),
    ]);

    if (!customerSnap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Customer is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const branchId = String(customerSnap.get('branchId') ?? '');
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer is outside caller scope',
      });
    }

    if (!profileSnap.exists) {
      return buildDefaultGymCustomerProfile(
        params.tenantId,
        params.customerId,
        branchId
      );
    }

    const profile = mapGymCustomerProfile(
      params.tenantId,
      params.customerId,
      branchId,
      profileSnap.data() as Record<string, unknown>
    );
    return params.canReadHealthNotes
      ? profile
      : { ...profile, healthNotes: null };
  }

  async updateProfile(params: {
    tenantId: string;
    customerId: string;
    actorUid: string;
    requestId: string;
    patch: {
      memberCode?: string | null;
      emergencyContactName?: string | null;
      emergencyContactPhone?: string | null;
      healthNotes?: string | null;
      fitnessGoal?: string | null;
    };
  }): Promise<GymCustomerProfileRecord> {
    let normalizedEmergencyPhone: string | null | undefined;
    if (params.patch.emergencyContactPhone !== undefined) {
      if (params.patch.emergencyContactPhone === null) {
        normalizedEmergencyPhone = null;
      } else {
        const parsed = normalizeE164Phone(params.patch.emergencyContactPhone);
        if (!parsed.valid) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: parsed.message,
          });
        }
        normalizedEmergencyPhone = parsed.e164;
      }
    }

    const db = this.firebase.firestore;
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );
    const profileRef = db.doc(
      `tenants/${params.tenantId}/gymCustomerProfiles/${params.customerId}`
    );
    const changedFields = Object.entries(params.patch)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key)
      .sort();

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:customers:write'
      );

      const isOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      const canWriteHealthNotes =
        isOwner || actor.role.permissions.includes('gym:health_notes:write');
      const canReadHealthNotes =
        isOwner || actor.role.permissions.includes('gym:health_notes:read');

      if (params.patch.healthNotes !== undefined && !canWriteHealthNotes) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Explicit gym:health_notes:write permission is required to modify health notes',
        });
      }

      const [customerSnap, profileSnap] = await Promise.all([
        tx.get(customerRef),
        tx.get(profileRef),
      ]);

      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const branchId = String(customerSnap.get('branchId') ?? '');
      const customerStatus: CustomerStatus =
        customerSnap.get('status') === 'archived' ? 'archived' : 'active';
      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId,
        customerStatus,
      });
      if (!authority.allowed) {
        if (authority.code === 'CONFLICT') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: authority.message,
          });
        }
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: authority.message,
        });
      }

      const base = profileSnap.exists
        ? mapGymCustomerProfile(
            params.tenantId,
            params.customerId,
            branchId,
            profileSnap.data() as Record<string, unknown>
          )
        : buildDefaultGymCustomerProfile(
            params.tenantId,
            params.customerId,
            branchId
          );

      const now = Timestamp.now();
      const nextDoc = {
        customerId: params.customerId,
        tenantId: params.tenantId,
        branchId,
        memberCode:
          params.patch.memberCode !== undefined
            ? params.patch.memberCode
            : base.memberCode,
        emergencyContactName:
          params.patch.emergencyContactName !== undefined
            ? params.patch.emergencyContactName
            : base.emergencyContactName,
        emergencyContactPhone:
          normalizedEmergencyPhone !== undefined
            ? normalizedEmergencyPhone
            : base.emergencyContactPhone,
        healthNotes:
          params.patch.healthNotes !== undefined
            ? params.patch.healthNotes
            : base.healthNotes,
        fitnessGoal:
          params.patch.fitnessGoal !== undefined
            ? params.patch.fitnessGoal
            : base.fitnessGoal,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      const auditId = randomUUID();
      tx.set(profileRef, nextDoc);
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_customer_profile.updated',
        targetType: 'gymCustomerProfile',
        targetId: params.customerId,
        requestId: params.requestId,
        metadata: {
          branchId,
          changedFields: changedFields.join(','),
        },
        createdAt: now,
      });

      const mapped = mapGymCustomerProfile(
        params.tenantId,
        params.customerId,
        branchId,
        nextDoc
      );
      return canReadHealthNotes ? mapped : { ...mapped, healthNotes: null };
    });
  }
}
