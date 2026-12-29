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
 * No-flash bootstrap — paints the V5 chrome attributes onto <html> BEFORE
 * first paint from localStorage. Mirrors ThemeProvider/ChromeProvider logic:
 *   data-theme (day|night) + .dark mirror, data-variant (v1|v2|v3, legacy
 *   classic→v1 / sanctuary→v3) + data-ui compatibility mirror, data-pinyin,
 *   and data-motion="reduced" when the global reduced-motion toggle is on
 *   (prefers-reduced-motion honored automatically when no explicit choice).
 * Runs once inline; React hydration keeps <html> attrs stable via
 * suppressHydrationWarning.
 */
const BOOTSTRAP = `(function(){try{
var d=document.documentElement;
var t=localStorage.getItem('hanzi-lab-theme');
t=(t==='night'||t==='dark')?'night':(t==='system')?'system':'day';
if(t==='system'){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'night':'day';}
d.setAttribute('data-theme',t);
if(t==='night'){d.classList.add('dark');}
var raw=localStorage.getItem('hanzi-lab-ui-skin');
var v=(raw==='v1'||raw==='classic')?'v1':(raw==='v2')?'v2':'v3';
d.setAttribute('data-variant',v);
d.setAttribute('data-ui',(v==='v1')?'classic':'sanctuary');
var p=localStorage.getItem('hanzi-lab-pinyin-mode');
d.setAttribute('data-pinyin',(p==='hover')?'hover':'micro');
var m=localStorage.getItem('hanzi-lab-reduced-motion');
var rm=(m==='1'||m==='0')?m==='1':window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if(rm){d.setAttribute('data-motion','reduced');}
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
