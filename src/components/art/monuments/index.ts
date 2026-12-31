'use client';

/**
 * Monuments index — the Pan-Chinese Architectural Atlas (九州筑境) elevations.
 * Every elevation is token-aware (reads --arch-* / --accent-* custom properties)
 * so Day (宣纸素笺) and Night (漆夜华灯) repaint the architecture without JS.
 *
 * V5.6 living-craft pass: the five unmounted elevations (Suzhou / Xiamen /
 * Huizhou / Xian / Chongqing) were removed — the four living wing landmarks
 * now live in src/components/chrome/WingLandmarks.tsx (the single render
 * grammar for animated buildings).
 */
export { BeijingHall } from './BeijingHall';
