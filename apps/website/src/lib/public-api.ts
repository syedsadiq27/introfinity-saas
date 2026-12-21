import { cache } from 'react';
import { getBrowserApiBaseUrl, getServerApiBaseUrl } from './config';

export { getBrowserApiBaseUrl, getServerApiBaseUrl };

export type PublicWebsiteHighlight = {
  title: string;
  description: string;
};

export type PublicWebsiteBranch = {
  branchId: string;
  name: string;
  location: string | null;
  publicDescription: string | null;
  businessHours: string | null;
  phone: string | null;
  mapUrl: string | null;
};

export type PublicGymPlan = {
  planId: string;
  name: string;
  description: string | null;
  category: string | null;
  durationMonths: number;
  branchId: string | null;
  branchName: string | null;
  priceVisible: boolean;
  priceMinor: number | null;
  currency: string;
  features: string[];
};

export type PublicGymSectionData = {
  showPlans: boolean;
  priceVisible: boolean;
  facilities: string[];
  services: string[];
  plans: PublicGymPlan[];
};

export type PublicWebsiteProductSection = {
  productKey: string;
  title: string;
  subtitle: string | null;
  data: Record<string, unknown>;
};

export type PublicWebsiteSite = {
  slug: string;
  published: boolean;
  customDomain: string | null;
  branding: {
    displayName: string;
    tagline: string | null;
    description: string | null;
    primaryColor: string;
    accentColor: string;
    logoUrl: string | null;
    heroImageUrl: string | null;
    galleryImageUrls: string[];
  };
  contact: {
    email: string | null;
    phone: string | null;
    whatsappNumber: string | null;
    address: string | null;
    inquiryCtaLabel: string;
  };
  features: {
    showPricing: boolean;
    showInquiryForm: boolean;
  };
  seo: {
    metaTitle: string;
    metaDescription: string;
  };
  highlights: PublicWebsiteHighlight[];
  branches: PublicWebsiteBranch[];
  productSections: PublicWebsiteProductSection[];
  updatedAt: string | null;
};

export function resolvePublicMediaUrl(
  relativePath: string | null
): string | null {
  if (!relativePath) {
    return null;
  }
  if (
    relativePath.startsWith('http://') ||
    relativePath.startsWith('https://')
  ) {
    return relativePath;
  }
  return `${getBrowserApiBaseUrl()}${relativePath}`;
}

function buildInternalApiHeaders(): Record<string, string> {
  const edgeSecret = process.env.EDGE_ORIGIN_VERIFY_SECRET?.trim();
  if (!edgeSecret) {
    return {};
  }
  return { 'x-edge-origin-secret': edgeSecret };
}

export const fetchPublicTenantSite = cache(
  async (tenantSlug: string): Promise<PublicWebsiteSite | null> => {
    const url = `${getServerApiBaseUrl()}/v1/public/sites/${encodeURIComponent(tenantSlug)}`;
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: buildInternalApiHeaders(),
      });
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { site?: PublicWebsiteSite };
      return json.site ?? null;
    } catch {
      return null;
    }
  }
);

export async function resolveCustomDomainSlug(
  host: string
): Promise<string | null> {
  const url = `${getServerApiBaseUrl()}/v1/public/sites/resolve?host=${encodeURIComponent(host)}`;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: buildInternalApiHeaders(),
    });
    if (!res.ok) {
      return null;
    }
    const json = (await res.json()) as { tenantSlug?: string };
    return json.tenantSlug ?? null;
  } catch {
    return null;
  }
}

export function formatMinorMoney(
  amountMinor: number,
  currency: string
): string {
  const zeroDecimal = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);
  const code = currency.toUpperCase();
  const value = zeroDecimal.has(code) ? amountMinor : amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: zeroDecimal.has(code) ? 0 : 2,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(2)}`;
  }
}
