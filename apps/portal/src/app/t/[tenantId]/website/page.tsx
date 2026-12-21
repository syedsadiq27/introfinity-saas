'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  Globe,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
  type components,
} from '@saas/api-client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorAlert,
  Input,
  PageHeader,
  Skeleton,
  Textarea,
  getContrastRatio,
  getReadableContrastText,
} from '@saas/ui';
import {
  buildTenantPortalEntryUrl,
  buildTenantPublicSiteUrl,
} from '@saas/ui/domain-config';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { WebsiteMediaSlotCard } from '@/components/website/WebsiteMediaSlotCard';
import { WebsitePreviewDialog } from '@/components/website/WebsitePreviewDialog';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { portalConfig } from '@/lib/config';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

type GetWebsiteResponse = components['schemas']['GetTenantWebsiteResponse'];
type UpdateWebsiteBody = components['schemas']['UpdateTenantWebsiteBody'];
type GallerySlot = 'gallery_1' | 'gallery_2' | 'gallery_3';

const DEFAULT_GALLERY_ORDER: GallerySlot[] = [
  'gallery_1',
  'gallery_2',
  'gallery_3',
];

const GALLERY_SLOT_LABELS: Record<GallerySlot, string> = {
  gallery_1: 'Gallery Photo A',
  gallery_2: 'Gallery Photo B',
  gallery_3: 'Gallery Photo C',
};

type WebsiteTab = 'branding' | 'visibility' | 'branches' | 'gym';

type BranchOverrideDraft = {
  visible: boolean;
  publicDescription: string;
  businessHours: string;
  publicPhone: string;
  publicAddress: string;
  mapUrl: string;
};

type GymSectionDraft = {
  showPlans: boolean;
  showPrices: boolean;
  headline: string;
  facilitiesText: string;
  servicesText: string;
};

function parseLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function TenantWebsiteManagementPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();

  const canRead = can('tenant:website:read');
  const canWrite = can('tenant:website:write');

  const [activeTab, setActiveTab] = React.useState<WebsiteTab>('branding');
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const [displayName, setDisplayName] = React.useState('');
  const [tagline, setTagline] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [primaryColor, setPrimaryColor] = React.useState('#0f172a');
  const [accentColor, setAccentColor] = React.useState('#059669');
  const [galleryOrder, setGalleryOrder] = React.useState<GallerySlot[]>(
    DEFAULT_GALLERY_ORDER
  );
  const [customDomain, setCustomDomain] = React.useState('');
  const [metaTitle, setMetaTitle] = React.useState('');
  const [metaDescription, setMetaDescription] = React.useState('');
  const [highlights, setHighlights] = React.useState<
    Array<{ title: string; description: string }>
  >([]);

  const [showEmail, setShowEmail] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [showPhone, setShowPhone] = React.useState(false);
  const [phone, setPhone] = React.useState('');
  const [showWhatsapp, setShowWhatsapp] = React.useState(false);
  const [whatsappNumber, setWhatsappNumber] = React.useState('');
  const [showAddress, setShowAddress] = React.useState(false);
  const [address, setAddress] = React.useState('');
  const [inquiryCtaLabel, setInquiryCtaLabel] = React.useState(
    'Request Information'
  );

  const [showBranches, setShowBranches] = React.useState(true);
  const [showBranchPhone, setShowBranchPhone] = React.useState(true);
  const [showBranchHours, setShowBranchHours] = React.useState(true);
  const [showPricing, setShowPricing] = React.useState(true);
  const [showInquiryForm, setShowInquiryForm] = React.useState(true);

  const [branchDrafts, setBranchDrafts] = React.useState<
    Record<string, BranchOverrideDraft>
  >({});

  const [gymDraft, setGymDraft] = React.useState<GymSectionDraft>({
    showPlans: true,
    showPrices: true,
    headline: '',
    facilitiesText: '',
    servicesText: '',
  });

  const websiteQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).website(),
    enabled: canRead,
    queryFn: async () => {
      const res = await apiClient.GET('/v1/tenants/{tenantId}/website', {
        params: { path: { tenantId } },
      });
      return unwrapApiResponse(res) as GetWebsiteResponse;
    },
  });

  const canReadBusinessDefaults = can('tenant:settings:read');
  const overviewQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).overview(),
    enabled: canRead && canReadBusinessDefaults,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const businessDefaultsQuery = useQuery({
    queryKey: tenantQueryKeys(tenantId).businessSettings(),
    enabled: canRead && canReadBusinessDefaults,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/business/settings', {
          params: { path: { tenantId } },
        })
      ),
  });

  const sharedDisplayName =
    overviewQuery.data?.settings?.displayName?.trim() ||
    overviewQuery.data?.tenant?.name?.trim() ||
    '';
  const sharedTagline =
    businessDefaultsQuery.data?.settings?.brandTagline?.trim() ?? '';
  const sharedSupportPhone =
    businessDefaultsQuery.data?.settings?.supportPhone?.trim() ?? '';

  const [overrideDisplayName, setOverrideDisplayName] = React.useState(false);
  const [overrideTagline, setOverrideTagline] = React.useState(false);
  const [overridePhone, setOverridePhone] = React.useState(false);

  React.useEffect(() => {
    const cfg = websiteQuery.data?.config;
    if (!cfg) {
      return;
    }
    if (sharedDisplayName) {
      setOverrideDisplayName(
        Boolean(cfg.branding.displayName.trim()) &&
          cfg.branding.displayName.trim() !== sharedDisplayName
      );
    }
    if (sharedTagline) {
      setOverrideTagline(
        Boolean((cfg.branding.tagline ?? '').trim()) &&
          (cfg.branding.tagline ?? '').trim() !== sharedTagline
      );
    }
    if (sharedSupportPhone) {
      setOverridePhone(
        Boolean((cfg.contact.phone ?? '').trim()) &&
          (cfg.contact.phone ?? '').trim() !== sharedSupportPhone
      );
    }
  }, [websiteQuery.data, sharedDisplayName, sharedTagline, sharedSupportPhone]);

  React.useEffect(() => {
    const data = websiteQuery.data;
    if (!data) {
      return;
    }
    const cfg = data.config;
    setDisplayName(cfg.branding.displayName);
    setTagline(cfg.branding.tagline ?? '');
    setDescription(cfg.branding.description ?? '');
    setPrimaryColor(cfg.branding.primaryColor);
    setAccentColor(cfg.branding.accentColor);
    setGalleryOrder(
      cfg.branding.galleryOrder.length > 0
        ? (cfg.branding.galleryOrder as GallerySlot[])
        : DEFAULT_GALLERY_ORDER
    );
    setCustomDomain(cfg.customDomain ?? '');
    setMetaTitle(cfg.seo.metaTitle ?? '');
    setMetaDescription(cfg.seo.metaDescription ?? '');
    setHighlights(cfg.highlights);

    setShowEmail(cfg.contact.showEmail);
    setEmail(cfg.contact.email ?? '');
    setShowPhone(cfg.contact.showPhone);
    setPhone(cfg.contact.phone ?? '');
    setShowWhatsapp(cfg.contact.showWhatsapp);
    setWhatsappNumber(cfg.contact.whatsappNumber ?? '');
    setShowAddress(cfg.contact.showAddress);
    setAddress(cfg.contact.address ?? '');
    setInquiryCtaLabel(cfg.contact.inquiryCtaLabel);

    setShowBranches(cfg.visibility.showBranches);
    setShowBranchPhone(cfg.visibility.showBranchPhone);
    setShowBranchHours(cfg.visibility.showBranchHours);
    setShowPricing(cfg.visibility.showPricing);
    setShowInquiryForm(cfg.visibility.showInquiryForm);

    const nextBranches: Record<string, BranchOverrideDraft> = {};
    for (const branch of data.branches) {
      const ov = cfg.branchOverrides[branch.branchId];
      nextBranches[branch.branchId] = {
        visible: ov ? ov.visible : true,
        publicDescription: ov?.publicDescription ?? '',
        businessHours: ov?.businessHours ?? '',
        publicPhone: ov?.publicPhone ?? branch.phone ?? '',
        publicAddress: ov?.publicAddress ?? branch.location ?? '',
        mapUrl: ov?.mapUrl ?? '',
      };
    }
    setBranchDrafts(nextBranches);

    const gymRaw = cfg.productSections.gym ?? {};
    setGymDraft({
      showPlans: gymRaw.showPlans !== false,
      showPrices: gymRaw.showPrices !== false,
      headline: typeof gymRaw.headline === 'string' ? gymRaw.headline : '',
      facilitiesText: Array.isArray(gymRaw.facilities)
        ? (gymRaw.facilities as string[]).join('\n')
        : '',
      servicesText: Array.isArray(gymRaw.services)
        ? (gymRaw.services as string[]).join('\n')
        : '',
    });
  }, [websiteQuery.data]);

  function buildPayload(): UpdateWebsiteBody {
    const branchOverrides: UpdateWebsiteBody['branchOverrides'] = {};
    for (const [branchId, draft] of Object.entries(branchDrafts)) {
      branchOverrides[branchId] = {
        visible: draft.visible,
        publicDescription: draft.publicDescription.trim() || null,
        businessHours: draft.businessHours.trim() || null,
        publicPhone: draft.publicPhone.trim() || null,
        publicAddress: draft.publicAddress.trim() || null,
        mapUrl: draft.mapUrl.trim() || null,
      };
    }

    const enabledProducts = websiteQuery.data?.enabledProducts ?? [];
    const productSections: Record<string, Record<string, unknown>> = {};
    if (enabledProducts.includes('gym')) {
      productSections.gym = {
        showPlans: gymDraft.showPlans,
        showPrices: gymDraft.showPrices,
        headline: gymDraft.headline.trim() || null,
        facilities: parseLines(gymDraft.facilitiesText),
        services: parseLines(gymDraft.servicesText),
      };
    }

    const effectiveDisplayName =
      !overrideDisplayName && sharedDisplayName
        ? sharedDisplayName
        : displayName.trim();
    const effectiveTagline =
      !overrideTagline && sharedTagline
        ? sharedTagline
        : tagline.trim() || null;
    const effectivePhone =
      !overridePhone && sharedSupportPhone
        ? sharedSupportPhone
        : phone.trim() || null;

    return {
      customDomain: customDomain.trim() || null,
      branding: {
        displayName: effectiveDisplayName,
        tagline: effectiveTagline,
        description: description.trim() || null,
        primaryColor,
        accentColor,
        galleryOrder,
      },
      contact: {
        showEmail,
        email: email.trim() || null,
        showPhone,
        phone: effectivePhone,
        showWhatsapp,
        whatsappNumber: whatsappNumber.trim() || null,
        showAddress,
        address: address.trim() || null,
        inquiryCtaLabel: inquiryCtaLabel.trim() || 'Request Information',
      },
      visibility: {
        showBranches,
        showBranchPhone,
        showBranchHours,
        showPricing,
        showInquiryForm,
      },
      seo: {
        metaTitle: metaTitle.trim() || null,
        metaDescription: metaDescription.trim() || null,
      },
      highlights: highlights
        .map((h) => ({
          title: h.title.trim(),
          description: h.description.trim(),
        }))
        .filter((h) => h.title.length >= 2 && h.description.length >= 2)
        .slice(0, 6),
      branchOverrides,
      productSections,
    };
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.PUT('/v1/tenants/{tenantId}/website', {
        params: { path: { tenantId } },
        body: buildPayload(),
      });
      return unwrapApiResponse(res) as GetWebsiteResponse;
    },
    onSuccess: (data) => {
      setSaveError(null);
      setFeedback(
        data.config.published
          ? 'Draft saved. Click Publish Changes when you are ready to push updates live.'
          : 'Website draft saved.'
      );
      queryClient.setQueryData(tenantQueryKeys(tenantId).website(), data);
      void queryClient.invalidateQueries({
        queryKey: tenantQueryKeys(tenantId).websitePreview(),
      });
    },
    onError: (err) => {
      setFeedback(null);
      setSaveError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to save website settings'
      );
    },
  });

  const publishMutation = useMutation({
    mutationFn: async (publish: boolean) => {
      const path = publish
        ? '/v1/tenants/{tenantId}/website/publish'
        : '/v1/tenants/{tenantId}/website/unpublish';
      const res = await apiClient.POST(path, {
        params: { path: { tenantId } },
      });
      return unwrapApiResponse(res) as GetWebsiteResponse;
    },
    onSuccess: (data, publish) => {
      setSaveError(null);
      setFeedback(
        publish
          ? 'Your public website is now live.'
          : 'Your public website has been unpublished.'
      );
      queryClient.setQueryData(tenantQueryKeys(tenantId).website(), data);
      void queryClient.invalidateQueries({
        queryKey: tenantQueryKeys(tenantId).websitePreview(),
      });
    },
    onError: (err) => {
      setFeedback(null);
      setSaveError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to update publish status'
      );
    },
  });

  const verifyDomainMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.POST(
        '/v1/tenants/{tenantId}/website/custom-domain/verify',
        {
          params: { path: { tenantId } },
        }
      );
      return unwrapApiResponse(res);
    },
    onSuccess: (res) => {
      setSaveError(null);
      setFeedback(
        res.verification.status === 'verified'
          ? `Ownership verified for ${res.customDomain}.`
          : (res.verification.lastError ??
              'DNS TXT record not detected yet. Allow time for DNS propagation and try again.')
      );
      void queryClient.invalidateQueries({
        queryKey: tenantQueryKeys(tenantId).website(),
      });
    },
    onError: (err) => {
      setFeedback(null);
      setSaveError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to verify custom domain'
      );
    },
  });

  if (!canRead) {
    return (
      <ErrorAlert
        title="Access restricted"
        message="You do not have permission to view website settings for this workspace."
      />
    );
  }

  const data = websiteQuery.data;
  const hasGymProduct = data?.enabledProducts.includes('gym') ?? false;
  const verifiedCustomDomain =
    data?.config.customDomainVerification.status === 'verified'
      ? data.config.customDomain
      : null;
  const publicSiteUrl = data
    ? buildTenantPublicSiteUrl(
        data.tenantSlug,
        portalConfig.domains,
        verifiedCustomDomain
      )
    : null;
  const portalEntryUrl = data
    ? buildTenantPortalEntryUrl(data.tenantSlug, portalConfig.domains)
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Public Website"
        description="Control your branded public landing page, public visibility settings, branch details, and product content."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setPreviewOpen(true)}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview
            </Button>
            {data?.config.published && publicSiteUrl ? (
              <Button asChild variant="secondary" size="sm">
                <a
                  href={publicSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open Live Site
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
            ) : null}
            {canWrite && data ? (
              <>
                {data.config.published && data.config.hasUnpublishedChanges ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={publishMutation.isPending}
                    onClick={() => publishMutation.mutate(true)}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    Publish Changes
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={publishMutation.isPending}
                  onClick={() => publishMutation.mutate(!data.config.published)}
                >
                  <Globe className="h-3.5 w-3.5" />
                  {data.config.published ? 'Unpublish' : 'Publish Website'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  <Save className="h-3.5 w-3.5" />
                  {saveMutation.isPending ? 'Saving…' : 'Save Draft'}
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <SettingsSectionNav activeSection="website" />

      {websiteQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : websiteQuery.isError ? (
        <ErrorAlert
          title="Unable to load website configuration"
          message={
            websiteQuery.error instanceof ApiClientError
              ? websiteQuery.error.message
              : 'Failed to load website settings'
          }
        />
      ) : data ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Badge tone={data.config.published ? 'success' : 'warning'}>
                {data.config.published ? 'Published' : 'Unpublished Draft'}
              </Badge>
              {data.config.published && data.config.hasUnpublishedChanges ? (
                <Badge tone="warning">Unpublished draft changes</Badge>
              ) : null}
              <span className="font-mono text-[var(--ink-muted)]">
                {publicSiteUrl}
              </span>
              {portalEntryUrl ? (
                <Badge tone="info">Portal entry: {portalEntryUrl}</Badge>
              ) : null}
              {data.config.customDomain ? (
                <Badge tone="neutral">
                  Custom domain: {data.config.customDomain}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-[var(--ink-muted)]">
              Only published fields enabled below are exposed to public
              visitors.
            </p>
          </div>

          {feedback ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {feedback}
            </div>
          ) : null}

          {saveError ? (
            <ErrorAlert title="Action failed" message={saveError} />
          ) : null}

          <div
            role="tablist"
            className="flex flex-wrap gap-2 border-b border-[var(--border-hairline)] pb-3"
          >
            {(
              [
                { id: 'branding', label: 'Branding & Content' },
                { id: 'visibility', label: 'Visibility & Contact' },
                { id: 'branches', label: 'Branches & Hours' },
                ...(hasGymProduct
                  ? [{ id: 'gym' as const, label: 'Gym Plans & Facilities' }]
                  : []),
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'branding' ? (
            <div className="grid gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-7">
                <CardHeader>
                  <CardTitle>Brand Identity &amp; Copy</CardTitle>
                  <CardDescription>
                    Customize your public title, description, brand palette, and
                    SEO metadata.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="web-display-name"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Public Business Name *
                      </label>
                      {sharedDisplayName ? (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                          <input
                            type="checkbox"
                            disabled={!canWrite}
                            checked={!overrideDisplayName}
                            onChange={(e) => {
                              const inherit = e.target.checked;
                              setOverrideDisplayName(!inherit);
                              if (inherit) {
                                setDisplayName(sharedDisplayName);
                              }
                            }}
                            className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                          />
                          Use Business Profile default
                        </label>
                      ) : null}
                    </div>
                    <Input
                      id="web-display-name"
                      disabled={
                        !canWrite ||
                        (Boolean(sharedDisplayName) && !overrideDisplayName)
                      }
                      value={
                        Boolean(sharedDisplayName) && !overrideDisplayName
                          ? sharedDisplayName
                          : displayName
                      }
                      onChange={(e) => setDisplayName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="web-tagline"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Tagline
                      </label>
                      {sharedTagline ? (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                          <input
                            type="checkbox"
                            disabled={!canWrite}
                            checked={!overrideTagline}
                            onChange={(e) => {
                              const inherit = e.target.checked;
                              setOverrideTagline(!inherit);
                              if (inherit) {
                                setTagline(sharedTagline);
                              }
                            }}
                            className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                          />
                          Use Business Profile default
                        </label>
                      ) : null}
                    </div>
                    <Input
                      id="web-tagline"
                      disabled={
                        !canWrite ||
                        (Boolean(sharedTagline) && !overrideTagline)
                      }
                      value={
                        Boolean(sharedTagline) && !overrideTagline
                          ? sharedTagline
                          : tagline
                      }
                      onChange={(e) => setTagline(e.target.value)}
                      placeholder="Strength, conditioning, and coached group training"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="web-description"
                      className="text-xs font-semibold text-slate-700"
                    >
                      About Description
                    </label>
                    <Textarea
                      id="web-description"
                      disabled={!canWrite}
                      rows={4}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Introduce your training philosophy, equipment, and member community."
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="web-primary-color"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Primary Header Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="web-primary-color"
                          type="color"
                          disabled={!canWrite}
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200 p-1"
                        />
                        <Input
                          aria-label="Primary header color hex code"
                          disabled={!canWrite}
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="web-accent-color"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Accent &amp; Button Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="web-accent-color"
                          type="color"
                          disabled={!canWrite}
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200 p-1"
                        />
                        <Input
                          aria-label="Accent and button color hex code"
                          disabled={!canWrite}
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>
                  {(() => {
                    const whiteContrast = getContrastRatio(
                      accentColor,
                      '#ffffff'
                    );
                    const autoText = getReadableContrastText(accentColor);
                    const autoContrast = getContrastRatio(
                      accentColor,
                      autoText
                    );
                    if (whiteContrast !== null && whiteContrast < 4.5) {
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                          <span>
                            Light accent color detected (
                            {whiteContrast.toFixed(1)}
                            :1 with white). Your live site automatically uses
                            high-contrast{' '}
                            <strong>
                              {autoText === '#ffffff' ? 'white' : 'dark'}
                            </strong>{' '}
                            button text ({autoContrast?.toFixed(1) ?? '7.0'}:1
                            WCAG AA).
                          </span>
                          <span
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: accentColor,
                              color: autoText,
                            }}
                          >
                            Button Preview
                          </span>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  <div className="space-y-3 border-t border-slate-200 pt-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-700">
                        Key Highlights (up to 6)
                      </p>
                      {canWrite && highlights.length < 6 ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setHighlights((prev) => [
                              ...prev,
                              { title: '', description: '' },
                            ])
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Highlight
                        </Button>
                      ) : null}
                    </div>
                    {highlights.map((item, idx) => (
                      <div
                        key={idx}
                        className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-12"
                      >
                        <div className="sm:col-span-4">
                          <Input
                            aria-label={`Highlight ${idx + 1} title`}
                            disabled={!canWrite}
                            value={item.title}
                            onChange={(e) =>
                              setHighlights((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, title: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="Title"
                          />
                        </div>
                        <div className="sm:col-span-7">
                          <Input
                            aria-label={`Highlight ${idx + 1} description`}
                            disabled={!canWrite}
                            value={item.description}
                            onChange={(e) =>
                              setHighlights((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, description: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="Short description"
                          />
                        </div>
                        <div className="flex items-center justify-end sm:col-span-1">
                          {canWrite ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label="Remove highlight"
                              onClick={() =>
                                setHighlights((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3 border-t border-slate-200 pt-4">
                    <p className="text-xs font-semibold text-slate-700">
                      SEO &amp; Custom Domain Readiness
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="web-meta-title"
                          className="text-xs font-medium text-slate-600"
                        >
                          SEO Meta Title
                        </label>
                        <Input
                          id="web-meta-title"
                          disabled={!canWrite}
                          value={metaTitle}
                          onChange={(e) => setMetaTitle(e.target.value)}
                          placeholder={displayName}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="web-custom-domain"
                          className="text-xs font-medium text-slate-600"
                        >
                          Reserved Custom Domain (optional)
                        </label>
                        <Input
                          id="web-custom-domain"
                          disabled={!canWrite}
                          value={customDomain}
                          onChange={(e) => setCustomDomain(e.target.value)}
                          placeholder="www.yourgym.com"
                        />
                      </div>
                    </div>
                    {data.config.customDomain ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-800">
                              Domain Ownership Verification
                            </span>
                            <Badge
                              tone={
                                data.config.customDomainVerification.status ===
                                'verified'
                                  ? 'success'
                                  : 'warning'
                              }
                            >
                              {data.config.customDomainVerification.status ===
                              'verified'
                                ? 'Verified'
                                : 'Pending DNS TXT'}
                            </Badge>
                          </div>
                          {canWrite ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={verifyDomainMutation.isPending}
                              onClick={() => verifyDomainMutation.mutate()}
                            >
                              {verifyDomainMutation.isPending
                                ? 'Checking DNS…'
                                : 'Verify Domain'}
                            </Button>
                          ) : null}
                        </div>
                        {data.config.customDomainVerification.txtHost &&
                        data.config.customDomainVerification.txtValue ? (
                          <div className="mt-2.5 grid gap-1.5 text-slate-600">
                            <p>
                              Add a DNS{' '}
                              <span className="font-semibold">TXT</span> record
                              before activating{' '}
                              <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900">
                                {data.config.customDomain}
                              </code>
                              :
                            </p>
                            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[11px] text-slate-800">
                              <div>
                                <span className="text-slate-500">Host: </span>
                                {data.config.customDomainVerification.txtHost}
                              </div>
                              <div className="mt-1 break-all">
                                <span className="text-slate-500">Value: </span>
                                {data.config.customDomainVerification.txtValue}
                              </div>
                            </div>
                          </div>
                        ) : null}
                        {data.config.customDomainVerification.lastError ? (
                          <p className="mt-2 text-amber-700">
                            Last check:{' '}
                            {data.config.customDomainVerification.lastError}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="web-meta-desc"
                        className="text-xs font-medium text-slate-600"
                      >
                        SEO Meta Description
                      </label>
                      <Textarea
                        id="web-meta-desc"
                        disabled={!canWrite}
                        rows={2}
                        value={metaDescription}
                        onChange={(e) => setMetaDescription(e.target.value)}
                        placeholder="Short search summary for Google and social sharing."
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle>Brand Images</CardTitle>
                  <CardDescription>
                    Upload JPEG, PNG, or WebP images (max 5 MiB). Served
                    publicly only when your website is published.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <WebsiteMediaSlotCard
                    tenantId={tenantId}
                    slot="logo"
                    title="Brand Logo"
                    helperText="Square logo shown in the website header."
                    hasAsset={Boolean(data.config.branding.mediaSlots.logo)}
                    assetVersion={
                      data.config.branding.mediaSlotVersions.logo ?? null
                    }
                    canWrite={canWrite}
                    onChanged={() => {
                      void queryClient.invalidateQueries({
                        queryKey: tenantQueryKeys(tenantId).website(),
                      });
                      void queryClient.invalidateQueries({
                        queryKey: tenantQueryKeys(tenantId).websitePreview(),
                      });
                    }}
                  />
                  <WebsiteMediaSlotCard
                    tenantId={tenantId}
                    slot="hero"
                    title="Hero Banner Photo"
                    helperText="Full-width hero photograph behind your headline."
                    hasAsset={Boolean(data.config.branding.mediaSlots.hero)}
                    assetVersion={
                      data.config.branding.mediaSlotVersions.hero ?? null
                    }
                    canWrite={canWrite}
                    onChanged={() => {
                      void queryClient.invalidateQueries({
                        queryKey: tenantQueryKeys(tenantId).website(),
                      });
                      void queryClient.invalidateQueries({
                        queryKey: tenantQueryKeys(tenantId).websitePreview(),
                      });
                    }}
                  />
                  <div className="space-y-3 border-t border-slate-200 pt-4">
                    <div>
                      <p className="text-xs font-semibold text-slate-700">
                        Facility Gallery &amp; Display Order
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Upload up to 3 facility photos, reorder them with the
                        arrows, then save draft &amp; publish.
                      </p>
                    </div>
                    {galleryOrder.map((slot, index) => (
                      <WebsiteMediaSlotCard
                        key={slot}
                        tenantId={tenantId}
                        slot={slot}
                        title={GALLERY_SLOT_LABELS[slot]}
                        positionLabel={`#${index + 1}`}
                        helperText="Shown in your public spaces gallery in this order."
                        hasAsset={Boolean(
                          data.config.branding.mediaSlots[slot]
                        )}
                        assetVersion={
                          data.config.branding.mediaSlotVersions[slot] ?? null
                        }
                        canWrite={canWrite}
                        onMovePrev={
                          index > 0
                            ? () =>
                                setGalleryOrder((prev) => {
                                  const next = [...prev];
                                  const tmp = next[index - 1]!;
                                  next[index - 1] = next[index]!;
                                  next[index] = tmp;
                                  return next;
                                })
                            : undefined
                        }
                        onMoveNext={
                          index < galleryOrder.length - 1
                            ? () =>
                                setGalleryOrder((prev) => {
                                  const next = [...prev];
                                  const tmp = next[index + 1]!;
                                  next[index + 1] = next[index]!;
                                  next[index] = tmp;
                                  return next;
                                })
                            : undefined
                        }
                        onChanged={() => {
                          void queryClient.invalidateQueries({
                            queryKey: tenantQueryKeys(tenantId).website(),
                          });
                          void queryClient.invalidateQueries({
                            queryKey:
                              tenantQueryKeys(tenantId).websitePreview(),
                          });
                        }}
                      />
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {activeTab === 'visibility' ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Explicit Public Visibility Controls</CardTitle>
                  <CardDescription>
                    Choose exactly which categories of business information are
                    visible to the public.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {(
                    [
                      {
                        label: 'Show branch locations section',
                        checked: showBranches,
                        set: setShowBranches,
                      },
                      {
                        label: 'Show branch phone numbers',
                        checked: showBranchPhone,
                        set: setShowBranchPhone,
                      },
                      {
                        label: 'Show branch business hours',
                        checked: showBranchHours,
                        set: setShowBranchHours,
                      },
                      {
                        label: 'Show membership plan pricing publicly',
                        checked: showPricing,
                        set: setShowPricing,
                      },
                      {
                        label: 'Enable public website inquiry form',
                        checked: showInquiryForm,
                        set: setShowInquiryForm,
                      },
                    ] as const
                  ).map((toggle) => (
                    <label
                      key={toggle.label}
                      className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"
                    >
                      <span className="font-medium text-slate-800">
                        {toggle.label}
                      </span>
                      <input
                        type="checkbox"
                        disabled={!canWrite}
                        checked={toggle.checked}
                        onChange={(e) => toggle.set(e.target.checked)}
                        className="h-4 w-4 accent-slate-900"
                      />
                    </label>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Public Contact Information</CardTitle>
                  <CardDescription>
                    Each contact channel must be explicitly enabled to appear on
                    your public website.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>Show Public Phone</span>
                      <input
                        type="checkbox"
                        disabled={!canWrite}
                        checked={showPhone}
                        onChange={(e) => setShowPhone(e.target.checked)}
                        className="h-4 w-4 accent-slate-900"
                      />
                    </label>
                    {sharedSupportPhone ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                        <input
                          type="checkbox"
                          disabled={!canWrite}
                          checked={!overridePhone}
                          onChange={(e) => {
                            const inherit = e.target.checked;
                            setOverridePhone(!inherit);
                            if (inherit) {
                              setPhone(sharedSupportPhone);
                            }
                          }}
                          className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                        />
                        Use Business Profile phone ({sharedSupportPhone})
                      </label>
                    ) : null}
                    <Input
                      aria-label="Public phone number"
                      disabled={
                        !canWrite ||
                        (Boolean(sharedSupportPhone) && !overridePhone)
                      }
                      value={
                        Boolean(sharedSupportPhone) && !overridePhone
                          ? sharedSupportPhone
                          : phone
                      }
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+971 4 555 0100"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>Show Public WhatsApp</span>
                      <input
                        type="checkbox"
                        disabled={!canWrite}
                        checked={showWhatsapp}
                        onChange={(e) => setShowWhatsapp(e.target.checked)}
                        className="h-4 w-4 accent-slate-900"
                      />
                    </label>
                    <Input
                      aria-label="Public WhatsApp number"
                      disabled={!canWrite}
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      placeholder="+971 50 555 0100"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>Show Public Email</span>
                      <input
                        type="checkbox"
                        disabled={!canWrite}
                        checked={showEmail}
                        onChange={(e) => setShowEmail(e.target.checked)}
                        className="h-4 w-4 accent-slate-900"
                      />
                    </label>
                    <Input
                      aria-label="Public email address"
                      type="email"
                      disabled={!canWrite}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="hello@yourgym.com"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>Show Public Address</span>
                      <input
                        type="checkbox"
                        disabled={!canWrite}
                        checked={showAddress}
                        onChange={(e) => setShowAddress(e.target.checked)}
                        className="h-4 w-4 accent-slate-900"
                      />
                    </label>
                    <Input
                      aria-label="Public business address"
                      disabled={!canWrite}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street address, city"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="web-cta-label"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Inquiry Call-to-Action Button Label
                    </label>
                    <Input
                      id="web-cta-label"
                      disabled={!canWrite}
                      value={inquiryCtaLabel}
                      onChange={(e) => setInquiryCtaLabel(e.target.value)}
                      placeholder="Request Information"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {activeTab === 'branches' ? (
            <div className="space-y-4">
              {data.branches
                .filter((b) => b.status === 'active')
                .map((branch) => {
                  const draft = branchDrafts[branch.branchId] ?? {
                    visible: true,
                    publicDescription: '',
                    businessHours: '',
                    publicPhone: branch.phone ?? '',
                    publicAddress: branch.location ?? '',
                    mapUrl: '',
                  };

                  return (
                    <Card key={branch.branchId}>
                      <CardHeader className="flex-row items-center justify-between gap-4">
                        <div>
                          <CardTitle>{branch.name}</CardTitle>
                          <CardDescription>{branch.location}</CardDescription>
                        </div>
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            disabled={!canWrite}
                            checked={draft.visible}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  visible: e.target.checked,
                                },
                              }))
                            }
                            className="h-4 w-4 accent-slate-900"
                          />
                          Show on website
                        </label>
                      </CardHeader>
                      <CardContent className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-slate-600">
                            Business Hours
                          </label>
                          <Input
                            disabled={!canWrite}
                            value={draft.businessHours}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  businessHours: e.target.value,
                                },
                              }))
                            }
                            placeholder="Mon–Sat 6:00 AM – 10:00 PM · Sun 8:00 AM – 8:00 PM"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-slate-600">
                            Public Phone
                          </label>
                          <Input
                            disabled={!canWrite}
                            value={draft.publicPhone}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  publicPhone: e.target.value,
                                },
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-slate-600">
                            Public Address
                          </label>
                          <Input
                            disabled={!canWrite}
                            value={draft.publicAddress}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  publicAddress: e.target.value,
                                },
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-slate-600">
                            Google Maps URL (https://)
                          </label>
                          <Input
                            disabled={!canWrite}
                            value={draft.mapUrl}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  mapUrl: e.target.value,
                                },
                              }))
                            }
                            placeholder="https://maps.google.com/?q=..."
                          />
                        </div>
                        <div className="space-y-1.5 sm:col-span-2">
                          <label className="text-xs font-medium text-slate-600">
                            Public Branch Description
                          </label>
                          <Textarea
                            disabled={!canWrite}
                            rows={2}
                            value={draft.publicDescription}
                            onChange={(e) =>
                              setBranchDrafts((prev) => ({
                                ...prev,
                                [branch.branchId]: {
                                  ...draft,
                                  publicDescription: e.target.value,
                                },
                              }))
                            }
                            placeholder="Parking availability, specialized studios, or branch highlights."
                          />
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
            </div>
          ) : null}

          {activeTab === 'gym' && hasGymProduct ? (
            <Card>
              <CardHeader>
                <CardTitle>Gym Plans, Facilities &amp; Services</CardTitle>
                <CardDescription>
                  Product-specific public showcase powered by your active Gym
                  membership plans.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-800">
                    <span>Display active gym membership plans</span>
                    <input
                      type="checkbox"
                      disabled={!canWrite}
                      checked={gymDraft.showPlans}
                      onChange={(e) =>
                        setGymDraft((prev) => ({
                          ...prev,
                          showPlans: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-slate-900"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-800">
                    <span>Display plan prices on public cards</span>
                    <input
                      type="checkbox"
                      disabled={!canWrite}
                      checked={gymDraft.showPrices}
                      onChange={(e) =>
                        setGymDraft((prev) => ({
                          ...prev,
                          showPrices: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-slate-900"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="gym-web-headline"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Facilities Section Headline
                  </label>
                  <Input
                    id="gym-web-headline"
                    disabled={!canWrite}
                    value={gymDraft.headline}
                    onChange={(e) =>
                      setGymDraft((prev) => ({
                        ...prev,
                        headline: e.target.value,
                      }))
                    }
                    placeholder="Competition-grade strength zones & coached classes"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gym-web-facilities"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Facilities (one per line)
                    </label>
                    <Textarea
                      id="gym-web-facilities"
                      disabled={!canWrite}
                      rows={6}
                      value={gymDraft.facilitiesText}
                      onChange={(e) =>
                        setGymDraft((prev) => ({
                          ...prev,
                          facilitiesText: e.target.value,
                        }))
                      }
                      placeholder={
                        'Olympic Lifting Platforms\nFunctional Turf Zone\nCardio Deck\nRecovery & Sauna'
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gym-web-services"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Services &amp; Programs (one per line)
                    </label>
                    <Textarea
                      id="gym-web-services"
                      disabled={!canWrite}
                      rows={6}
                      value={gymDraft.servicesText}
                      onChange={(e) =>
                        setGymDraft((prev) => ({
                          ...prev,
                          servicesText: e.target.value,
                        }))
                      }
                      placeholder={
                        '1-on-1 Personal Training\nStrength & Conditioning Classes\nBody Composition Scans\nNutrition Coaching'
                      }
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : null}

      <WebsitePreviewDialog
        tenantId={tenantId}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
      />
    </div>
  );
}
