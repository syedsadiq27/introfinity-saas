import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import {
  readPublicRuntimeConfigFromEnv,
  RUNTIME_CONFIG_SCRIPT_ID,
  serializeRuntimeConfigJson,
} from '@saas/ui/runtime-config';
import { AdminAuthProvider } from '@/providers/admin-auth-provider';
import './globals.css';

export const dynamic = 'force-dynamic';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'Platform Admin — Control Plane',
  description:
    'Isolated platform control plane for tenant onboarding, lifecycle, manual subscriptions, operator governance, and audit history.',
};

export default function AdminRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const runtimeConfigJson = serializeRuntimeConfigJson(
    readPublicRuntimeConfigFromEnv()
  );

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full font-sans">
        <script
          id={RUNTIME_CONFIG_SCRIPT_ID}
          type="application/json"
          dangerouslySetInnerHTML={{ __html: runtimeConfigJson }}
        />
        <AdminAuthProvider>{children}</AdminAuthProvider>
      </body>
    </html>
  );
}
