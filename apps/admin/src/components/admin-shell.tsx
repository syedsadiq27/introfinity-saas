'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Building2,
  Inbox,
  LayoutDashboard,
  Lock,
  LogOut,
  ScrollText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  AppShell,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  type NavItem,
  type NavSection,
} from '@saas/ui';
import {
  useAdminAuth,
  type PlatformPermissionKey,
} from '@/providers/admin-auth-provider';
import { MfaEnrollmentDialog } from './mfa-enrollment-dialog';
import { ReauthDialog } from './reauth-dialog';

export function AdminShell({
  requiredPermissions,
  children,
}: {
  requiredPermissions?: readonly PlatformPermissionKey[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    authLoading,
    platformMe,
    platformMeLoading,
    platformMeError,
    hasPermission,
    hasAnyPermission,
    openReauthModal,
    openMfaEnrollModal,
    signOut,
  } = useAdminAuth();

  const [nowMs, setNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/sign-in');
    }
  }, [authLoading, user, router]);

  if (authLoading || (!user && !platformMeError)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] p-6">
        <div className="w-full max-w-sm space-y-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (platformMeLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] p-6">
        <div className="w-full max-w-md space-y-3">
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-36 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (platformMeError || !platformMe) {
    const isMfaError = platformMeError?.code === 'MFA_REQUIRED';
    const isEmailVerificationError =
      platformMeError?.code === 'EMAIL_VERIFICATION_REQUIRED';
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12">
        <Card className="w-full max-w-md border-slate-200 shadow-md">
          <CardHeader>
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <CardTitle>
              {isMfaError
                ? 'Multi-Factor Verification Required'
                : isEmailVerificationError
                  ? 'Email Verification Required'
                  : 'Platform Operator Access Required'}
            </CardTitle>
            <CardDescription>
              {isMfaError
                ? 'This environment requires TOTP authenticator MFA before platform administration is permitted. Enroll an authenticator or contact another platform admin for recovery.'
                : isEmailVerificationError
                  ? 'Verify your operator email address before accessing platform administration in this environment.'
                  : 'Your account does not hold active platform administration permissions. Sign in with an authorized operator account.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]">
              Signed in as{' '}
              <span className="font-medium text-[var(--ink-primary)]">
                {user?.email ?? 'Unknown account'}
              </span>
            </div>
            <div className="flex items-center justify-end gap-2">
              {isMfaError ? (
                <Button onClick={openMfaEnrollModal}>
                  <ShieldCheck className="h-4 w-4" />
                  Enroll TOTP MFA
                </Button>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => {
                  void signOut().then(() => router.replace('/sign-in'));
                }}
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
            </div>
          </CardContent>
        </Card>
        <MfaEnrollmentDialog />
      </div>
    );
  }

  const freshExpiresMs = Date.parse(platformMe.operator.freshAuthExpiresAt);
  const freshAuthActive =
    Number.isFinite(freshExpiresMs) && freshExpiresMs > nowMs;

  const canReadTenants = hasPermission('platform:tenants:read');
  const canReadInquiries = hasPermission('platform:inquiries:read');
  const canManageAdmins = hasPermission('platform:admins:manage');
  const canReadAudit = hasPermission('platform:audit:read');

  const coreItems: NavItem[] = [
    {
      href: '/',
      label: 'Dashboard',
      icon: <LayoutDashboard className="h-4 w-4 shrink-0" />,
      active: pathname === '/',
    },
    ...(canReadTenants
      ? [
          {
            href: '/tenants',
            label: 'Tenants',
            icon: <Building2 className="h-4 w-4 shrink-0" />,
            active: pathname === '/tenants' || pathname.startsWith('/tenants/'),
          },
        ]
      : []),
    ...(canReadInquiries
      ? [
          {
            href: '/inquiries',
            label: 'Onboarding Inquiries',
            icon: <Inbox className="h-4 w-4 shrink-0" />,
            active:
              pathname === '/inquiries' || pathname.startsWith('/inquiries/'),
          },
        ]
      : []),
  ];

  const governanceItems: NavItem[] = [
    ...(canManageAdmins
      ? [
          {
            href: '/operators',
            label: 'Platform Operators',
            icon: <Users className="h-4 w-4 shrink-0" />,
            active: pathname === '/operators',
          },
        ]
      : []),
    ...(canReadAudit
      ? [
          {
            href: '/audit',
            label: 'Audit History',
            icon: <ScrollText className="h-4 w-4 shrink-0" />,
            active: pathname === '/audit',
          },
        ]
      : []),
  ];

  const sections: NavSection[] = [
    { title: 'Platform', items: coreItems },
    ...(governanceItems.length > 0
      ? [{ title: 'Governance', items: governanceItems }]
      : []),
  ];

  const routeAuthorized =
    !requiredPermissions ||
    requiredPermissions.length === 0 ||
    hasAnyPermission(requiredPermissions);

  const brand = (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white shadow-xs">
        <Shield className="h-4 w-4" />
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-semibold tracking-tight text-slate-900">
          Platform Admin
        </p>
        <p className="truncate text-[11px] font-medium text-slate-500">
          Control Plane
        </p>
      </div>
    </Link>
  );

  const topBarLeft = (
    <div className="flex items-center gap-2">
      <Badge tone="brand" className="hidden sm:inline-flex">
        Platform Control Plane
      </Badge>
      {platformMe.operator.mfaRequired ? (
        <Badge tone={platformMe.operator.mfaVerified ? 'success' : 'warning'}>
          <ShieldCheck className="h-3 w-3" />
          {platformMe.operator.mfaVerified ? 'MFA Verified' : 'MFA Required'}
        </Badge>
      ) : null}
    </div>
  );

  const topBarRight = (
    <>
      <button
        type="button"
        onClick={() => openReauthModal()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]"
        title="Verify password to refresh your 5-minute sensitive-action window"
      >
        <Lock
          className={
            freshAuthActive
              ? 'h-3.5 w-3.5 text-emerald-600'
              : 'h-3.5 w-3.5 text-amber-600'
          }
        />
        <span className="hidden md:inline">
          {freshAuthActive ? 'Verified session' : 'Verify session'}
        </span>
      </button>

      <span className="hidden max-w-[180px] truncate text-xs text-[var(--ink-muted)] sm:inline">
        {platformMe.operator.email ??
          platformMe.operator.displayName ??
          'Operator'}
      </span>

      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          void signOut().then(() => router.replace('/sign-in'));
        }}
      >
        <LogOut className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Sign out</span>
      </Button>
    </>
  );

  const sidebarFooter = (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
          Operator Scope
        </span>
        <Badge tone="neutral">
          {platformMe.operator.permissions.length} perms
        </Badge>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-500">
        No impersonation or tenant browsing. All control-plane and data-movement
        actions are audited.
      </p>
    </div>
  );

  return (
    <>
      <AppShell
        brand={brand}
        sections={sections}
        topBarLeft={topBarLeft}
        topBarRight={topBarRight}
        sidebarFooter={sidebarFooter}
        renderLink={(item, className, onNavigate) => (
          <Link href={item.href} className={className} onClick={onNavigate}>
            <span className="flex min-w-0 items-center gap-2.5">
              {item.icon}
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge ? <Badge tone="neutral">{item.badge}</Badge> : null}
          </Link>
        )}
      >
        {routeAuthorized ? (
          children
        ) : (
          <div role="alert" className="mx-auto max-w-lg py-8">
            <Card>
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <CardTitle>Restricted section</CardTitle>
                <CardDescription>
                  Your platform operator profile does not include permission to
                  view this area. Contact a platform administrator manager if
                  you need access.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/">
                  <Button variant="secondary" size="sm">
                    Return to Dashboard
                  </Button>
                </Link>
              </CardContent>
            </Card>
          </div>
        )}
      </AppShell>
      <ReauthDialog />
      <MfaEnrollmentDialog />
    </>
  );
}
