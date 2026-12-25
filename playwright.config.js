// Playwright config for e2e/ (#30). @playwright/test is installed by the
// e2e workflow only, so the app bundle and `npm test` stay dependency-free.
export default {
  testDir: './e2e',
  timeout: 60000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'https://alonktz.github.io/TimeManagmentApp/',
    locale: 'he-IL',
    screenshot: 'only-on-failure',
  },
};
