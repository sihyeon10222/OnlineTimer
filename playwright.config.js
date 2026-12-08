import { defineConfig } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';

export default defineConfig({
    testDir: './tests/e2e',
    testMatch: '**/*.spec.js',
    timeout: 30000,
    use: {
        baseURL,
        // The tap-the-digits hint switches units while it plays; tests that are about it turn
        // it back on (tests/clock-hint.spec.js).
        storageState: {
            cookies: [],
            origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'guide.clock', value: '{"shown":0,"learned":true}' }] }]
        },
        channel: process.env.PLAYWRIGHT_CHANNEL || undefined
    }
});
