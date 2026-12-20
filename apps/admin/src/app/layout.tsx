import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { AdminAuthProvider } from '@/providers/admin-auth-provider';
import './globals.css';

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
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full font-sans">
        <AdminAuthProvider>{children}</AdminAuthProvider>
      </body>
    </html>
  );
}
