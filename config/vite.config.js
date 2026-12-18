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
            // Every browser the site supports reads woff2: drop the woff fallbacks from the font
            // CSS, so the stylesheet is smaller and the build carries no files nobody downloads.
            // (The link-preview image reads the packages' own CSS and woff files: api/og.js.)
            name: 'woff2-only',
            enforce: 'pre',
            transform(code, id) {
                if (!/[\\/]@fontsource[^\\/]*[\\/].+\.css$/.test(id)) return null;
                return { code: code.replace(/,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null };
            }
        }, {
            name: 'early-hints',
            apply: 'build',
            transformIndexHtml: {
                order: 'post',
                handler(html, { bundle }) {
                    const files = Object.values(bundle ?? {});
                    const digits = files.find(file => /\/archivo-latin-wdth-normal-[\w-]+\.woff2$/.test(`/${file.fileName}`));
                    // The Convex client loads on demand (src/services/live.js). The page names its
                    // file and the backend's origin so public/theme.js can start on both early
                    // when the page will need them at once.
                    const client = files.find(file => file.type === 'chunk' && file.isDynamicEntry
                        && file.moduleIds.some(id => id.includes('/node_modules/convex/dist/esm/browser/')));
                    if (!digits || !client) throw new Error('early-hints: the digits font or the Convex client is missing from the build');
                    const tags = [
                        // The digits are fitted to their measured glyphs: fetch their font with the stylesheet.
                        { tag: 'link', attrs: { rel: 'preload', href: `/${digits.fileName}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' },
                        { tag: 'meta', attrs: { name: 'convex-client', content: `/${client.fileName}` }, injectTo: 'head' }
                    ];
                    if (env.VITE_CONVEX_URL) {
                        tags.push({ tag: 'meta', attrs: { name: 'convex-origin', content: new URL(env.VITE_CONVEX_URL).origin }, injectTo: 'head' });
                    }
                    return tags;
                }
            }
        }]
    };
});
