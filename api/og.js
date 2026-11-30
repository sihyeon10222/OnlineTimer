// /api/og?code=CODE: the link-preview image. Same look as the app: plain white, the time large.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { DEFAULT_CARD, loadCard, requestOrigin } from './_lib/timer-card.js';

const root = process.cwd();
const plexDir = join(root, 'node_modules/@fontsource/ibm-plex-sans-kr');
const digitsFile = join(root, 'node_modules/@fontsource/archivo-narrow/files/archivo-narrow-latin-600-normal.woff');
const tones = { ink: '#000000', muted: '#8a8a8a', danger: '#d92d20' };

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
        weight: 600, style: 'normal', data: await readFile(join(plexDir, 'files', file))
    })));
}

const node = (type, style, children) => ({ type, props: { style, children } });

export async function GET(request) {
    const origin = requestOrigin(request);
    const code = new URL(request.url).searchParams.get('code');
    const card = (code && await loadCard(code, origin).catch(() => null)) || DEFAULT_CARD;
    const status = card === DEFAULT_CARD ? card.status : `${card.kind} · ${card.status}`;
    const text = `${card.title}${status}Online Timer일`;
    const [digits, plex] = await Promise.all([readFile(digitsFile), plexFonts(`${text}${new URL(origin).host}`)]);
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
        // Digits and separators in the narrow face; the day unit (일) in the Korean face, smaller.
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
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    return new Response(png, {
        headers: {
            'content-type': 'image/png',
            'cache-control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=600'
        }
    });
}
