// /api/og?code=CODE: the link-preview image. Same look as the app: plain white, the time large.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_CARD, UNITS, loadCard, requestOrigin } from './_lib/timer-card.js';
import { SHARE_CODE } from '../shared/timer-model.js';

const root = process.cwd();
const plexDir = join(root, 'node_modules/@fontsource/ibm-plex-sans-kr');
const digitsFile = join(root, 'node_modules/@fontsource/archivo-narrow/files/archivo-narrow-latin-600-normal.woff');
const tones = { ink: '#000000', muted: '#8a8a8a', danger: '#d92d20' };

// Font files are read once per instance and the same buffers handed to every render: the
// renderer keeps what it parsed from a buffer, so a warm instance never parses a font twice.
const fontFiles = new Map();
const fontFile = path => {
    if (!fontFiles.has(path)) fontFiles.set(path, readFile(path).catch(error => { fontFiles.delete(path); throw error; }));
    return fontFiles.get(path);
};

// The renderer is loaded on the first render, not for the redirects that never draw.
let renderer;
const loadRenderer = () => (renderer ??= Promise.all([import('satori'), import('@resvg/resvg-js')])
    .then(([{ default: satori }, { Resvg }]) => ({ satori, Resvg })));

let plexRanges;
// Korean is split into ~95 unicode-range subsets; load only the ones this card's text needs.
async function plexFonts(text) {
    plexRanges ??= [...(await readFile(join(plexDir, '600.css'), 'utf8'))
        .matchAll(/url\(\.\/files\/([^)]+\.woff)\)[^;]*;\s*unicode-range:\s*([^;]+);/g)]
        .map(([, file, ranges]) => ({
            file,
            ranges: ranges.split(',').map(range => {
                const [start, end = start] = range.trim().replace(/^U\+/i, '').split('-');
                return [parseInt(start, 16), parseInt(end, 16)];
            })
        }));
    const points = new Set([...text].map(char => char.codePointAt(0)));
    const files = plexRanges.filter(({ ranges }) =>
        [...points].some(point => ranges.some(([start, end]) => point >= start && point <= end)));
    // Each subset gets its own family name, stable per file (the renderer caches fonts by name
    // across requests); the text lists them all so every glyph finds its file.
    return Promise.all(files.map(async ({ file }) => ({
        name: `Plex ${file.replace(/^ibm-plex-sans-kr-|-600-normal\.woff$/g, '')}`,
        weight: 600, style: 'normal', data: await fontFile(join(plexDir, 'files', file))
    })));
}

const node = (type, style, children) => ({ type, props: { style, children } });

// Rendering is the expensive part, and the CDN caches by full URL. So only canonical URLs render:
// /api/og (the default card, cached for a day) and /api/og?code=CODE[&u=m|s]&v=SECOND with SECOND
// close to now (what /s/CODE links to: the image is drawn fresh for every second). Anything else is
// redirected there, so made-up query strings cannot force more than one render a second.
const SECOND_SLACK = 120;

function redirect(location, seconds) {
    return new Response(null, {
        status: 302,
        headers: { location, 'cache-control': `public, max-age=${seconds}, s-maxage=${seconds}` }
    });
}

export async function GET(request) {
    const origin = requestOrigin(request);
    const params = new URL(request.url).searchParams;
    const code = params.get('code');
    const keys = [...params.keys()];
    const second = Math.floor(Date.now() / 1000);
    let unit = '';

    if (code === null) {
        if (keys.length) return redirect('/api/og', 86400);
    } else {
        if (!SHARE_CODE.test(code) || params.getAll('code').length > 1) return redirect('/api/og', 86400);
        const v = Number(params.get('v'));
        const units = params.getAll('u');
        unit = units.length === 1 && UNITS.has(units[0]) ? units[0] : '';
        if (keys.some(key => key !== 'code' && key !== 'v' && key !== 'u') || params.getAll('v').length !== 1
            || units.length > 1 || (units.length && !unit)
            || !Number.isInteger(v) || Math.abs(v - second) > SECOND_SLACK) {
            return redirect(`/api/og?${new URLSearchParams({ code, ...(unit ? { u: unit } : {}), v: String(second) })}`, 1);
        }
    }

    const card = code ? await loadCard(code, origin, unit).catch(() => null) : DEFAULT_CARD;
    // An unknown code or a backend that did not answer gets the default card's single cached copy.
    if (!card) return redirect('/api/og', 300);
    const status = card === DEFAULT_CARD ? card.status : `${card.kind} · ${card.status}`;
    const text = `${card.title}${status}Online Timer일분초`;
    const [digits, plex, { satori, Resvg }] = await Promise.all([fontFile(digitsFile), plexFonts(`${text}${new URL(origin).host}`), loadRenderer()]);
    const ui = plex.map(font => `'${font.name}'`).join(', ');
    const width = 1040;

    // Fit the time to the width: condensed digits are ~0.47em wide, separators narrower.
    const size = Math.min(300, Math.floor(1040 / Math.max(4, card.time.length * 0.47)));
    const image = node('div', {
        display: 'flex', flexDirection: 'column', width: 1200, height: 630,
        padding: '60px 80px 56px', background: '#ffffff', color: '#000000', fontFamily: ui
    }, [
        node('div', { display: 'block', width, fontSize: 46, fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }, card.title),
        node('div', { display: 'flex', width, marginTop: 8, fontSize: 28, color: '#6b6b6b' }, status),
        node('div', {
            display: 'flex', width, height: 372, alignItems: 'center', justifyContent: 'center',
            fontFamily: 'Archivo Narrow Digits', fontSize: size, fontWeight: 600, letterSpacing: '-0.02em',
            color: tones[card.tone] ?? tones.ink, lineHeight: 1
        // Digits and separators in the narrow face; the units (일, 분, 초) in the Korean face, smaller.
        }, card.time.split(/(\D+)/).filter(Boolean).map(part => /^[\d:,]+$/.test(part)
            ? node('span', { fontFamily: 'Archivo Narrow Digits' }, part)
            : node('span', { fontFamily: ui, fontSize: Math.round(size * 0.4), margin: '0 0.15em', color: '#8a8a8a' }, part.trim()))),
        node('div', { display: 'flex', width, justifyContent: 'space-between', fontSize: 24, color: '#6b6b6b' }, [
            node('div', { display: 'flex', color: '#000000' }, 'Online Timer'),
            node('div', { display: 'flex' }, new URL(origin).host)
        ])
    ]);
    const svg = await satori(image, {
        width: 1200,
        height: 630,
        fonts: [...plex, { name: 'Archivo Narrow Digits', weight: 600, style: 'normal', data: digits }]
    });
    // The text is already drawn as outlines in the SVG: no fonts to look up on the system.
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 }, font: { loadSystemFonts: false } }).render().asPng();
    return new Response(png, {
        headers: {
            'content-type': 'image/png',
            'cache-control': card === DEFAULT_CARD
                ? 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400'
                : 'public, max-age=1, s-maxage=1'
        }
    });
}
