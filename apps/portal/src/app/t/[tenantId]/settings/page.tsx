'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dumbbell, Globe, Settings } from 'lucide-react';
import {
  ApiClientError,
  tenantQueryKeys,
  unwrapApiResponse,
} from '@saas/api-client';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorAlert,
  Input,
  Label,
  Skeleton,
} from '@saas/ui';
import { useTenantPermissions } from '@/hooks/use-tenant-permissions';
import { useAuth } from '@/providers/auth-provider';
import { useTenantWorkspace } from '@/providers/tenant-workspace-provider';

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

  const [displayName, setDisplayName] = React.useState('');
  const [timezone, setTimezone] = React.useState('');
  const [currency, setCurrency] = React.useState('');
  const [locale, setLocale] = React.useState('');
  const [generalSaved, setGeneralSaved] = React.useState(false);

  const [brandTagline, setBrandTagline] = React.useState('');
  const [supportPhone, setSupportPhone] = React.useState('');
  const [supportWebsite, setSupportWebsite] = React.useState('');
  const [businessSaved, setBusinessSaved] = React.useState(false);

  const [receiptPrefix, setReceiptPrefix] = React.useState('');
  const [receiptFooter, setReceiptFooter] = React.useState('');
  const [gymSaved, setGymSaved] = React.useState(false);

  React.useEffect(() => {
    const s = overviewQuery.data?.settings;
    if (s) {
      setDisplayName(s.displayName);
      setTimezone(s.timezone);
      setCurrency(s.currency);
      setLocale(s.locale);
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
    }
  }, [gymQuery.data]);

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
          },
        })
      ),
    onSuccess: async () => {
      setGeneralSaved(true);
      await queryClient.invalidateQueries({ queryKey: keys.overview() });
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
    mutationFn: async () =>
      unwrapApiResponse(
        await apiClient.PATCH('/v1/tenants/{tenantId}/gym/settings', {
          params: { path: { tenantId } },
          body: {
            receipt: {
              prefix: receiptPrefix.trim().toUpperCase(),
              footerNote: receiptFooter.trim() || null,
            },
          },
        })
      ),
    onSuccess: async () => {
      setGymSaved(true);
      await queryClient.invalidateQueries({ queryKey: keys.gymSettings() });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
          Business & Gym Settings
        </h1>
        <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
          Configure tenant defaults, business contact identity, and gym receipt
          preferences.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[var(--brand-primary)]" />
              Tenant Defaults
            </CardTitle>
            <CardDescription>
              Default display name, timezone, currency, and locale inherited by
              new branches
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
                    Tenant defaults saved.
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  <Label htmlFor="set-display-name">Display Name</Label>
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
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      disabled={!can('tenant:settings:write')}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="set-currency">Currency</Label>
                    <Input
                      id="set-currency"
                      value={currency}
                      maxLength={3}
                      onChange={(e) =>
                        setCurrency(e.target.value.toUpperCase())
                      }
                      disabled={!can('tenant:settings:write')}
                      required
                    />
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
                    placeholder="+971 4 555 0100"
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
              Gym Product Settings
            </CardTitle>
            <CardDescription>
              Receipt numbering prefix and footer notes for gym memberships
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
                className="space-y-3"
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
                      Receipt Prefix (2–8 uppercase chars)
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
      </div>
    </div>
  );
}
