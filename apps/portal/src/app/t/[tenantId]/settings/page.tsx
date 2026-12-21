'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Dumbbell, Globe, Settings } from 'lucide-react';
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

const COMMON_CURRENCIES = ['INR', 'USD', 'AED', 'GBP', 'EUR', 'SGD', 'SAR', 'AUD', 'CAD'];

export default function TenantSettingsPage() {
  const { apiClient } = useAuth();
  const { tenantId } = useTenantWorkspace();
  const { can } = useTenantPermissions();
  const queryClient = useQueryClient();
  const keys = React.useMemo(() => tenantQueryKeys(tenantId), [tenantId]);

  const overviewQuery = useQuery({
    queryKey: keys.overview(),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
        })
      ),
  });

  const businessQuery = useQuery({
    queryKey: keys.businessSettings(),
    enabled: can('tenant:settings:read'),
    queryFn: async () =>
      unwrapApiResponse(
        await apiClient.GET('/v1/tenants/{tenantId}/business/settings', {
          params: { path: { tenantId } },
        })
      ),
  });

  const gymQuery = useQuery({
    queryKey: keys.gymSettings(),
    enabled: can('gym:settings:read'),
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
    enabled: can('tenant:notifications:read'),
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
  const [generalSaved, setGeneralSaved] = React.useState(false);

  const [brandTagline, setBrandTagline] = React.useState('');
  const [supportPhone, setSupportPhone] = React.useState('');
  const [supportWebsite, setSupportWebsite] = React.useState('');
  const [businessSaved, setBusinessSaved] = React.useState(false);

  const [receiptPrefix, setReceiptPrefix] = React.useState('');
  const [receiptFooter, setReceiptFooter] = React.useState('');
  const [remindersEnabled, setRemindersEnabled] = React.useState(true);
  const [selectedOffsets, setSelectedOffsets] = React.useState<number[]>([
    -7, -3, 0, 3,
  ]);
  const [gymAutoDispatch, setGymAutoDispatch] = React.useState(false);
  const [gymSaved, setGymSaved] = React.useState(false);

  const [whatsappManualEnabled, setWhatsappManualEnabled] =
    React.useState(true);
  const [whatsappAutomatedEnabled, setWhatsappAutomatedEnabled] =
    React.useState(false);
  const [defaultSenderName, setDefaultSenderName] = React.useState('');
  const [shareTtlMinutes, setShareTtlMinutes] = React.useState('60');
  const [maxRetries, setMaxRetries] = React.useState('3');
  const [notifSaved, setNotifSaved] = React.useState(false);

  React.useEffect(() => {
    const s = overviewQuery.data?.settings;
    if (s) {
      setDisplayName(s.displayName);
      setTimezone(s.timezone);
      setCurrency(s.currency);
      setLocale(s.locale);
      setDefaultCountryCallingCode(s.defaultCountryCallingCode ?? '');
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

  const saveGeneralMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}', {
          params: { path: { tenantId } },
          body: {
            displayName: displayName.trim(),
            timezone: timezone.trim(),
            currency: currency.trim().toUpperCase(),
            locale: locale.trim(),
            defaultCountryCallingCode: defaultCountryCallingCode.trim() || null,
          },
        })
      ),
    onSuccess: async () => {
      setGeneralSaved(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.overview() }),
        queryClient.invalidateQueries({ queryKey: keys.context() }),
      ]);
    },
  });

  const saveBusinessMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/business/settings', {
          params: { path: { tenantId } },
          body: {
            brandTagline: brandTagline.trim() || null,
            supportPhone: supportPhone.trim() || null,
            supportWebsite: supportWebsite.trim() || null,
          },
        })
      ),
    onSuccess: async () => {
      setBusinessSaved(true);
      await queryClient.invalidateQueries({
        queryKey: keys.businessSettings(),
      });
    },
  });

  const saveGymMutation = useMutation({
    mutationFn: async () => {
      const sortedOffsets = [...selectedOffsets].sort((a, b) => a - b);
      return unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/gym/settings', {
          params: { path: { tenantId } },
          body: {
            receipt: {
              prefix: receiptPrefix.trim().toUpperCase(),
              footerNote: receiptFooter.trim() || null,
            },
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
    },
    onSuccess: async () => {
      setGymSaved(true);
      await queryClient.invalidateQueries({ queryKey: keys.gymSettings() });
    },
  });

  const saveNotificationsMutation = useMutation({
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/notifications/settings', {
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
        })
      ),
    onSuccess: async () => {
      setNotifSaved(true);
      await queryClient.invalidateQueries({
        queryKey: keys.notificationSettings(),
      });
    },
  });

  function toggleReminderOffset(value: number) {
    setSelectedOffsets((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
          Business &amp; Gym Settings
        </h1>
        <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
          Configure business defaults, phone country code, contact details,
          receipts, and renewal reminder schedules.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[var(--brand-primary)]" />
              Business Defaults
            </CardTitle>
            <CardDescription>
              Default workspace name, timezone, currency, locale, and phone
              country code inherited by branches
            </CardDescription>
          </CardHeader>
          <CardContent>
            {overviewQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setGeneralSaved(false);
                  saveGeneralMutation.mutate();
                }}
                className="space-y-3"
              >
                {saveGeneralMutation.isError ? (
                  <ErrorAlert
                    message={saveGeneralMutation.error.message}
                    code={
                      saveGeneralMutation.error instanceof ApiClientError
                        ? saveGeneralMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {generalSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Business defaults saved.
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  <Label htmlFor="set-display-name">Business Name</Label>
                  <Input
                    id="set-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={!can('tenant:settings:write')}
                    required
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="set-tz">Timezone</Label>
                    <Input
                      id="set-tz"
                      list="settings-tz-list"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      disabled={!can('tenant:settings:write')}
                      required
                    />
                    <datalist id="settings-tz-list">
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz} value={tz} />
                      ))}
                    </datalist>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="set-currency">Currency</Label>
                    <Input
                      id="set-currency"
                      list="settings-currency-list"
                      value={currency}
                      maxLength={3}
                      onChange={(e) =>
                        setCurrency(e.target.value.toUpperCase())
                      }
                      disabled={!can('tenant:settings:write')}
                      required
                    />
                    <datalist id="settings-currency-list">
                      {COMMON_CURRENCIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="set-locale">Locale</Label>
                    <Input
                      id="set-locale"
                      value={locale}
                      onChange={(e) => setLocale(e.target.value)}
                      disabled={!can('tenant:settings:write')}
                      required
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="set-calling-code">
                    Default Phone Country Code
                  </Label>
                  <Select
                    id="set-calling-code"
                    value={defaultCountryCallingCode}
                    onChange={(e) =>
                      setDefaultCountryCallingCode(e.target.value)
                    }
                    disabled={!can('tenant:settings:write')}
                  >
                    <option value="">
                      Not set (staff choose country code when entering local
                      numbers)
                    </option>
                    {COUNTRY_CALLING_CODES.map((c) => (
                      <option key={`${c.country}-${c.code}`} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Used when entering local member phone numbers. International
                    numbers starting with + are always preserved as entered.
                  </p>
                </div>
                {can('tenant:settings:write') ? (
                  <div className="pt-1">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveGeneralMutation.isPending}
                    >
                      {saveGeneralMutation.isPending
                        ? 'Saving…'
                        : 'Save defaults'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-[var(--brand-primary)]" />
              Business Identity
            </CardTitle>
            <CardDescription>
              Customer-facing tagline, support phone, and public website URL
            </CardDescription>
          </CardHeader>
          <CardContent>
            {businessQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setBusinessSaved(false);
                  saveBusinessMutation.mutate();
                }}
                className="space-y-3"
              >
                {saveBusinessMutation.isError ? (
                  <ErrorAlert
                    message={saveBusinessMutation.error.message}
                    code={
                      saveBusinessMutation.error instanceof ApiClientError
                        ? saveBusinessMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {businessSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Business settings saved.
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  <Label htmlFor="biz-tagline">Brand Tagline</Label>
                  <Input
                    id="biz-tagline"
                    value={brandTagline}
                    onChange={(e) => setBrandTagline(e.target.value)}
                    placeholder="Strength & conditioning studio"
                    disabled={!can('tenant:settings:write')}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="biz-phone">Support Phone</Label>
                  <Input
                    id="biz-phone"
                    value={supportPhone}
                    onChange={(e) => setSupportPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    disabled={!can('tenant:settings:write')}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="biz-web">Support Website</Label>
                  <Input
                    id="biz-web"
                    type="url"
                    value={supportWebsite}
                    onChange={(e) => setSupportWebsite(e.target.value)}
                    placeholder="https://example.com"
                    disabled={!can('tenant:settings:write')}
                  />
                </div>
                {can('tenant:settings:write') ? (
                  <div className="pt-1">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveBusinessMutation.isPending}
                    >
                      {saveBusinessMutation.isPending
                        ? 'Saving…'
                        : 'Save business settings'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Dumbbell className="h-4 w-4 text-[var(--brand-primary)]" />
              Gym Receipts &amp; Renewal Reminders
            </CardTitle>
            <CardDescription>
              Receipt numbering prefix, footer notes, and automatic renewal
              reminder days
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
                  setGymSaved(false);
                  saveGymMutation.mutate();
                }}
                className="space-y-4"
              >
                {saveGymMutation.isError ? (
                  <ErrorAlert
                    message={saveGymMutation.error.message}
                    code={
                      saveGymMutation.error instanceof ApiClientError
                        ? saveGymMutation.error.code
                        : undefined
                    }
                  />
                ) : null}
                {gymSaved ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Gym settings saved.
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
                      placeholder="GYM"
                      disabled={!can('gym:settings:write')}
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
                      disabled={!can('gym:settings:write')}
                    />
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-canvas)]/70 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[var(--ink-primary)]">
                        Renewal Reminder Schedule
                      </p>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        Choose when members appear in your renewal reminders
                        queue relative to their membership end date.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                      <input
                        type="checkbox"
                        checked={remindersEnabled}
                        onChange={(e) => setRemindersEnabled(e.target.checked)}
                        disabled={!can('gym:settings:write')}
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
                          disabled={!can('gym:settings:write')}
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
                      disabled={!can('gym:settings:write')}
                      className="h-3.5 w-3.5 rounded accent-[var(--brand-primary)]"
                    />
                    Allow scheduled renewal dispatch
                  </label>
                </div>

                {can('gym:settings:write') ? (
                  <div className="pt-1">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveGymMutation.isPending}
                    >
                      {saveGymMutation.isPending
                        ? 'Saving…'
                        : 'Save gym settings'}
                    </Button>
                  </div>
                ) : null}
              </form>
            )}
          </CardContent>
        </Card>

        {can('tenant:notifications:read') ? (
          <Card className="lg:col-span-2">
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
                Control staff-initiated WhatsApp sharing, scheduled dispatch
                retries, and PDF share link expiration
              </CardDescription>
            </CardHeader>
            <CardContent>
              {notificationsQuery.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : notificationsQuery.isError ? (
                <ErrorAlert message={notificationsQuery.error.message} />
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setNotifSaved(false);
                    saveNotificationsMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  {saveNotificationsMutation.isError ? (
                    <ErrorAlert
                      message={saveNotificationsMutation.error.message}
                      code={
                        saveNotificationsMutation.error instanceof
                        ApiClientError
                          ? saveNotificationsMutation.error.code
                          : undefined
                      }
                    />
                  ) : null}
                  {notifSaved ? (
                    <p className="text-xs font-medium text-emerald-700">
                      Notification settings saved.
                    </p>
                  ) : null}

                  <div className="flex flex-wrap gap-6">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                      <input
                        type="checkbox"
                        checked={whatsappManualEnabled}
                        onChange={(e) =>
                          setWhatsappManualEnabled(e.target.checked)
                        }
                        disabled={!can('tenant:settings:write')}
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
                        disabled={!can('tenant:settings:write')}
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
                        disabled={!can('tenant:settings:write')}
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
                        disabled={!can('tenant:settings:write')}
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
                        disabled={!can('tenant:settings:write')}
                      />
                    </div>
                  </div>

                  {can('tenant:settings:write') ? (
                    <div>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={saveNotificationsMutation.isPending}
                      >
                        {saveNotificationsMutation.isPending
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
      </div>
    </div>
  );
}
