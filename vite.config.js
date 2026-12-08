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
        }, {
            // The Convex client loads on demand (src/services/live.js). The page names its file so
            // public/theme.js can fetch it early on a server timer's address.
            name: 'convex-client-preload',
            apply: 'build',
            transformIndexHtml: {
                order: 'post',
                handler(html, { bundle }) {
                    const client = Object.values(bundle ?? {}).find(file => file.type === 'chunk' && file.isDynamicEntry
                        && file.moduleIds.some(id => id.includes('/node_modules/convex/dist/esm/browser/')));
                    if (!client) throw new Error('convex-client-preload: no Convex client chunk in the build');
                    return [{ tag: 'meta', attrs: { name: 'convex-client', content: `/${client.fileName}` }, injectTo: 'head' }];
                }
            }
        }]
    };
});
