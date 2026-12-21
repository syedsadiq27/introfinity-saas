'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Building2, Receipt } from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Badge,
  Button,
  COUNTRY_CALLING_CODES,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorAlert,
  Input,
  Label,
  Select,
  Skeleton,
} from '@saas/ui';
import { SettingsSectionNav } from '@/components/settings/SettingsSectionNav';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

const REMINDER_OFFSET_OPTIONS = [
  { value: -14, label: '14 days before' },
  { value: -7, label: '7 days before' },
  { value: -3, label: '3 days before' },
  { value: -1, label: '1 day before' },
  { value: 0, label: 'Expiry day' },
  { value: 3, label: '3 days after' },
  { value: 7, label: '7 days after' },
];

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

const COMMON_CURRENCIES = [
  'INR',
  'USD',
  'AED',
  'GBP',
  'EUR',
  'SGD',
  'SAR',
  'AUD',
  'CAD',
];

type ActiveSettingsView = 'profile' | 'notifications' | 'billing';

function parseSettingsView(raw: string | null): ActiveSettingsView {
  if (raw === 'notifications' || raw === 'billing') {
    return raw;
  }
  return 'profile';
}

export default function TenantSettingsPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can, enabledProducts } = useTenantPermissions();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const hasGym = enabledProducts.includes('gym');
  const canReadSettings = can('tenant:settings:read');
  const canWriteSettings = can('tenant:settings:write');
  const canReadGymSettings = hasGym && can('gym:settings:read');
  const canWriteGymSettings = hasGym && can('gym:settings:write');
  const canReadNotifications = can('tenant:notifications:read');

  const requestedView = parseSettingsView(searchParams.get('section'));
  const activeView: ActiveSettingsView =
    requestedView === 'notifications' &&
    (canReadNotifications || canReadGymSettings)
      ? 'notifications'
      : requestedView === 'billing' && canReadGymSettings
        ? 'billing'
        : canReadSettings
          ? 'profile'
          : canReadNotifications || canReadGymSettings
            ? 'notifications'
            : 'profile';

  const overviewQuery = useQuery({
    queryKey: keys.overview(),
    enabled: canReadSettings,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const businessQuery = useQuery({
    queryKey: keys.businessSettings(),
    enabled: canReadSettings,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/business/settings', {
          params: { path: { tenantId } },
        })
      ),
  });

  const gymQuery = useQuery({
    queryKey: keys.gymSettings(),
    enabled: canReadGymSettings,
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/gym/settings', {
          params: { path: { tenantId } },
        })
      ),
  });

  const notificationsQuery = useQuery({
    queryKey: keys.notificationSettings(),
    enabled: canReadNotifications,
    retry: false,
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/notifications/settings', {
          params: { path: { tenantId } },
        })
      ),
  });

  const [displayName, setDisplayName] = React.useState('');
  const [timezone, setTimezone] = React.useState('');
  const [currency, setCurrency] = React.useState('');
  const [locale, setLocale] = React.useState('');
  const [defaultCountryCallingCode, setDefaultCountryCallingCode] =
    React.useState('');
  const [brandTagline, setBrandTagline] = React.useState('');
  const [supportPhone, setSupportPhone] = React.useState('');
  const [supportWebsite, setSupportWebsite] = React.useState('');
  const [profileSaved, setProfileSaved] = React.useState(false);

  const [receiptPrefix, setReceiptPrefix] = React.useState('');
  const [receiptFooter, setReceiptFooter] = React.useState('');
  const [billingSaved, setBillingSaved] = React.useState(false);

  const [remindersEnabled, setRemindersEnabled] = React.useState(true);
  const [selectedOffsets, setSelectedOffsets] = React.useState<number[]>([
    -7, -3, 0, 3,
  ]);
  const [gymAutoDispatch, setGymAutoDispatch] = React.useState(false);
  const [whatsappManualEnabled, setWhatsappManualEnabled] =
    React.useState(true);
  const [whatsappAutomatedEnabled, setWhatsappAutomatedEnabled] =
    React.useState(false);
  const [defaultSenderName, setDefaultSenderName] = React.useState('');
  const [shareTtlMinutes, setShareTtlMinutes] = React.useState('60');
  const [maxRetries, setMaxRetries] = React.useState('3');
  const [notificationsSaved, setNotificationsSaved] = React.useState(false);

  React.useEffect(() => {
    const s = overviewQuery.data?.settings;
    const t = overviewQuery.data?.tenant;
    if (s || t) {
      setDisplayName(s?.displayName?.trim() || t?.name || '');
      setTimezone(s?.timezone || 'UTC');
      setCurrency(s?.currency || 'USD');
      setLocale(s?.locale || 'en-US');
      setDefaultCountryCallingCode(s?.defaultCountryCallingCode ?? '');
    }
  }, [overviewQuery.data]);

  React.useEffect(() => {
    const s = businessQuery.data?.settings;
    if (s) {
      setBrandTagline(s.brandTagline ?? '');
      setSupportPhone(s.supportPhone ?? '');
      setSupportWebsite(s.supportWebsite ?? '');
    }
  }, [businessQuery.data]);

  React.useEffect(() => {
    const s = gymQuery.data?.settings;
    if (s) {
      setReceiptPrefix(s.receipt.prefix);
      setReceiptFooter(s.receipt.footerNote ?? '');
      setRemindersEnabled(s.reminders.enabled);
      setSelectedOffsets(
        s.reminders.offsetsDays.length > 0
          ? s.reminders.offsetsDays
          : [-7, -3, 0, 3]
      );
      setGymAutoDispatch(s.reminders.automatedDispatchEnabled);
    }
  }, [gymQuery.data]);

  React.useEffect(() => {
    const s = notificationsQuery.data?.settings;
    if (s) {
      setWhatsappManualEnabled(s.whatsappManualEnabled);
      setWhatsappAutomatedEnabled(s.whatsappAutomatedEnabled);
      setDefaultSenderName(s.defaultSenderName ?? '');
      setShareTtlMinutes(String(s.receiptShareLinkTtlMinutes));
      setMaxRetries(String(s.maxAutomatedRetries));
    }
  }, [notificationsQuery.data]);

  const saveBusinessProfileMutation = useMutation({
    mutationFn: async () => {
      const trimmedName = displayName.trim();
      const trimmedTz = timezone.trim();
      const trimmedCurr = currency.trim().toUpperCase();
      const trimmedLocale = locale.trim();
      const trimmedCallingCode = defaultCountryCallingCode.trim() || null;

      if (!trimmedName || !trimmedTz || !trimmedCurr || !trimmedLocale) {
        throw new Error(
          'Business name, timezone, currency, and locale are required.'
        );
      }

      const existingGeneral = overviewQuery.data?.settings ?? null;
      const fallbackName = overviewQuery.data?.tenant?.name ?? '';
      const initialGeneralName =
        existingGeneral?.displayName?.trim() || fallbackName;
      const initialTz = existingGeneral?.timezone || 'UTC';
      const initialCurr = existingGeneral?.currency || 'USD';
      const initialLocale = existingGeneral?.locale || 'en-US';
      const initialCallingCode =
        existingGeneral?.defaultCountryCallingCode ?? null;

      const workspaceDefaultsChanged =
        trimmedName !== initialGeneralName ||
        trimmedTz !== initialTz ||
        trimmedCurr !== initialCurr ||
        trimmedLocale !== initialLocale ||
        trimmedCallingCode !== initialCallingCode;

      const existingBusiness = businessQuery.data?.settings ?? null;
      const trimmedTagline = brandTagline.trim() || null;
      const trimmedSupportPhone = supportPhone.trim() || null;
      const trimmedSupportWebsite = supportWebsite.trim() || null;

      const businessBrandChanged =
        trimmedTagline !== (existingBusiness?.brandTagline ?? null) ||
        trimmedSupportPhone !== (existingBusiness?.supportPhone ?? null) ||
        trimmedSupportWebsite !== (existingBusiness?.supportWebsite ?? null);

      const shouldPatchGeneral =
        workspaceDefaultsChanged ||
        (Boolean(existingGeneral) && !businessBrandChanged);

      let generalSaved = false;
      if (shouldPatchGeneral) {
        unwrapApiResponse(
          await apiClient.PATCH('/v1/tenants/{tenantId}', {
            params: { path: { tenantId } },
            body: {
              displayName: trimmedName,
              timezone: trimmedTz,
              currency: trimmedCurr,
              locale: trimmedLocale,
              defaultCountryCallingCode: trimmedCallingCode,
            },
          })
        );
        generalSaved = true;
      }

      if (businessBrandChanged || !generalSaved) {
        try {
          unwrapApiResponse(
            await apiClient.PATCH('/v1/tenants/{tenantId}/business/settings', {
              params: { path: { tenantId } },
              body: {
                brandTagline: trimmedTagline,
                supportPhone: trimmedSupportPhone,
                supportWebsite: trimmedSupportWebsite,
              },
            })
          );
        } catch (err) {
          if (generalSaved) {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: keys.overview() }),
              queryClient.invalidateQueries({ queryKey: keys.context() }),
            ]);
            const detail =
              err instanceof Error
                ? err.message
                : 'Unable to save brand identity.';
            throw new Error(
              `Workspace defaults were saved, but brand identity failed: ${detail}`,
              { cause: err }
            );
          }
          throw err;
        }
      }
    },
    onSuccess: async () => {
      setProfileSaved(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.overview() }),
        queryClient.invalidateQueries({ queryKey: keys.context() }),
        queryClient.invalidateQueries({ queryKey: keys.businessSettings() }),
      ]);
    },
  });

  const saveBillingPrefsMutation = useMutation({
    mutationFn: async () => {
      const prefix = receiptPrefix.trim().toUpperCase();
      if (prefix.length < 2 || prefix.length > 8) {
        throw new Error('Receipt prefix must be 2 to 8 uppercase letters.');
      }
      return unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/gym/settings', {
          params: { path: { tenantId } },
          body: {
            receipt: {
              prefix,
              footerNote: receiptFooter.trim() || null,
            },
          },
        })
      );
    },
    onSuccess: async () => {
      setBillingSaved(true);
      await queryClient.invalidateQueries({ queryKey: keys.gymSettings() });
    },
  });

  const saveNotificationsAllMutation = useMutation({
    mutationFn: async () => {
      if (canWriteGymSettings) {
        const sortedOffsets = [...selectedOffsets].sort((a, b) => a - b);
        unwrapApiResponse(
          await apiClient.PATCH('/v1/tenants/{tenantId}/gym/settings', {
            params: { path: { tenantId } },
            body: {
              reminders: {
                enabled: remindersEnabled,
                ...(sortedOffsets.length > 0
                  ? { offsetsDays: sortedOffsets }
                  : {}),
                automatedDispatchEnabled: gymAutoDispatch,
              },
            },
          })
        );
      }

      if (canWriteSettings && canReadNotifications) {
        try {
          unwrapApiResponse(
            await apiClient.PATCH(
              '/v1/tenants/{tenantId}/notifications/settings',
              {
                params: { path: { tenantId } },
                body: {
                  whatsappManualEnabled,
                  whatsappAutomatedEnabled,
                  defaultSenderName: defaultSenderName.trim() || null,
                  receiptShareLinkTtlMinutes: Math.max(
                    15,
                    Math.min(1440, Number.parseInt(shareTtlMinutes, 10) || 60)
                  ),
                  maxAutomatedRetries: Math.max(
                    1,
                    Math.min(5, Number.parseInt(maxRetries, 10) || 3)
                  ),
                },
              }
            )
          );
        } catch (err) {
          await queryClient.invalidateQueries({ queryKey: keys.gymSettings() });
          const detail =
            err instanceof Error
              ? err.message
              : 'Unable to save WhatsApp delivery settings.';
          throw new Error(
            `Reminder schedule was saved, but WhatsApp delivery settings failed: ${detail}`,
            { cause: err }
          );
        }
      }
    },
    onSuccess: async () => {
      setNotificationsSaved(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.gymSettings() }),
        queryClient.invalidateQueries({
          queryKey: keys.notificationSettings(),
        }),
      ]);
    },
  });

  function toggleReminderOffset(value: number) {
    setSelectedOffsets((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
    );
  }

  if (!canReadSettings && !canReadGymSettings && !canReadNotifications) {
    return (
      <ErrorAlert
        title="Access restricted"
        message="You do not have permission to view workspace settings."
      />
    );
  }

  const pageMeta: Record<
    ActiveSettingsView,
    { title: string; description: string }
  > = {
    profile: {
      title: 'Business Profile',
      description:
        'Shared workspace defaults, phone country code, and brand contact details inherited by branches and your website.',
    },
    notifications: {
      title: 'Notifications & Reminders',
      description:
        'Configure renewal reminder intervals, staff WhatsApp sharing, and PDF link expiration.',
    },
    billing: {
      title: 'Billing Preferences',
      description:
        'Customize receipt numbering prefixes and printed footer notes.',
    },
  };

  return (
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
          {pageMeta[activeView].title}
        </h1>
        <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
          {pageMeta[activeView].description}
        </p>
      </div>

      <SettingsSectionNav activeSection={activeView} />

      {activeView === 'profile' ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--brand-primary)]" />
              Business Defaults &amp; Brand Identity
            </CardTitle>
            <CardDescription>
              Saved together as one profile. Your public website inherits your
              business name, tagline, and support phone unless explicitly
              overridden.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {overviewQuery.isLoading || businessQuery.isLoading ? (
              <Skeleton className="h-56 w-full" />
            ) : overviewQuery.isError ? (
              <ErrorAlert message={overviewQuery.error.message} />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setProfileSaved(false);
                  saveBusinessProfileMutation.mutate();
                }}
                className="space-y-6"
              >
                {saveBusinessProfileMutation.isError ? (
                  <ErrorAlert
                    message={saveBusinessProfileMutation.error.message}
                    code={
                      saveBusinessProfileMutation.error instanceof
                      ApiClientError
                        ? saveBusinessProfileMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {profileSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Business profile saved.
                  </p>
                ) : null}

                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="space-y-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      Workspace Defaults
                    </p>
                    <div className="space-y-1.5">
                      <Label htmlFor="settings-display-name">
                        Business Name
                      </Label>
                      <Input
                        id="settings-display-name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        disabled={!canWriteSettings}
                        required
                      />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="settings-timezone">Timezone</Label>
                        <Input
                          id="settings-timezone"
                          list="common-timezones"
                          value={timezone}
                          onChange={(e) => setTimezone(e.target.value)}
                          disabled={!canWriteSettings}
                          required
                        />
                        <datalist id="common-timezones">
                          {COMMON_TIMEZONES.map((tz) => (
                            <option key={tz} value={tz} />
                          ))}
                        </datalist>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="settings-currency">Currency</Label>
                        <Input
                          id="settings-currency"
                          list="common-currencies"
                          value={currency}
                          onChange={(e) =>
                            setCurrency(e.target.value.toUpperCase())
                          }
                          maxLength={3}
                          disabled={!canWriteSettings}
                          required
                        />
                        <datalist id="common-currencies">
                          {COMMON_CURRENCIES.map((c) => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="settings-locale">Locale</Label>
                        <Input
                          id="settings-locale"
                          value={locale}
                          onChange={(e) => setLocale(e.target.value)}
                          disabled={!canWriteSettings}
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="settings-calling-code">
                        Default Phone Country Code
                      </Label>
                      <Select
                        id="settings-calling-code"
                        value={defaultCountryCallingCode}
                        onChange={(e) =>
                          setDefaultCountryCallingCode(e.target.value)
                        }
                        disabled={!canWriteSettings}
                      >
                        <option value="">No default (require +code)</option>
                        {COUNTRY_CALLING_CODES.map((entry) => (
                          <option key={entry.code} value={entry.code}>
                            {entry.label}
                          </option>
                        ))}
                      </Select>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        Applied when entering local member phone numbers.
                        International numbers starting with + are always
                        preserved.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      Shared Brand &amp; Support Contact
                    </p>
                    <div className="space-y-1.5">
                      <Label htmlFor="settings-tagline">Brand Tagline</Label>
                      <Input
                        id="settings-tagline"
                        value={brandTagline}
                        onChange={(e) => setBrandTagline(e.target.value)}
                        placeholder="Strength & conditioning studio"
                        disabled={!canWriteSettings}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="settings-support-phone">
                        Support Phone
                      </Label>
                      <Input
                        id="settings-support-phone"
                        value={supportPhone}
                        onChange={(e) => setSupportPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        disabled={!canWriteSettings}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="settings-support-website">
                        Support Website
                      </Label>
                      <Input
                        id="settings-support-website"
                        value={supportWebsite}
                        onChange={(e) => setSupportWebsite(e.target.value)}
                        placeholder="https://example.com"
                        disabled={!canWriteSettings}
                      />
                    </div>
                  </div>
                </div>

                {canWriteSettings ? (
                  <div className="border-t border-[var(--border-hairline)] pt-4">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveBusinessProfileMutation.isPending}
                    >
                      {saveBusinessProfileMutation.isPending
                        ? 'Saving…'
                        : 'Save business profile'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}

      {activeView === 'notifications' ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-[var(--brand-primary)]" />
                Notifications &amp; WhatsApp Settings
              </CardTitle>
              <Badge tone="warning">
                WhatsApp Business API: Pending Activation
              </Badge>
            </div>
            <CardDescription>
              Manage your renewal reminder schedule, manual WhatsApp sharing,
              and PDF link expiry together.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {gymQuery.isLoading || notificationsQuery.isLoading ? (
              <Skeleton className="h-44 w-full" />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setNotificationsSaved(false);
                  saveNotificationsAllMutation.mutate();
                }}
                className="space-y-6"
              >
                {saveNotificationsAllMutation.isError ? (
                  <ErrorAlert
                    message={saveNotificationsAllMutation.error.message}
                    code={
                      saveNotificationsAllMutation.error instanceof
                      ApiClientError
                        ? saveNotificationsAllMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {notificationsSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Notification settings saved.
                  </p>
                ) : null}

                {canReadGymSettings ? (
                  <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[var(--ink-primary)]">
                          Renewal Reminder Schedule
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          Choose when members appear in your Reminders Queue
                          relative to their membership end date.
                        </p>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                        <input
                          type="checkbox"
                          checked={remindersEnabled}
                          onChange={(e) =>
                            setRemindersEnabled(e.target.checked)
                          }
                          disabled={!canWriteGymSettings}
                          className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                        />
                        Reminders enabled
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {REMINDER_OFFSET_OPTIONS.map((opt) => {
                        const active = selectedOffsets.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={!canWriteGymSettings}
                            onClick={() => toggleReminderOffset(opt.value)}
                            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${
                              active
                                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                                : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-secondary)]">
                      <input
                        type="checkbox"
                        checked={gymAutoDispatch}
                        onChange={(e) => setGymAutoDispatch(e.target.checked)}
                        disabled={!canWriteGymSettings}
                        className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                      />
                      Allow scheduled renewal dispatch
                    </label>
                  </div>
                ) : null}

                {canReadNotifications ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-6">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                        <input
                          type="checkbox"
                          checked={whatsappManualEnabled}
                          onChange={(e) =>
                            setWhatsappManualEnabled(e.target.checked)
                          }
                          disabled={!canWriteSettings}
                          className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                        />
                        Enable manual WhatsApp sharing
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                        <input
                          type="checkbox"
                          checked={whatsappAutomatedEnabled}
                          onChange={(e) =>
                            setWhatsappAutomatedEnabled(e.target.checked)
                          }
                          disabled={!canWriteSettings}
                          className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                        />
                        Enable scheduled delivery simulation (sandbox mode)
                      </label>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="notif-sender">
                          Sender Brand Name Override
                        </Label>
                        <Input
                          id="notif-sender"
                          value={defaultSenderName}
                          onChange={(e) => setDefaultSenderName(e.target.value)}
                          placeholder="Uses business name"
                          disabled={!canWriteSettings}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="notif-ttl">
                          PDF Share Link Expiry (15–1440 min)
                        </Label>
                        <Input
                          id="notif-ttl"
                          type="number"
                          min={15}
                          max={1440}
                          value={shareTtlMinutes}
                          onChange={(e) => setShareTtlMinutes(e.target.value)}
                          disabled={!canWriteSettings}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="notif-retries">
                          Max Automated Retries (1–5)
                        </Label>
                        <Input
                          id="notif-retries"
                          type="number"
                          min={1}
                          max={5}
                          value={maxRetries}
                          onChange={(e) => setMaxRetries(e.target.value)}
                          disabled={!canWriteSettings}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {canWriteSettings || canWriteGymSettings ? (
                  <div className="border-t border-[var(--border-hairline)] pt-4">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveNotificationsAllMutation.isPending}
                    >
                      {saveNotificationsAllMutation.isPending
                        ? 'Saving…'
                        : 'Save notification settings'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}

      {activeView === 'billing' && canReadGymSettings ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-[var(--brand-primary)]" />
              Receipt &amp; Billing Preferences
            </CardTitle>
            <CardDescription>
              Customize the prefix and footer note printed on member payment
              receipts.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {gymQuery.isLoading ? (
              <Skeleton className="h-28 w-full" />
            ) : gymQuery.isError ? (
              <ErrorAlert message={gymQuery.error.message} />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setBillingSaved(false);
                  saveBillingPrefsMutation.mutate();
                }}
                className="space-y-4"
              >
                {saveBillingPrefsMutation.isError ? (
                  <ErrorAlert
                    message={saveBillingPrefsMutation.error.message}
                  />
                ) : null}
                {billingSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Billing preferences saved.
                  </p>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="gym-prefix">
                      Receipt Prefix (2–8 uppercase letters)
                    </Label>
                    <Input
                      id="gym-prefix"
                      value={receiptPrefix}
                      onChange={(e) =>
                        setReceiptPrefix(e.target.value.toUpperCase())
                      }
                      maxLength={8}
                      placeholder="RCP"
                      disabled={!canWriteGymSettings}
                      required
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="gym-footer">Receipt Footer Note</Label>
                    <Input
                      id="gym-footer"
                      value={receiptFooter}
                      onChange={(e) => setReceiptFooter(e.target.value)}
                      placeholder="Thank you for training with us."
                      disabled={!canWriteGymSettings}
                    />
                  </div>
                </div>

                {canWriteGymSettings ? (
                  <div className="pt-1">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveBillingPrefsMutation.isPending}
                    >
                      {saveBillingPrefsMutation.isPending
                        ? 'Saving…'
                        : 'Save billing preferences'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
