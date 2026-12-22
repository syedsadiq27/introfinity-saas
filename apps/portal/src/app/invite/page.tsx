'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { Dumbbell } from 'lucide-react';
import { Skeleton } from '@saas/ui';
import { AcceptInvitationForm } from '@/components/invitations/AcceptInvitationForm';

function InvitePageContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white shadow-xs">
            <Dumbbell className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
            You have been invited
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Join the gym workspace to get started.
          </p>
        </div>
        <AcceptInvitationForm token={token} />
      </div>
    </div>
  );
}

export default function InvitePage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-64 w-full max-w-md" />
        </div>
      }
    >
      <InvitePageContent />
    </React.Suspense>
  );
}
