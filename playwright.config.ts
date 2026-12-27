import { defineConfig, devices } from '@playwright/test';

// The judges run on the built site: `npm run build` first. The system gives the preview its port (`PORT=0`), so two suites
// run side by side. Playwright keeps the group of the line that says it as PREVIEW_PORT: the workers read this file again.
export default defineConfig({
  testDir: 'e2e',
  // The tests of one file run side by side too: they wait far more than they compute, hence more workers than half the threads.
  // `--workers` wins over it.
  fullyParallel: true,
  workers: '80%',
  forbidOnly: !!process.env['CI'],
  reporter: 'line',
  use: { baseURL: `http://127.0.0.1:${process.env['PREVIEW_PORT']}` },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: {
    command: 'npm run preview',
    env: { PORT: '0' },
    wait: { stdout: /preview: http:\/\/127\.0\.0\.1:(?<preview_port>\d+)\// },
    reuseExistingServer: false,
  },
});
