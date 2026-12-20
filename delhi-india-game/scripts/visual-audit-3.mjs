import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE = process.env.AUDIT_URL ?? 'http://localhost:3000';
const OUT = path.resolve('docs/visual-audit');
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--no-sandbox',
    '--hide-scrollbars',
  ],
});

async function boot(viewport) {
  const page = await browser.newPage({ viewport });
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page
    .waitForFunction(() => document.querySelector('#app-loader')?.classList.contains('is-done'), null, {
      timeout: 150000,
    })
    .catch(() => console.log('loader timeout'));
  await page.waitForTimeout(1200);
  await page.click('#btn-start-drive').catch(() => {});
  await page.waitForTimeout(3500);
  return page;
}

async function teleport(page, place) {
  await page.keyboard.press('/');
  await page.waitForTimeout(250);
  await page.keyboard.type(`tp ${place}`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2600);
}

const mode = process.argv[2] ?? 'all';

if (mode !== 'mobile') {
  const desktop = await boot({ width: 1440, height: 900 });
  await teleport(desktop, 'dharampur');
  await desktop.screenshot({ path: path.join(OUT, 'audit3-01-dharampur-fork.png') });
  console.log('saved audit3-01-dharampur-fork.png');

  await teleport(desktop, 'narkanda');
  await desktop.screenshot({ path: path.join(OUT, 'audit3-02-himalayan-ridges.png') });
  console.log('saved audit3-02-himalayan-ridges.png');
  await desktop.close();
}

if (mode !== 'desktop') {
  const mobile = await boot({ width: 390, height: 844 });
  await mobile.keyboard.press('Backquote');
  await mobile.waitForTimeout(1600);
  await mobile.screenshot({ path: path.join(OUT, 'audit3-03-mobile-cockpit.png') });
  console.log('saved audit3-03-mobile-cockpit.png');
  await mobile.close();
}

await browser.close();
