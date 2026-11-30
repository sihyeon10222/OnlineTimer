import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
    const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
    return {
        build: {
            // Keep font subsets as separate files so the browser downloads only the ranges a page uses.
            assetsInlineLimit: file => (/\.woff2?$/.test(file) ? false : undefined)
        },
        plugins: [{
            // Link-preview functions read the backend address the site was built with.
            name: 'convex-url',
            generateBundle() {
                this.emitFile({ type: 'asset', fileName: 'convex.json', source: JSON.stringify({ url: env.VITE_CONVEX_URL ?? '' }) });
            }
        }]
    };
});
