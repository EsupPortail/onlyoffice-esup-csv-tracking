const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './test',
  testMatch: 'csv-tracking.spec.js',
  use: {
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.CSV_TRACKING_CHROMIUM },
  },
});
