import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Noto_Serif_SC } from 'next/font/google';
import { ThemeProvider } from '@/components/shell/ThemeProvider';
import { ChromeProvider } from '@/components/shell/ChromeProvider';
import { PaperGrain } from '@/components/shell/PaperGrain';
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
    { media: '(prefers-color-scheme: light)', color: '#F3EFE7' },
    { media: '(prefers-color-scheme: dark)', color: '#121010' },
  ],
};

/**
 * No-flash bootstrap — paints the v5.5 chrome attributes onto <html> BEFORE
 * first paint from localStorage. Mirrors ThemeProvider/ChromeProvider logic:
 *   data-theme (day|night) + .dark mirror, data-ui, data-pinyin.
 * Legacy stored values (light/dark) migrate to day/night. Runs once inline;
 * React hydration keeps <html> attrs stable via suppressHydrationWarning.
 */
const BOOTSTRAP = `(function(){try{
var d=document.documentElement;
var t=localStorage.getItem('hanzi-lab-theme');
t=(t==='night'||t==='dark')?'night':(t==='system')?'system':'day';
if(t==='system'){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'night':'day';}
d.setAttribute('data-theme',t);
if(t==='night'){d.classList.add('dark');}
var u=localStorage.getItem('hanzi-lab-ui-skin');
d.setAttribute('data-ui',(u==='classic')?'classic':'sanctuary');
var p=localStorage.getItem('hanzi-lab-pinyin-mode');
d.setAttribute('data-pinyin',(p==='hover')?'hover':'micro');
}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOTSTRAP }} />
      </head>
      <body className={`${inter.variable} ${jetbrainsMono.variable} ${notoSerifSC.variable} antialiased`}>
        <ThemeProvider>
          <ChromeProvider>
            {children}
            <PaperGrain />
          </ChromeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
