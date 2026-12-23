import createClient, { type Middleware } from 'openapi-fetch';
import type { components, paths } from './generated/openapi';

export type { components, paths };

export type ApiErrorEnvelope = {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
};

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: unknown;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    requestId?: string | null;
    details?: unknown;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId ?? null;
    this.details = params.details;
  }
}

export function normalizeApiError(
  status: number,
  body: unknown
): ApiClientError {
  if (
    body &&
    typeof body === 'object' &&
    'error' in body &&
    body.error &&
    typeof body.error === 'object'
  ) {
    const err = body.error as Record<string, unknown>;
    return new ApiClientError({
      status,
      code: typeof err.code === 'string' ? err.code : 'API_ERROR',
      message:
        typeof err.message === 'string'
          ? err.message
          : `Request failed with status ${status}`,
      requestId: typeof err.requestId === 'string' ? err.requestId : null,
      details: err.details,
    });
  }
  return new ApiClientError({
    status,
    code: 'API_ERROR',
    message: `Request failed with status ${status}`,
  });
}

export function unwrapApiResponse<T>(result: {
  data?: T;
  error?: unknown;
  response: Response;
}): T {
  if (result.error !== undefined || !result.response.ok) {
    throw normalizeApiError(result.response.status, result.error);
  }
  return result.data as T;
}

export function createIdempotencyKey(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export type CreateApiClientOptions = {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  onUnauthorized?: () => void;
};

export function createApiClient(options: CreateApiClientOptions) {
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ''),
  });

  const authMiddleware: Middleware = {
    async onRequest({ request }) {
      const token = await options.getAccessToken(false);
      if (token) {
        request.headers.set('Authorization', `Bearer ${token}`);
      }
      return request;
    },
    async onResponse({ request, response }) {
      if (response.status !== 401 || request.headers.get('X-Auth-Retried')) {
        return response;
      }
      const refreshedToken = await options.getAccessToken(true);
      if (!refreshedToken) {
        options.onUnauthorized?.();
        return response;
      }
      const retryHeaders = new Headers(request.headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      retryHeaders.set('X-Auth-Retried', '1');
      const retried = await fetch(
        new Request(request, { headers: retryHeaders })
      );
      if (retried.status === 401) {
        options.onUnauthorized?.();
      }
      return retried;
    },
  };

  client.use(authMiddleware);
  return client;
}

export type SaasApiClient = ReturnType<typeof createApiClient>;

export async function fetchCustomerPhotoBlob(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  customerId: string;
  signal?: AbortSignal;
}): Promise<Blob | null> {
  const token = await params.getAccessToken(false);
  if (!token) {
    return null;
  }
  const url = `${params.baseUrl.replace(/\/+$/, '')}/v1/tenants/${encodeURIComponent(params.tenantId)}/customers/${encodeURIComponent(params.customerId)}/photo`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: params.signal,
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw normalizeApiError(res.status, body);
  }
  return res.blob();
}

export async function fetchSelfPhotoBlob(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  signal?: AbortSignal;
}): Promise<Blob | null> {
  const token = await params.getAccessToken(false);
  if (!token) {
    return null;
  }
  const url = `${params.baseUrl.replace(/\/+$/, '')}/v1/tenants/${encodeURIComponent(params.tenantId)}/customers/me/photo`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: params.signal,
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw normalizeApiError(res.status, body);
  }
  return res.blob();
}

export async function uploadCustomerPhoto(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  customerId: string;
  file: File;
}): Promise<components['schemas']['CustomerResponse']> {
  const token = await params.getAccessToken(false);
  const url = `${params.baseUrl.replace(/\/+$/, '')}/v1/tenants/${encodeURIComponent(params.tenantId)}/customers/${encodeURIComponent(params.customerId)}/photo`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': params.file.type || 'application/octet-stream',
    },
    body: params.file,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw normalizeApiError(res.status, body);
  }
  return body as components['schemas']['CustomerResponse'];
}

export async function uploadTenantWebsiteMedia(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  slot: 'logo' | 'hero' | 'gallery_1' | 'gallery_2' | 'gallery_3';
  file: File;
}): Promise<components['schemas']['UploadWebsiteMediaResponse']> {
  const token = await params.getAccessToken(false);
  const url = `${params.baseUrl.replace(/\/+$/, '')}/v1/tenants/${encodeURIComponent(params.tenantId)}/website/media/${encodeURIComponent(params.slot)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': params.file.type || 'application/octet-stream',
    },
    body: params.file,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw normalizeApiError(res.status, body);
  }
  return body as components['schemas']['UploadWebsiteMediaResponse'];
}

export async function fetchTenantWebsiteMediaBlob(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  slot: 'logo' | 'hero' | 'gallery_1' | 'gallery_2' | 'gallery_3';
}): Promise<Blob | null> {
  const token = await params.getAccessToken(false);
  const url = `${params.baseUrl.replace(/\/+$/, '')}/v1/tenants/${encodeURIComponent(params.tenantId)}/website/media/${encodeURIComponent(params.slot)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw normalizeApiError(res.status, body);
  }
  return res.blob();
}

