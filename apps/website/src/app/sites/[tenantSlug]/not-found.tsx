import { ArrowLeft, Globe } from 'lucide-react';
import { getWebsiteDomainTopology } from '@/lib/config';

export default function TenantPublicSiteNotFound() {
  const marketingOrigin = getWebsiteDomainTopology().marketingOrigin;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f8f7f4] px-4 py-16">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
          <Globe className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-950">
          Website unavailable
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          This business website is either not published yet or does not exist.
        </p>
        <div className="mt-6">
          <a
            href={marketingOrigin}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Platform Home
          </a>
        </div>
      </div>
    </div>
  );
}
