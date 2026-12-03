// Render mockups/watch-tab-v1.html -> .png (full page, 480 wide)
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const file = path.resolve(__dirname, 'watch-tab-v1.html');
  const out = path.resolve(__dirname, 'watch-tab-v1.png');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 480, height: 900 },
    deviceScaleFactor: 2,
  });
  await page.goto('file://' + file, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: out, fullPage: true });
  const fs = require('fs');
  console.log('WROTE', out, fs.statSync(out).size, 'bytes');
  await browser.close();
})().catch((e) => { console.error('ERR', e); process.exit(1); });