export type BillingPdfTarget =
  | { kind: 'invoice'; invoiceId: string }
  | { kind: 'payment'; paymentId: string }
  | { kind: 'historical_receipt'; receiptId: string }
  | { kind: 'self_invoice'; invoiceId: string };

export async function fetchBillingPdfBlob(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  target: BillingPdfTarget;
  download?: boolean;
}): Promise<{ blob: Blob; filename: string }> {
  const token = await params.getAccessToken(false);
  if (!token) {
    throw normalizeApiError(401, {
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Sign in to download documents',
      },
    });
  }
  const base = params.baseUrl.replace(/\/+$/, '');
  const tId = encodeURIComponent(params.tenantId);
  let pathSegment: string;
  let fallbackName: string;
  if (params.target.kind === 'invoice') {
    pathSegment = `/v1/tenants/${tId}/billing/invoices/${encodeURIComponent(params.target.invoiceId)}/pdf`;
    fallbackName = `invoice-${params.target.invoiceId}.pdf`;
  } else if (params.target.kind === 'payment') {
    pathSegment = `/v1/tenants/${tId}/billing/payments/${encodeURIComponent(params.target.paymentId)}/pdf`;
    fallbackName = `receipt-${params.target.paymentId}.pdf`;
  } else if (params.target.kind === 'historical_receipt') {
    pathSegment = `/v1/tenants/${tId}/billing/historical-receipts/${encodeURIComponent(params.target.receiptId)}/pdf`;
    fallbackName = `historical-receipt-${params.target.receiptId}.pdf`;
  } else {
    pathSegment = `/v1/tenants/${tId}/customers/me/invoices/${encodeURIComponent(params.target.invoiceId)}/pdf`;
    fallbackName = `invoice-${params.target.invoiceId}.pdf`;
  }
  const qs = params.download ? '?download=true' : '';
  const res = await fetch(`${base}${pathSegment}${qs}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw normalizeApiError(res.status, body);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] ?? fallbackName;
  const blob = await res.blob();
  return { blob, filename };
}

export async function fetchPlatformExportBlob(params: {
  baseUrl: string;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
  tenantId: string;
  exportId: string;
  fallbackFileName: string;
}): Promise<{ blob: Blob; filename: string; sha256: string | null }> {
  const token = await params.getAccessToken(false);
  if (!token) {
    throw normalizeApiError(401, {
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Sign in to download exports',
      },
    });
  }
  const base = params.baseUrl.replace(/\/+$/, '');
  const url = `${base}/v1/platform/tenants/${encodeURIComponent(params.tenantId)}/data/exports/${encodeURIComponent(params.exportId)}/download`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw normalizeApiError(res.status, body);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] ?? params.fallbackFileName;
  const sha256 = res.headers.get('x-export-sha256');
  const blob = await res.blob();
  return { blob, filename, sha256 };
}

export function tenantQueryKeys(tenantId: string) {
  return {
    all: ['tenant', tenantId] as const,
    context: () => ['tenant', tenantId, 'context'] as const,
    overview: () => ['tenant', tenantId, 'overview'] as const,
    subscription: () => ['tenant', tenantId, 'subscription'] as const,
    branches: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'branches', filters ?? {}] as const,
    branch: (branchId: string) =>
      ['tenant', tenantId, 'branches', branchId] as const,
    catalogItems: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'catalog', 'items', filters ?? {}] as const,
    catalogItem: (itemId: string) =>
      ['tenant', tenantId, 'catalog', 'items', itemId] as const,
    customers: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'customers', filters ?? {}] as const,
    customersSummary: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'customers', 'summary', filters ?? {}] as const,
    customer: (customerId: string) =>
      ['tenant', tenantId, 'customers', customerId] as const,
    customerGymProfile: (customerId: string) =>
      ['tenant', tenantId, 'customers', customerId, 'gym-profile'] as const,
    customerBalance: (customerId: string, filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'billing',
        'balance',
        customerId,
        filters ?? {},
      ] as const,
    gymPlans: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'gym', 'plans', filters ?? {}] as const,
    gymPlan: (planId: string) =>
      ['tenant', tenantId, 'gym', 'plans', planId] as const,
    gymMemberships: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'gym', 'memberships', filters ?? {}] as const,
    gymMembershipsSummary: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'gym',
        'memberships',
        'summary',
        filters ?? {},
      ] as const,
    gymCheckoutPreview: (payload?: Record<string, unknown>) =>
      ['tenant', tenantId, 'gym', 'checkout-preview', payload ?? {}] as const,
    gymMembership: (membershipId: string) =>
      ['tenant', tenantId, 'gym', 'memberships', membershipId] as const,
    gymMembershipHistory: (membershipId: string) =>
      [
        'tenant',
        tenantId,
        'gym',
        'memberships',
        membershipId,
        'history',
      ] as const,
    invoices: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'invoices', filters ?? {}] as const,
    invoicesSummary: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'billing',
        'invoices',
        'summary',
        filters ?? {},
      ] as const,
    invoice: (invoiceId: string) =>
      ['tenant', tenantId, 'billing', 'invoices', invoiceId] as const,
    invoiceAllocations: (invoiceId: string) =>
      [
        'tenant',
        tenantId,
        'billing',
        'invoices',
        invoiceId,
        'allocations',
      ] as const,
    payments: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'payments', filters ?? {}] as const,
    historicalReceipts: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'billing',
        'historical-receipts',
        filters ?? {},
      ] as const,
    payment: (paymentId: string) =>
      ['tenant', tenantId, 'billing', 'payments', paymentId] as const,
    creditNotes: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'credit-notes', filters ?? {}] as const,
    refunds: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'refunds', filters ?? {}] as const,
    ledger: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'ledger', filters ?? {}] as const,
    reconciliation: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'billing', 'reconciliation', filters ?? {}] as const,
    financialReport: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'billing',
        'reports',
        'financial',
        filters ?? {},
      ] as const,
    gymMembershipAnalytics: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'gym',
        'analytics',
        'memberships',
        filters ?? {},
      ] as const,
    notificationSettings: () =>
      ['tenant', tenantId, 'notifications', 'settings'] as const,
    notificationTemplates: () =>
      ['tenant', tenantId, 'notifications', 'templates'] as const,
    notificationDeliveries: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'notifications',
        'deliveries',
        filters ?? {},
      ] as const,
    gymReminderQueue: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'gym', 'reminders', 'queue', filters ?? {}] as const,
    roles: () => ['tenant', tenantId, 'roles'] as const,
    permissions: () => ['tenant', tenantId, 'permissions'] as const,
    staffMemberships: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'staff-memberships', filters ?? {}] as const,
    invitations: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'invitations', filters ?? {}] as const,
    businessSettings: () => ['tenant', tenantId, 'business-settings'] as const,
    gymSettings: () => ['tenant', tenantId, 'gym-settings'] as const,
    audit: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'audit', filters ?? {}] as const,
    openingBalances: (filters?: Record<string, unknown>) =>
      [
        'tenant',
        tenantId,
        'billing',
        'opening-balances',
        filters ?? {},
      ] as const,
    website: () => ['tenant', tenantId, 'website'] as const,
    websitePreview: () => ['tenant', tenantId, 'website', 'preview'] as const,
    inquiries: (filters?: Record<string, unknown>) =>
      ['tenant', tenantId, 'inquiries', filters ?? {}] as const,
    inquiry: (inquiryId: string) =>
      ['tenant', tenantId, 'inquiries', inquiryId] as const,
    selfProfile: () => ['tenant', tenantId, 'self', 'profile'] as const,
    selfMemberships: () => ['tenant', tenantId, 'self', 'memberships'] as const,
    selfInvoices: () => ['tenant', tenantId, 'self', 'invoices'] as const,
  };
}

export const platformQueryKeys = {
  all: ['platform'] as const,
  me: () => ['platform', 'me'] as const,
  overview: () => ['platform', 'overview'] as const,
  tenants: (filters?: Record<string, unknown>) =>
    ['platform', 'tenants', filters ?? {}] as const,
  tenant: (tenantId: string) => ['platform', 'tenants', tenantId] as const,
  tenantOwnerInvitations: (tenantId: string) =>
    ['platform', 'tenants', tenantId, 'owner-invitations'] as const,
  tenantSubscriptionHistory: (
    tenantId: string,
    filters?: Record<string, unknown>
  ) =>
    [
      'platform',
      'tenants',
      tenantId,
      'subscription-history',
      filters ?? {},
    ] as const,
  admins: (filters?: Record<string, unknown>) =>
    ['platform', 'admins', filters ?? {}] as const,
  audit: (filters?: Record<string, unknown>) =>
    ['platform', 'audit', filters ?? {}] as const,
  tenantDataBranches: (tenantId: string) =>
    ['platform', 'tenants', tenantId, 'data', 'branches'] as const,
  tenantDataImports: (tenantId: string, filters?: Record<string, unknown>) =>
    [
      'platform',
      'tenants',
      tenantId,
      'data',
      'imports',
      filters ?? {},
    ] as const,
  tenantDataImportJob: (tenantId: string, jobId: string) =>
    ['platform', 'tenants', tenantId, 'data', 'imports', jobId] as const,
  tenantDataExportDatasets: (tenantId: string) =>
    ['platform', 'tenants', tenantId, 'data', 'exports', 'datasets'] as const,
  tenantDataActivity: (tenantId: string, filters?: Record<string, unknown>) =>
    [
      'platform',
      'tenants',
      tenantId,
      'data',
      'activity',
      filters ?? {},
    ] as const,
  inquiries: (filters?: Record<string, unknown>) =>
    ['platform', 'inquiries', filters ?? {}] as const,
  inquiry: (inquiryId: string) => ['platform', 'inquiries', inquiryId] as const,
};
