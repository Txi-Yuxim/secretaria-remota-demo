// Draws the PWA icons (public/icons/*.png) from public/icons/icon.svg with Playwright's Chromium.
// Run after changing the SVG: `npm run icons`. The PNGs are committed; the build never runs this.
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await readFile('public/icons/icon.svg', 'utf8');
const ICONS = [
  { file: 'icon-192.png', size: 192, padding: 0 },
  { file: 'icon-512.png', size: 512, padding: 0 },
  { file: 'apple-touch-icon.png', size: 180, padding: 0 },
  // Maskable: the launcher may crop up to 20% around; the drawing stays inside the safe zone.
  { file: 'icon-maskable-512.png', size: 512, padding: 0.1 },
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const icon of ICONS) {
    const inner = Math.round(icon.size * (1 - 2 * icon.padding));
    await page.setViewportSize({ width: icon.size, height: icon.size });
    await page.setContent(
      `<body style="margin:0;background:#1f6f6a;display:grid;place-items:center;height:100vh">` +
        `<div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body>`,
    );
    await page.screenshot({ path: `public/icons/${icon.file}`, omitBackground: false });
    console.log(`public/icons/${icon.file}`);
  }
} finally {
  await browser.close();
}
