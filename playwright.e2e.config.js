const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './test/e2e',
  outputDir: 'test-results-onlyoffice',
  workers: 1,
  timeout: process.env.CSV_TRACKING_TUTORIAL ? 300_000 : 120_000,
  use: {
    ignoreHTTPSErrors: true, // The fixture uses an ephemeral self-signed HTTPS certificate.
    actionTimeout: 8_000,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    video: process.env.CSV_TRACKING_TUTORIAL ? { mode: 'on', size: { width: 1440, height: 900 } } : 'off',
    launchOptions: { executablePath: process.env.CSV_TRACKING_CHROMIUM },
  },
});
