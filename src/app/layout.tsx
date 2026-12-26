import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-sans',
  weight: ['400', '500', '600', '700', '800'],
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  weight: ['400', '500', '600'],
});

export const metadata: Metadata = {
  title: 'Twiggy Genie · AI Food Ordering over MCP',
  description:
    'Safety-first AI food ordering platform across 6 Indian cities with Streamable HTTP MCP, code-enforced guardrails, live order tracking, and Genie streaming assistant.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#FAF8F5] text-slate-900 antialiased selection:bg-orange-500/20 selection:text-orange-900">
        {children}
      </body>
    </html>
  );
}
