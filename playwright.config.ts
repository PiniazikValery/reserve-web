import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4173', locale: 'ru-RU', timezoneId: 'Europe/Vilnius' },
  webServer: { command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:4173', reuseExistingServer: false },
  projects: [
    { name: 'iphone-light', use: { ...devices['iPhone 13'] }, grepInvert: /без интернета/ },
    { name: 'iphone-dark', use: { ...devices['iPhone 13'], colorScheme: 'dark' }, grep: /тёмная/ },
    { name: 'chromium-offline', use: { ...devices['Pixel 7'] }, grep: /без интернета/ },
  ],
});
