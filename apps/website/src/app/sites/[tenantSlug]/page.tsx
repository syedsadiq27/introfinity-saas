import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchPublicTenantSite, resolvePublicMediaUrl } from '@/lib/public-api';
import { TenantPublicSiteView } from '@/components/tenant-public-site';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}): Promise<Metadata> {
  const { tenantSlug } = await params;
  const site = await fetchPublicTenantSite(tenantSlug);
  if (!site) {
    return {
      title: 'Website Unavailable',
      description: 'This public website is currently unavailable.',
    };
  }
  const heroUrl = resolvePublicMediaUrl(site.branding.heroImageUrl);
  return {
    title: site.seo.metaTitle,
    description: site.seo.metaDescription,
    openGraph: {
      title: site.seo.metaTitle,
      description: site.seo.metaDescription,
      type: 'website',
      ...(heroUrl ? { images: [{ url: heroUrl }] } : {}),
    },
  };
}

export default async function TenantPublicSitePage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const site = await fetchPublicTenantSite(tenantSlug);
  if (!site) {
    notFound();
  }
  return <TenantPublicSiteView site={site} />;
}
