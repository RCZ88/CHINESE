import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'HANZI LAB — Adaptive Chinese Learning',
    short_name: 'HANZI LAB',
    description:
      'Offline-first adaptive Chinese learning environment: intelligent reader, FSRS-6 review, structured lessons, dictionary, handwriting and tone studio.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F2EDE4',
    theme_color: '#B83B32',
    icons: [
      {
        src: '/icon-seal.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };
}
