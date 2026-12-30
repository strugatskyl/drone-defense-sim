// Draws the home-screen icon (a white knight on four board squares) and saves it in the sizes phones ask for.
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const out = process.argv[2] || path.join(__dirname, '..');
// k = how much of the picture the knight takes. Android may crop the edges of a "maskable" icon, so that one is smaller.
const svg = k => {
  const s = 512 * k / 100, o = (512 - 100 * s) / 2 + 2 * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="#5c8a61"/>
  <rect x="256" width="256" height="256" fill="#edeacc"/><rect y="256" width="256" height="256" fill="#edeacc"/>
  <g transform="translate(${o} ${o - 3 * s}) scale(${s})" fill="#fbf9f0" stroke="#1b1b1b" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">
    <path d="M31 74c0-10 9-14 11-23-4 4-10 9-15 7-6-2-9-8-7-14 6-8 13-14 17-23 1-5 3-10 6-14 4 4 6 8 8 11 15 4 26 20 25 38 0 7-2 13-4 18z"/>
    <circle cx="38" cy="33" r="2.8" fill="#1b1b1b" stroke="none"/>
    <path d="M54 25c8 6 13 17 13 30" fill="none" stroke-width="3"/>
    <path d="M25 74h50a5 5 0 0 1 5 5v9H20v-9a5 5 0 0 1 5-5z"/>
  </g></svg>`;
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  for (const [name, size, k] of [['icon-180.png', 180, 0.86], ['icon-192.png', 192, 0.86], ['icon-512.png', 512, 0.86], ['icon-512m.png', 512, 0.62]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<body style="margin:0">${svg(k).replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body>`);
    await page.screenshot({ path: path.join(out, name) });
    await page.close();
  }
  await browser.close();
})();
