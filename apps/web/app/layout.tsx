import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/providers';
import { Header } from '@/components/header';

export const metadata: Metadata = { title: 'TripSphere — find, hold and book stays', description: 'Search destinations, compare rooms, reserve with confidence. Sandbox demo with synthetic data.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <Providers>
          <Header />
          <main id="main" className="mx-auto min-h-[70vh] max-w-6xl px-4 py-8">{children}</main>
          <footer className="border-t border-slate-200 bg-white py-6 text-center text-sm text-slate-500">
            TripSphere · Educational demo · Synthetic data only · Payments are a <strong>sandbox</strong> — never enter real card details.
          </footer>
        </Providers>
      </body>
    </html>
  );
}
