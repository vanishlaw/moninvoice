// Renders the icon PNGs from the SVG below. Run with: npm run icons
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const NAVY = '#1e3a5f';

/** An "M" on a receipt with a torn bottom edge, on a navy tile. */
function icon({ radius, scale }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${radius}" fill="${NAVY}"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <path fill="#fff" d="M126 72h260a14 14 0 0 1 14 14v354l-36-28-36 28-36-28-36 28-36-28-36 28-36-28-36 28V86a14 14 0 0 1 14-14z"/>
    <path fill="none" stroke="${NAVY}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round" d="M178 292V140l78 96 78-96v152"/>
    <path stroke="#9db2ca" stroke-width="18" stroke-linecap="round" d="M178 352h156"/>
  </g>
</svg>\n`;
}

const rounded = icon({ radius: 104, scale: 0.92 });
// Android crops maskable icons to a circle of 80% of the width.
const maskable = icon({ radius: 0, scale: 0.68 });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
async function png(svg, size, name) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
  await page.screenshot({ path: `public/icons/${name}`, omitBackground: true });
}
await writeFile('public/icons/icon.svg', rounded);
await png(rounded, 192, 'icon-192.png');
await png(rounded, 512, 'icon-512.png');
await png(maskable, 512, 'icon-maskable-512.png');
await browser.close();
