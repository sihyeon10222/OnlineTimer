import js from '@eslint/js';
import globals from 'globals';

export default [
    {
        ignores: ['dist/', 'convex/_generated/', 'playwright-report/', 'test-results/']
    },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module'
        },
        rules: {
            'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
            eqeqeq: ['error', 'always'],
            'prefer-const': 'error',
            'no-var': 'error'
        }
    },
    {
        // Browser code.
        files: ['src/**/*.js'],
        languageOptions: { globals: globals.browser }
    },
    {
        // Runs before the first paint as a classic script (no modules).
        files: ['public/theme.js'],
        languageOptions: { sourceType: 'script', globals: globals.browser },
        rules: { 'no-var': 'off' }
    },
    {
        // Shared by the browser, Convex and the Vercel functions.
        files: ['shared/**/*.js'],
        languageOptions: { globals: { ...globals.browser, ...globals.node } }
    },
    {
        files: ['api/**/*.js', 'convex/**/*.js', 'config/**/*.js', 'tests/**/*.js'],
        languageOptions: { globals: globals.node }
    },
    {
        // Page functions passed to page.evaluate() run in the browser.
        files: ['tests/e2e/**/*.js'],
        languageOptions: { globals: { ...globals.node, ...globals.browser } }
    }
];
