import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Noto_Serif_SC } from 'next/font/google';
import { ThemeProvider } from '@/components/shell/ThemeProvider';
import './globals.css';

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin'],
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  variable: '--font-jetbrains-mono',
  subsets: ['latin'],
  display: 'swap',
});

const notoSerifSC = Noto_Serif_SC({
  variable: '--font-noto-serif-sc',
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: 'HANZI LAB',
    template: '%s · HANZI LAB',
  },
  description:
    'An adaptive, offline-first Chinese learning workspace: dictionary, intelligent reader, FSRS review, structured lessons, notes ingestion, handwriting and tone practice.',
  applicationName: 'HANZI LAB',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F2EDE4' },
    { media: '(prefers-color-scheme: dark)', color: '#161715' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${jetbrainsMono.variable} ${notoSerifSC.variable} antialiased`}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
