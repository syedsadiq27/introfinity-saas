import type { Metadata } from 'next';
import {
  Barlow_Condensed,
  JetBrains_Mono,
  Plus_Jakarta_Sans,
  Space_Grotesk,
} from 'next/font/google';
import {
  readPublicRuntimeConfigFromEnv,
  RUNTIME_CONFIG_SCRIPT_ID,
  serializeRuntimeConfigJson,
} from '@saas/ui/runtime-config';
import './globals.css';

export const dynamic = 'force-dynamic';

const plusJakarta = Plus_Jakarta_Sans({
  variable: '--font-sans',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
});

const spaceGrotesk = Space_Grotesk({
  variable: '--font-display-saas',
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  display: 'swap',
});

const barlowCondensed = Barlow_Condensed({
  variable: '--font-display-gym',
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  variable: '--font-mono',
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Kinetiq — Gym Management, Billing & Member Growth Software',
  description:
    'Run every gym branch with calm precision. Turn website and walk-in inquiries into paying members, collect dues on time, and launch a club website built to convert.',
};

export default function WebsiteRootLayout({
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
      className={`${plusJakarta.variable} ${spaceGrotesk.variable} ${barlowCondensed.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#f7f5f0] font-sans text-[#111214]">
        <script
          id={RUNTIME_CONFIG_SCRIPT_ID}
          type="application/json"
          dangerouslySetInnerHTML={{ __html: runtimeConfigJson }}
        />
        {children}
      </body>
    </html>
  );
}
