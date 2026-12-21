'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Clock, Globe, Mail, MapPin, Phone } from 'lucide-react';
import {
  ApiClientError,
  fetchTenantWebsiteMediaBlob,
  tenantQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import { Badge, Dialog, DialogContent, ErrorAlert, Skeleton } from '@saas/ui';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';

type PublicWebsitePayload = components['schemas']['PublicWebsitePayload'];
type MediaSlot = 'logo' | 'hero' | 'gallery_1' | 'gallery_2' | 'gallery_3';

interface WebsitePreviewDialogProps {
  tenantId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatMinor(amountMinor: number, currency: string): string {
  const value = amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function extractSlotFromMediaUrl(url: string | null): MediaSlot | null {
  if (!url) {
    return null;
  }
  const clean = url.split('?')[0] ?? '';
  const match = clean.match(
    /\/media\/(logo|hero|gallery_1|gallery_2|gallery_3)$/
  );
  return (match?.[1] as MediaSlot | undefined) ?? null;
}

export function WebsitePreviewDialog({
  tenantId,
  open,
  onOpenChange,
}: WebsitePreviewDialogProps) {
  const { apiClient, getAccessToken } = useAuth();
  const [mediaBlobUrls, setMediaBlobUrls] = React.useState<
    Partial<Record<MediaSlot, string>>
  >({});

  const previewQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).websitePreview(),
    enabled: open,
    queryFn: async () => {
      const res = await apiClient.GET(
        '/v1/tenants/{tenantId}/website/preview',
        {
          params: { path: { tenantId } },
        }
      );
      return unwrapApiResponse(res).site as PublicWebsitePayload;
    },
  });

  const site = previewQuery.data;

  React.useEffect(() => {
    if (!open || !site) {
      return;
    }
    let active = true;
    const createdUrls: string[] = [];

    const slotsToLoad: MediaSlot[] = [];
    const logoSlot = extractSlotFromMediaUrl(site.branding.logoUrl);
    const heroSlot = extractSlotFromMediaUrl(site.branding.heroImageUrl);
    if (logoSlot) {
      slotsToLoad.push(logoSlot);
    }
    if (heroSlot) {
      slotsToLoad.push(heroSlot);
    }
    for (const gUrl of site.branding.galleryImageUrls) {
      const slot = extractSlotFromMediaUrl(gUrl);
      if (slot) {
        slotsToLoad.push(slot);
      }
    }

    if (slotsToLoad.length === 0) {
      setMediaBlobUrls({});
      return;
    }

    void Promise.all(
      slotsToLoad.map(async (slot) => {
        try {
          const blob = await fetchTenantWebsiteMediaBlob({
            baseUrl: portalConfig.apiBaseUrl,
            getAccessToken,
            tenantId,
            slot,
          });
          if (!blob) {
            return null;
          }
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          return [slot, url] as const;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (!active) {
        return;
      }
      const next: Partial<Record<MediaSlot, string>> = {};
      for (const entry of entries) {
        if (entry) {
          next[entry[0]] = entry[1];
        }
      }
      setMediaBlobUrls(next);
    });

    return () => {
      active = false;
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [open, site, tenantId, getAccessToken]);

  const gymSection = site?.productSections.find((s) => s.productKey === 'gym');
  const gymPlans = Array.isArray(gymSection?.data?.plans)
    ? (gymSection.data.plans as Array<{
        planId: string;
        name: string;
        durationMonths: number;
        priceVisible: boolean;
        priceMinor: number | null;
        currency: string;
      }>)
    : [];
  const gymFacilities = Array.isArray(gymSection?.data?.facilities)
    ? (gymSection.data.facilities as string[])
    : [];

  const previewGalleryUrls = (site?.branding.galleryImageUrls ?? [])
    .map((u) => {
      const slot = extractSlotFromMediaUrl(u);
      return slot ? (mediaBlobUrls[slot] ?? null) : null;
    })
    .filter((u): u is string => Boolean(u));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Public Website Preview"
        description="Exact projection of your current draft before publishing. Unpublished private records are excluded."
      >
        {previewQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        ) : previewQuery.isError ? (
          <ErrorAlert
            title="Unable to render preview"
            message={
              previewQuery.error instanceof ApiClientError
                ? previewQuery.error.message
                : 'Failed to load website preview'
            }
          />
        ) : site ? (
          <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-mono text-slate-600">
                <Globe className="h-3.5 w-3.5" />
                /sites/{site.slug}
              </span>
              <Badge tone={site.published ? 'success' : 'warning'}>
                {site.published
                  ? 'Published live (draft preview)'
                  : 'Draft preview'}
              </Badge>
            </div>

            <div
              style={{ backgroundColor: site.branding.primaryColor }}
              className="relative overflow-hidden rounded-2xl p-6 text-white"
            >
              {mediaBlobUrls.hero ? (
                <>
                  <img
                    src={mediaBlobUrls.hero}
                    alt={`${site.branding.displayName} hero preview`}
                    className="absolute inset-0 h-full w-full object-cover opacity-45"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/30" />
                </>
              ) : null}
              <div className="relative z-10">
                <div className="flex items-center gap-3">
                  {mediaBlobUrls.logo ? (
                    <img
                      src={mediaBlobUrls.logo}
                      alt={`${site.branding.displayName} logo`}
                      className="h-9 w-9 rounded-lg object-cover ring-1 ring-white/25"
                    />
                  ) : null}
                  <h3 className="text-xl font-bold">
                    {site.branding.displayName}
                  </h3>
                </div>
                {site.branding.tagline ? (
                  <p className="mt-1.5 text-sm text-white/90">
                    {site.branding.tagline}
                  </p>
                ) : null}
                {site.branding.description ? (
                  <p className="mt-3 text-xs leading-relaxed text-white/80">
                    {site.branding.description}
                  </p>
                ) : null}
                {site.features.showInquiryForm ? (
                  <span
                    style={{ backgroundColor: site.branding.accentColor }}
                    className="mt-4 inline-block rounded-lg px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    {site.contact.inquiryCtaLabel}
                  </span>
                ) : null}
              </div>
            </div>

            {previewGalleryUrls.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Facility Gallery ({previewGalleryUrls.length})
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {previewGalleryUrls.map((src, idx) => (
                    <img
                      key={`${src}-${idx}`}
                      src={src}
                      alt={`Gallery photo ${idx + 1}`}
                      className="aspect-[16/10] w-full rounded-lg object-cover"
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {gymFacilities.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Public Facilities
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {gymFacilities.map((f) => (
                    <span
                      key={f}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700"
                    >
                      <Check className="h-3 w-3 text-emerald-600" />
                      {f}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {gymPlans.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Public Membership Plans ({gymPlans.length})
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {gymPlans.map((plan) => (
                    <div
                      key={plan.planId}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs"
                    >
                      <p className="font-semibold text-slate-900">
                        {plan.name}
                      </p>
                      <p className="text-slate-500">{plan.durationMonths} mo</p>
                      <p className="mt-2 font-semibold text-slate-900">
                        {plan.priceVisible && plan.priceMinor !== null
                          ? formatMinor(plan.priceMinor, plan.currency)
                          : 'Pricing hidden (Contact for pricing)'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {site.branches.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Visible Branches ({site.branches.length})
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {site.branches.map((branch) => (
                    <div
                      key={branch.branchId}
                      className="space-y-1 rounded-xl border border-slate-200 bg-white p-3.5 text-xs"
                    >
                      <p className="font-semibold text-slate-900">
                        {branch.name}
                      </p>
                      {branch.location ? (
                        <p className="flex items-center gap-1 text-slate-600">
                          <MapPin className="h-3 w-3 shrink-0" />
                          {branch.location}
                        </p>
                      ) : null}
                      {branch.businessHours ? (
                        <p className="flex items-center gap-1 text-slate-600">
                          <Clock className="h-3 w-3 shrink-0" />
                          {branch.businessHours}
                        </p>
                      ) : null}
                      {branch.phone ? (
                        <p className="flex items-center gap-1 text-slate-600">
                          <Phone className="h-3 w-3 shrink-0" />
                          {branch.phone}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              <p className="font-semibold text-slate-900">
                Public Contact Info
              </p>
              <div className="mt-1.5 flex flex-wrap gap-3">
                {site.contact.phone ? (
                  <span className="flex items-center gap-1">
                    <Phone className="h-3 w-3" /> {site.contact.phone}
                  </span>
                ) : null}
                {site.contact.email ? (
                  <span className="flex items-center gap-1">
                    <Mail className="h-3 w-3" /> {site.contact.email}
                  </span>
                ) : null}
                {!site.contact.phone &&
                !site.contact.email &&
                !site.contact.whatsappNumber &&
                !site.contact.address ? (
                  <span>No direct contact details are set to public.</span>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
