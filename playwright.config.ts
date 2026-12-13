import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testMatch: ['workspace.spec.ts', 'server-boundaries.spec.ts', 'live-ui.spec.ts', 'auth-status-corrections.spec.ts', 'direct-ui.spec.ts', 'direct-corrections.spec.ts', 'agents-ui.spec.ts', 'agent-permissions-ui.spec.ts', 'admin-humans-ui.spec.ts', 'unread-ui.spec.ts', 'agents-review.spec.ts', 'approvals-ui.spec.ts'], outputDir: './test-results/demo', workers: 1,
  use: { baseURL: 'http://127.0.0.1:5175', viewport: { width: 1440, height: 960 }, screenshot: 'only-on-failure' },
  webServer: { command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5175 --strictPort', url: 'http://127.0.0.1:5175', reuseExistingServer: false },
});
