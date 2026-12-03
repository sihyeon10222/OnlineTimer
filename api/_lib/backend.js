// Shared by /api/gate and /api/write: the only places that may change data. Convex refuses every
// write that does not carry WRITE_GATE_SECRET, which only these functions have.
import { createHash } from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';
import { convexUrl, requestOrigin } from './timer-card.js';

const MAX_BODY = 4096;

export const reply = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

export const gateSecret = () => process.env.WRITE_GATE_SECRET || undefined;

export async function convex(request) {
    return new ConvexHttpClient(await convexUrl(requestOrigin(request)), {
        logger: false,
        fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(5000) })
    });
}

// The JSON body of a same-site POST, or a Response refusing it.
export async function readCall(request, allowed) {
    const from = request.headers.get('origin');
    // Browsers always send Origin on a cross-site POST; a different one is another site's page.
    if (from && from !== requestOrigin(request)) return reply(403, { error: 'forbidden' });
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return reply(415, { error: 'invalid' });
    const text = await request.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'invalid' });
    let call;
    try {
        call = JSON.parse(text);
    } catch {
        return reply(400, { error: 'invalid' });
    }
    if (!allowed.includes(call?.fn) || typeof call.args !== 'object' || call.args === null || Array.isArray(call.args)) {
        return reply(400, { error: 'invalid' });
    }
    return call;
}

// Whether a share call asks for a snapshot link (a new row) rather than a live timer's link.
// The destination comes from the request, so it may be anything at all.
export function wantsSnapshot(args) {
    const destination = args.destination;
    return typeof destination === 'object' && destination !== null && 'snapshot' in destination;
}

// Convex's own refusals (rateLimited, invalid, forbidden, …) pass through for the app's messages;
// anything else is reported as unavailable without details.
export function convexFailure(error) {
    const data = typeof error?.data === 'string' ? error.data : null;
    return reply(data ? 400 : 502, { error: data ?? 'unavailable' });
}

// The caller's address as Vercel's edge saw it. Vercel sets these headers itself and replaces any
// the client sent, so they cannot be forged from outside.
export function callerAddress(request) {
    return request.headers.get('x-real-ip')
        || request.headers.get('x-forwarded-for')?.split(',')[0].trim()
        || 'unknown';
}

// IPv6 hands one home, phone or server a whole /64 network (billions of addresses), so one caller
// is one /64. IPv4 (and IPv4 written in IPv6 form) is one address.
export function callerNetwork(address) {
    const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
    if (!ip.includes(':') || /^::ffff:\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.replace(/^::ffff:/, '');
    const [head, tail = ''] = ip.split('::');
    const left = head ? head.split(':') : [];
    const right = ip.includes('::') && tail ? tail.split(':') : [];
    const groups = ip.includes('::')
        ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
        : left;
    return groups.slice(0, 4).map(group => (parseInt(group, 16) || 0).toString(16)).join(':') + '::/64';
}

// A keyed hash, so the database never holds addresses and the hash cannot be reversed by trying
// every IPv4 address without the secret.
export function callerId(request) {
    return createHash('sha256').update(`caller:${gateSecret() ?? ''}:${callerNetwork(callerAddress(request))}`).digest('hex');
}

// Signs that the request was not sent by a browser on this site: browsers send Origin, the
// Fetch Metadata headers and a language on every same-site POST. Scripts can fake these, so this
// only asks for the human check; it never refuses on its own.
export function oddClient(request) {
    const headers = request.headers;
    return !headers.get('origin')
        || headers.get('sec-fetch-site') !== 'same-origin'
        || !headers.get('accept-language')
        || !/^Mozilla\//.test(headers.get('user-agent') ?? '');
}

// Cloudflare Turnstile. Both keys set: the human check is on. Either missing: it is off and only
// the limits apply.
export function captchaKeys() {
    const siteKey = process.env.TURNSTILE_SITE_KEY;
    const secret = process.env.TURNSTILE_SECRET_KEY;
    return siteKey && secret ? { siteKey, secret } : null;
}

// One answer from the widget, checked with Cloudflare. Answers are single-use and expire after
// five minutes; Cloudflare refuses a replayed or stale one.
export async function verifyCaptcha(token, action, request) {
    const keys = captchaKeys();
    if (!keys || typeof token !== 'string' || !token || token.length > 2048) return false;
    try {
        const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            body: new URLSearchParams({ secret: keys.secret, response: token, remoteip: callerAddress(request) }),
            signal: AbortSignal.timeout(5000)
        });
        const result = await response.json();
        if (result.success !== true) return false;
        // Cloudflare's published test keys answer with placeholder action and host names.
        if (keys.siteKey.startsWith('1x0000') || keys.siteKey.startsWith('2x0000') || keys.siteKey.startsWith('3x0000')) return true;
        // Solved for this purpose, on this site (not lifted from another page using the same key).
        return result.action === action && result.hostname === new URL(requestOrigin(request)).hostname;
    } catch {
        return false;
    }
}
