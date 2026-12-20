import { isValidIsoCurrency } from '../../business/branches/branch-policy';
import {
  normalizeImportPhone,
  normalizeLookupKey,
  parseExplicitDate,
  parseMajorAmountToMinor,
  resolveBranchReference,
  resolveCustomerReference,
  validateCustomerImportRow,
  type BranchLookupItem,
  type CustomerLookupItem,
} from '../../business/imports/import-policy';
import type {
  ImportFieldError,
  ImportOptions,
  NormalizedCustomerRow,
} from '../../business/imports/import.types';

export const GYM_IMPORT_TYPES = [
  'gym_plans',
  'gym_memberships',
  'gym_customer_membership_register',
] as const;

export type GymImportType = (typeof GYM_IMPORT_TYPES)[number];

export type GymPlanLookupItem = {
  planId: string;
  branchId: string | null;
  name: string;
  category: string | null;
  durationMonths: number;
  priceMinor: number;
  currency: string;
  features: string[];
  status: 'active' | 'archived';
};

export type NormalizedGymPlanRow = {
  branchId: string | null;
  branchName: string | null;
  name: string;
  category: string | null;
  description: string | null;
  durationMonths: number;
  priceMinor: number;
  currency: string;
  features: string[];
};

export type NormalizedGymMembershipRow = {
  branchId: string;
  branchName: string;
  branchTimeZone: string;
  customerId: string;
  customerPhone: string | null;
  customerEmail: string | null;
  planId: string;
  planName: string;
  startDate: string;
  startDateMissingInImport: boolean;
  endDate: string;
  notes: string | null;
};

export type NormalizedGymCombinedRegisterRow = {
  customer: NormalizedCustomerRow;
  memberCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  branchTimeZone: string;
  planId: string;
  planName: string;
  startDate: string;
  startDateMissingInImport: boolean;
  endDate: string;
  membershipNotes: string | null;
};

export const GYM_IMPORT_FIELD_SPECS: Record<
  GymImportType,
  {
    allowedFields: readonly string[];
    requiredFields: readonly string[];
  }
> = {
  gym_plans: {
    allowedFields: [
      'branchName',
      'name',
      'category',
      'description',
      'durationMonths',
      'price',
      'currency',
      'features',
    ],
    requiredFields: ['name', 'durationMonths', 'price'],
  },
  gym_memberships: {
    allowedFields: [
      'branchName',
      'customerPhone',
      'customerEmail',
      'planName',
      'startDate',
      'endDate',
      'notes',
    ],
    requiredFields: ['planName', 'endDate'],
  },
  gym_customer_membership_register: {
    allowedFields: [
      'branchName',
      'fullName',
      'phone',
      'email',
      'dateJoined',
      'notes',
      'status',
      'memberCode',
      'emergencyContactName',
      'emergencyContactPhone',
      'planName',
      'startDate',
      'endDate',
      'membershipNotes',
    ],
    requiredFields: ['fullName', 'phone', 'planName', 'endDate'],
  },
};

export function resolveGymPlanReference(params: {
  rawPlanName: string;
  branchId: string;
  branchCurrency: string;
  plans: ReadonlyArray<GymPlanLookupItem>;
}): { plan: GymPlanLookupItem | null; error: ImportFieldError | null } {
  const candidate = params.rawPlanName.trim();
  if (!candidate) {
    return {
      plan: null,
      error: {
        field: 'planName',
        code: 'REQUIRED_FIELD_MISSING',
        message: 'Membership plan name is required.',
      },
    };
  }

  const key = normalizeLookupKey(candidate);
  const allMatches = params.plans.filter(
    (plan) => normalizeLookupKey(plan.name) === key
  );

  if (allMatches.length === 0) {
    return {
      plan: null,
      error: {
        field: 'planName',
        code: 'PLAN_NOT_FOUND',
        message: `Membership plan "${candidate}" was not found. Import or create plans before importing memberships.`,
      },
    };
  }

  const activeEligible = allMatches.filter(
    (plan) =>
      plan.status === 'active' &&
      (plan.branchId === null || plan.branchId === params.branchId)
  );

  if (activeEligible.length === 0) {
    const hasBranchMatchArchived = allMatches.some(
      (plan) =>
        plan.status === 'archived' &&
        (plan.branchId === null || plan.branchId === params.branchId)
    );
    if (hasBranchMatchArchived) {
      return {
        plan: null,
        error: {
          field: 'planName',
          code: 'PLAN_ARCHIVED',
          message: `Membership plan "${candidate}" is archived and cannot be assigned.`,
        },
      };
    }
    return {
      plan: null,
      error: {
        field: 'planName',
        code: 'PLAN_BRANCH_MISMATCH',
        message: `Membership plan "${candidate}" belongs to a different branch than the customer.`,
      },
    };
  }

  const branchSpecific = activeEligible.filter(
    (plan) => plan.branchId === params.branchId
  );
  const chosenList =
    branchSpecific.length > 0 ? branchSpecific : activeEligible;

  if (chosenList.length > 1) {
    return {
      plan: null,
      error: {
        field: 'planName',
        code: 'AMBIGUOUS_PLAN',
        message: `Multiple active plans matched "${candidate}" for this branch.`,
      },
    };
  }

  const plan = chosenList[0]!;
  if (plan.currency !== params.branchCurrency) {
    return {
      plan: null,
      error: {
        field: 'planName',
        code: 'PLAN_CURRENCY_MISMATCH',
        message: `Plan "${plan.name}" currency (${plan.currency}) does not match branch currency (${params.branchCurrency}).`,
      },
    };
  }

  return { plan, error: null };
}

