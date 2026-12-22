// /s/CODE (rewritten here by vercel.json): the app's own page with link-preview tags for this
// timer. Previews read the tags. A person's browser is given the static page instead, and only
// comes here when it does not say it is one; the app turns the path into #s/CODE either way.
import { DEFAULT_CARD, UNITS, loadCard, requestOrigin } from './_lib/timer-card.js';
import { SHARE_CODE } from '../shared/timer-model.js';

const escape = text => String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

// The share's stamp (?t=, see shareUrl in src/features/timer/share.js). The preview's own address keeps it, so apps
// that file previews under og:url also treat each share as new.
const STAMP = /^[0-9a-z]{1,10}$/;

function metaTags(card, origin, code, stamp, unit) {
    const query = new URLSearchParams({ ...(stamp ? { t: stamp } : {}), ...(unit ? { u: unit } : {}) }).toString();
    const page = code ? `${origin}/s/${code}${query ? `?${query}` : ''}` : `${origin}/`;
    // A new image address every second, so a preview fetched at any moment shows that moment,
    // in the display unit the sharer had chosen (?u=, see shareUrl in src/features/timer/share.js).
    const image = `${origin}/api/og?${new URLSearchParams({ ...(code ? { code } : {}), ...(code && unit ? { u: unit } : {}), v: String(Math.floor(Date.now() / 1000)) })}`;
    const title = card === DEFAULT_CARD ? 'Online Timer | 웹 타이머' : `${card.title} · ${card.status}`;
    return [
        `<title>${escape(title)}</title>`,
        `<meta name="description" content="${escape(card.description)}">`,
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="Online Timer">',
        '<meta property="og:locale" content="ko_KR">',
        `<meta property="og:url" content="${escape(page)}">`,
        `<meta property="og:title" content="${escape(title)}">`,
        `<meta property="og:description" content="${escape(card.description)}">`,
        `<meta property="og:image" content="${escape(image)}">`,
        '<meta property="og:image:type" content="image/png">',
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        `<meta property="og:image:alt" content="${escape(`${card.title} ${card.time}`)}">`,
        '<meta name="twitter:card" content="summary_large_image">',
        `<meta name="twitter:title" content="${escape(title)}">`,
        `<meta name="twitter:description" content="${escape(card.description)}">`,
        `<meta name="twitter:image" content="${escape(image)}">`
    ].join('\n    ');
}

// Drop the page's default title and preview tags before adding this timer's.
function withTags(html, tags) {
    return html
        .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
        .replace(/<meta\s+(?:name|property)="(?:title|description|og:[^"]*|twitter:[^"]*)"[^>]*>\s*/gi, '')
        .replace(/<head>/i, `<head>\n    ${tags}`);
}

// The app page is the same for every request until the next deploy, so a warm instance reads it
// once a minute instead of fetching itself on every link preview.
const PAGE_TTL_MS = 60_000;
let page;

async function appPage(origin) {
    if (page && page.origin === origin && Date.now() - page.at < PAGE_TTL_MS) return page.html;
    const response = await fetch(new URL('/index.html', origin), { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(String(response.status));
    const html = await response.text();
    page = { origin, html, at: Date.now() };
    return html;
}

export async function GET(request) {
    const origin = requestOrigin(request);
    const params = new URL(request.url).searchParams;
    const code = params.get('code') ?? '';
    const stamp = STAMP.test(params.get('t') ?? '') ? params.get('t') : '';
    const unit = UNITS.has(params.get('u')) ? params.get('u') : '';
    const valid = SHARE_CODE.test(code);
    // The timer and the app page are fetched at the same time.
    const [loaded, app] = await Promise.all([
        valid ? loadCard(code, origin, unit).catch(() => null) : null,
        appPage(origin).catch(() => null)
    ]);
    const card = loaded || DEFAULT_CARD;
    const tags = metaTags(card, origin, valid ? code : '', valid ? stamp : '', valid ? unit : '');

    let html;
    if (app) {
        html = withTags(app, tags);
    } else {
        // The app page could not be read: previews still get the tags; people are sent on.
        const target = valid ? `/#s/${code}` : '/';
        // A meta refresh, not an inline script: the Content-Security-Policy blocks inline scripts.
        html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">\n    ${tags}\n    <meta http-equiv="refresh" content="0;url=${escape(target)}"></head><body></body></html>`;
    }
    // A live timer's page changes as it runs; a code that is malformed or unknown never will, so
    // repeats of it are answered from the CDN without running this function.
    const cache = loaded ? 'public, max-age=0, s-maxage=1'
        : valid ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=300'
        : 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';
    return new Response(html, {
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': cache
        }
    });
}
