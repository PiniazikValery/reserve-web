// Рендерит значки приложения (PNG) из SVG через Playwright Chromium.
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
  <rect width="108" height="108" fill="#1f6f64"/>
  <path fill="#fff" d="M54,24 L78,32 L78,50 C78,66 67,77 54,82 C41,77 30,66 30,50 L30,32 Z"/>
  <path fill="#1f6f64" d="M46,44 h16 v5 h-16 z M43,54 h22 v5 h-22 z M48,64 h12 v5 h-12 z"/>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [180, 192, 512]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${svg(size)}</body></html>`);
  writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), await page.screenshot({ clip: { x: 0, y: 0, width: size, height: size } }));
}
await browser.close();
console.log('icons ok');