export function validateGymPlanImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
  tenantDefaultCurrency: string;
}): { normalized: NormalizedGymPlanRow | null; errors: ImportFieldError[] } {
  const errors: ImportFieldError[] = [];

  const rawBranchName = (
    params.fields.branchName ||
    params.options.defaultBranchName ||
    ''
  ).trim();
  let resolvedBranch: BranchLookupItem | null = null;

  if (rawBranchName) {
    const branchRes = resolveBranchReference({
      rawBranchName,
      branches: params.branches,
      authorizedBranchIds: params.authorizedBranchIds,
    });
    if (branchRes.error) {
      errors.push(branchRes.error);
    } else {
      resolvedBranch = branchRes.branch;
    }
  } else if (params.authorizedBranchIds !== null) {
    errors.push({
      field: 'branchName',
      code: 'BRANCH_OUT_OF_SCOPE',
      message:
        'Branch-scoped staff must specify an authorized branchName for each plan.',
    });
  }

  const name = (params.fields.name ?? '').trim();
  if (!name || name.length < 2 || name.length > 120) {
    errors.push({
      field: 'name',
      code: !name ? 'REQUIRED_FIELD_MISSING' : 'INVALID_VALUE',
      message: !name
        ? 'Plan name is required.'
        : 'Plan name must be between 2 and 120 characters.',
    });
  }

  const rawDuration = (params.fields.durationMonths ?? '').trim();
  let durationMonths: number | null = null;
  if (!rawDuration) {
    errors.push({
      field: 'durationMonths',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Plan duration in months is required.',
    });
  } else if (!/^\d+$/.test(rawDuration)) {
    errors.push({
      field: 'durationMonths',
      code: 'INVALID_DURATION',
      message: `Duration "${rawDuration}" must be a whole number of months (1–60).`,
    });
  } else {
    const parsed = Number(rawDuration);
    if (parsed < 1 || parsed > 60) {
      errors.push({
        field: 'durationMonths',
        code: 'INVALID_DURATION',
        message: 'Plan duration must be between 1 and 60 months.',
      });
    } else {
      durationMonths = parsed;
    }
  }

  const suppliedCurrency = (params.fields.currency ?? '').trim().toUpperCase();
  const currency =
    suppliedCurrency ||
    resolvedBranch?.currency ||
    params.tenantDefaultCurrency;
  if (!currency || !isValidIsoCurrency(currency)) {
    errors.push({
      field: 'currency',
      code: 'INVALID_CURRENCY',
      message: `Currency "${suppliedCurrency}" is not a valid ISO-4217 currency code.`,
    });
  } else if (
    resolvedBranch &&
    suppliedCurrency &&
    suppliedCurrency !== resolvedBranch.currency
  ) {
    errors.push({
      field: 'currency',
      code: 'CURRENCY_MISMATCH',
      message: `Plan currency "${suppliedCurrency}" must match branch currency "${resolvedBranch.currency}".`,
    });
  }

  const rawPrice = (params.fields.price ?? '').trim();
  let priceMinor: number | null = null;
  if (!rawPrice) {
    errors.push({
      field: 'price',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Plan price is required.',
    });
  } else if (currency && isValidIsoCurrency(currency)) {
    const parsed = parseMajorAmountToMinor(rawPrice, currency);
    if (parsed.error || parsed.value === null) {
      errors.push({
        field: 'price',
        code: 'INVALID_AMOUNT',
        message: parsed.error ?? 'Plan price must be a non-negative number.',
      });
    } else {
      priceMinor = parsed.value;
    }
  }

  const rawFeatures = (params.fields.features ?? '').trim();
  const features = rawFeatures
    ? rawFeatures
        .split(/[;|]/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    : [];

  if (errors.length > 0 || durationMonths === null || priceMinor === null) {
    return { normalized: null, errors };
  }

  return {
    normalized: {
      branchId: resolvedBranch ? resolvedBranch.branchId : null,
      branchName: resolvedBranch ? resolvedBranch.name : null,
      name,
      category: (params.fields.category ?? '').trim() || null,
      description: (params.fields.description ?? '').trim() || null,
      durationMonths,
      priceMinor,
      currency,
      features,
    },
    errors: [],
  };
}

export function validateGymMembershipImportRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  customers: ReadonlyArray<CustomerLookupItem>;
  plans: ReadonlyArray<GymPlanLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): {
  normalized: NormalizedGymMembershipRow | null;
  errors: ImportFieldError[];
  warnings: string[];
} {
  const errors: ImportFieldError[] = [];
  const warnings: string[] = [];

  const branchRes = resolveBranchReference({
    rawBranchName: params.fields.branchName ?? '',
    defaultBranchName: params.options.defaultBranchName,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });
  if (branchRes.error) {
    errors.push(branchRes.error);
  }

  let resolvedCustomer: CustomerLookupItem | null = null;
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  let resolvedPlan: GymPlanLookupItem | null = null;

  if (branchRes.branch) {
    const custRes = resolveCustomerReference({
      branchId: branchRes.branch.branchId,
      rawPhone: params.fields.customerPhone ?? '',
      rawEmail: params.fields.customerEmail ?? '',
      defaultCountryCode: params.options.defaultCountryCode,
      customers: params.customers,
    });
    resolvedCustomer = custRes.customer;
    customerPhone = custRes.normalizedPhone;
    customerEmail = custRes.normalizedEmail;
    errors.push(...custRes.errors);

    const planRes = resolveGymPlanReference({
      rawPlanName: params.fields.planName ?? '',
      branchId: branchRes.branch.branchId,
      branchCurrency: branchRes.branch.currency,
      plans: params.plans,
    });
    resolvedPlan = planRes.plan;
    if (planRes.error) {
      errors.push(planRes.error);
    }
  } else if (!(params.fields.planName ?? '').trim()) {
    errors.push({
      field: 'planName',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Membership plan name is required.',
    });
  }

  let startDate = '';
  let startDateMissingInImport = false;
  const rawStartDate = (params.fields.startDate ?? '').trim();
  if (rawStartDate) {
    const parsed = parseExplicitDate(rawStartDate, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'startDate',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else if (parsed.value) {
      startDate = parsed.value;
    }
  } else {
    startDateMissingInImport = true;
    warnings.push(
      'Start date was omitted; membership will be imported without fabricating a start date.'
    );
  }

  const rawEndDate = (params.fields.endDate ?? '').trim();
  let endDate: string | null = null;
  if (!rawEndDate) {
    errors.push({
      field: 'endDate',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Membership expiry date (endDate) is required.',
    });
  } else {
    const parsed = parseExplicitDate(rawEndDate, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'endDate',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else {
      endDate = parsed.value;
    }
  }

  if (startDate && endDate && endDate < startDate) {
    errors.push({
      field: 'endDate',
      code: 'INVALID_DATE_RANGE',
      message: 'Membership expiry date cannot be earlier than start date.',
    });
  }

  if (
    errors.length > 0 ||
    !branchRes.branch ||
    !resolvedCustomer ||
    !resolvedPlan ||
    !endDate
  ) {
    return { normalized: null, errors, warnings };
  }

  return {
    normalized: {
      branchId: branchRes.branch.branchId,
      branchName: branchRes.branch.name,
      branchTimeZone: branchRes.branch.timezone,
      customerId: resolvedCustomer.customerId,
      customerPhone,
      customerEmail,
      planId: resolvedPlan.planId,
      planName: resolvedPlan.name,
      startDate,
      startDateMissingInImport,
      endDate,
      notes: (params.fields.notes ?? '').trim() || null,
    },
    errors: [],
    warnings,
  };
}

export function validateGymCombinedRegisterRow(params: {
  fields: Record<string, string>;
  options: ImportOptions;
  branches: ReadonlyArray<BranchLookupItem>;
  plans: ReadonlyArray<GymPlanLookupItem>;
  authorizedBranchIds: ReadonlySet<string> | null;
}): {
  normalized: NormalizedGymCombinedRegisterRow | null;
  errors: ImportFieldError[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const custValidation = validateCustomerImportRow({
    fields: params.fields,
    options: params.options,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });
  const errors: ImportFieldError[] = [...custValidation.errors];

  const branchRes = resolveBranchReference({
    rawBranchName: params.fields.branchName ?? '',
    defaultBranchName: params.options.defaultBranchName,
    branches: params.branches,
    authorizedBranchIds: params.authorizedBranchIds,
  });

  let resolvedPlan: GymPlanLookupItem | null = null;
  if (branchRes.branch) {
    const planRes = resolveGymPlanReference({
      rawPlanName: params.fields.planName ?? '',
      branchId: branchRes.branch.branchId,
      branchCurrency: branchRes.branch.currency,
      plans: params.plans,
    });
    resolvedPlan = planRes.plan;
    if (planRes.error) {
      errors.push(planRes.error);
    }
  } else if (!(params.fields.planName ?? '').trim()) {
    errors.push({
      field: 'planName',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Membership plan name is required.',
    });
  }

  let emergencyContactPhone: string | null = null;
  const rawEmergencyPhone = (params.fields.emergencyContactPhone ?? '').trim();
  if (rawEmergencyPhone) {
    const phoneRes = normalizeImportPhone(
      rawEmergencyPhone,
      params.options.defaultCountryCode
    );
    if (phoneRes.error) {
      errors.push({
        field: 'emergencyContactPhone',
        code: 'INVALID_PHONE',
        message: phoneRes.error,
      });
    } else {
      emergencyContactPhone = phoneRes.value;
    }
  }

  let startDate = '';
  let startDateMissingInImport = false;
  const rawStartDate = (params.fields.startDate ?? '').trim();
  if (rawStartDate) {
    const parsed = parseExplicitDate(rawStartDate, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'startDate',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else if (parsed.value) {
      startDate = parsed.value;
    }
  } else if (custValidation.normalized?.dateJoined) {
    startDate = custValidation.normalized.dateJoined;
  } else {
    startDateMissingInImport = true;
    warnings.push(
      'Membership start date was omitted; membership will be imported without fabricating a start date.'
    );
  }

  const rawEndDate = (params.fields.endDate ?? '').trim();
  let endDate: string | null = null;
  if (!rawEndDate) {
    errors.push({
      field: 'endDate',
      code: 'REQUIRED_FIELD_MISSING',
      message: 'Membership expiry date (endDate) is required.',
    });
  } else {
    const parsed = parseExplicitDate(rawEndDate, params.options.dateFormat);
    if (parsed.error) {
      errors.push({
        field: 'endDate',
        code: 'INVALID_DATE',
        message: parsed.error,
      });
    } else {
      endDate = parsed.value;
    }
  }

  if (startDate && endDate && endDate < startDate) {
    errors.push({
      field: 'endDate',
      code: 'INVALID_DATE_RANGE',
      message: 'Membership expiry date cannot be earlier than start date.',
    });
  }

  if (
    errors.length > 0 ||
    !custValidation.normalized ||
    !branchRes.branch ||
    !resolvedPlan ||
    !endDate
  ) {
    return { normalized: null, errors, warnings };
  }

  return {
    normalized: {
      customer: custValidation.normalized,
      memberCode: (params.fields.memberCode ?? '').trim() || null,
      emergencyContactName:
        (params.fields.emergencyContactName ?? '').trim() || null,
      emergencyContactPhone,
      branchTimeZone: branchRes.branch.timezone,
      planId: resolvedPlan.planId,
      planName: resolvedPlan.name,
      startDate,
      startDateMissingInImport,
      endDate,
      membershipNotes: (params.fields.membershipNotes ?? '').trim() || null,
    },
    errors: [],
    warnings,
  };
}
