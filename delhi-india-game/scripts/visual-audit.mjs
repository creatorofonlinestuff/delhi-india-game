import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE = process.env.AUDIT_URL ?? 'http://localhost:3000';
const OUT = path.resolve('docs/visual-audit');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    '--hide-scrollbars',
  ],
});

const consoleErrors = [];

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`saved ${name}.png`);
}

async function audit(name, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`[${name}] ${message.text()}`);
  });
  page.on('pageerror', (error) => consoleErrors.push(`[${name}] pageerror: ${error.message}`));

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page
    .waitForFunction(() => document.querySelector('#app-loader')?.classList.contains('is-done'), null, {
      timeout: 90000,
    })
    .catch(() => console.log(`[${name}] loader did not finish in time`));
  await page.waitForTimeout(1500);
  await shot(page, `${name}-01-title`);

  await page.click('#btn-garage-open').catch(() => {});
  await page.waitForTimeout(450);
  await shot(page, `${name}-02-garage`);

  await page.click('[data-garage-tab="route"]').catch(() => {});
  await page.waitForTimeout(450);
  await shot(page, `${name}-03-garage-route`);

  await page.click('[data-garage-close]').catch(() => {});
  await page.click('#btn-start-drive').catch(() => {});
  await page.waitForTimeout(4500);
  await shot(page, `${name}-04-driving`);

  await page.keyboard.press('Backquote');
  await page.waitForTimeout(1300);
  await shot(page, `${name}-05-telemetry`);

  await page.keyboard.press('Shift+G');
  await page.waitForTimeout(700);
  await shot(page, `${name}-06-garage-live`);

  await context.close();
}

await audit('desktop-1440x900', { width: 1440, height: 900 });
await audit('mobile-390x844', { width: 390, height: 844 });

await browser.close();
console.log(consoleErrors.length ? `CONSOLE ERRORS:\n${consoleErrors.join('\n')}` : 'No console errors');
