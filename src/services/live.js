// The Convex client is about half of the site's script and only server timers need it, so it
// loads on first use (see loadConvex) instead of with the page.
import { randomHex } from '../../shared/timer-model.js';

const url = import.meta.env.VITE_CONVEX_URL;
let convex;

// Functions are named as "file:function" strings, which the clients take as they are, rather than
// with makeFunctionReference: that would load convex/server, half again the client's size.
const api = Object.fromEntries(['get', 'getMany', 'card', 'create', 'apply', 'authorize', 'share', 'setPin', 'unlock', 'remove', 'clock']
    .map(name => [name, `timers:${name}`]));

// Loads the client once. A failed load (offline, or a newer deploy replaced the file) is not
// kept, so the next call tries again.
export function loadConvex() {
    convex ??= import('convex/browser').then(browser => ({ ...browser, api }), error => {
        convex = undefined;
        throw error;
    });
    return convex;
}

let httpClient;

async function http() {
    if (!url) throw new Error('missingBackend');
    const { ConvexHttpClient, api } = await loadConvex();
    httpClient ??= new ConvexHttpClient(url, {
        logger: false,
        fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(8000) })
    });
    return { client: httpClient, api };
}

async function query(name, args) {
    const { client, api } = await http();
    return client.query(api[name], args);
}

async function mutation(name, args) {
    const { client, api } = await http();
    return client.mutation(api[name], args);
}

// Every write goes through the site's own functions: /api/gate for new rows (new timers and
// snapshot links), /api/write for the rest. Convex refuses writes from anywhere else. Reading and
// watching a timer stays a direct connection to Convex. The Vite dev server has no /api functions,
// so development calls Convex directly (the local backend does not ask for the secret).
//
// New rows: at most 60 an hour per address. Once refused, this device stops asking until the
// server says it may try again (at most an hour), so it does not keep calling in the meantime.
const BLOCK_KEY = 'createBlockedUntil';
const BLOCK_MS = 60 * 60 * 1000;

function blockedUntil() {
    try {
        const until = Number(localStorage.getItem(BLOCK_KEY));
        return until > Date.now() ? until : 0;
    } catch {
        return 0;
    }
}

function block(until) {
    // Never longer than an hour from now, whatever the response said.
    const at = Math.min(Number.isFinite(until) && until > Date.now() ? until : Infinity, Date.now() + BLOCK_MS);
    try { localStorage.setItem(BLOCK_KEY, String(at)); } catch { /* The server still refuses. */ }
    return Object.assign(new Error('blocked'), { data: 'blocked', retryAt: at });
}

const failure = data => Object.assign(new Error(data), { data });

async function post(path, payload) {
    let response;
    try {
        response = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000)
        });
    } catch {
        throw failure('unavailable');
    }
    return { response, body: await response.json().catch(() => null) };
}

async function gated(fn, args, direct) {
    const until = blockedUntil();
    if (until) throw Object.assign(new Error('blocked'), { data: 'blocked', retryAt: until });
    if (import.meta.env.DEV) return direct();

    let payload = { fn, args };
    // At most a few rounds of the human check; each answer is checked once by the server.
    for (let round = 0; round < 3; round += 1) {
        const { response, body } = await post('/api/gate', payload);
        // The firewall's own refusal is a 429 without JSON; it may say when to retry.
        if (!body && response.status === 429) {
            const seconds = Number(response.headers.get('retry-after'));
            throw block(seconds > 0 ? Date.now() + seconds * 1000 : undefined);
        }
        if (body?.error === 'blocked') throw block(body.retryAt);
        if (body?.error === 'challenge' && body.siteKey) {
            try {
                const { askHuman } = await import('./captcha.js');
                payload = { fn, args, captcha: await askHuman(body.siteKey, fn, Boolean(body.failed)) };
            } catch (error) {
                throw failure(error.message === 'cancelled' ? 'captchaCancelled' : 'captchaUnavailable');
            }
            continue;
        }
        if (!response.ok || !body) throw failure(body?.error ?? 'unavailable');
        return body.value;
    }
    throw failure('captchaUnavailable');
}

async function written(fn, args, direct) {
    if (import.meta.env.DEV) return direct();
    const { response, body } = await post('/api/write', { fn, args });
    if (!body && response.status === 429) throw failure('rateLimited');
    if (!response.ok || !body) throw failure(body?.error ?? 'unavailable');
    return body.value;
}

export function createShareLink(destination) {
    if ('snapshot' in destination) {
        return gated('snapshot', { destination }, () => mutation('share', { destination }));
    }
    return written('share', { destination }, () => mutation('share', { destination }));
}

// Where a short link leads and the timer there, in one question: { target, timer }, or null.
export function openShareLink(code) {
    return query('card', { code });
}

export function createLiveTimer(args) {
    return gated('create', args, () => mutation('create', args));
}

export function changeLiveTimer(args) {
    return written('apply', args, () => mutation('apply', args));
}

export function setLivePin(roomId, key, pin) {
    return written('setPin', { roomId, key, pin }, () => mutation('setPin', { roomId, key, pin }));
}

export function unlockLiveTimer(roomId, pin) {
    return written('unlock', { roomId, pin }, () => mutation('unlock', { roomId, pin }));
}

export function removeLiveTimer(roomId, key) {
    return written('remove', { roomId, key }, () => mutation('remove', { roomId, key }));
}

export function getLiveTimer(roomId) {
    return query('get', { roomId });
}

// Several timers in one question (at most 20, see timers:getMany): null for each one that is gone.
export function getLiveTimers(roomIds) {
    return query('getMany', { roomIds });
}

export function authorizeLiveTimer(roomId, key) {
    return query('authorize', { roomId, key });
}

export async function measureServerClock() {
    const { client, api } = await http(); // loaded first, so the round trip alone is timed
    const sentAt = performance.now();
    const serverAt = await client.query(api.clock, { nonce: randomHex(16) });
    const receivedAt = performance.now();
    return { at: receivedAt, epoch: serverAt + (receivedAt - sentAt) / 2 };
}

// Returns at once with a function that stops watching, even if the client has not loaded yet.
// Until it has, the connection reads as not connected (as a new client's does).
export function watchLiveTimer(roomId, onTimer, onConnection, onError) {
    if (!url) throw new Error('missingBackend');
    let stop;
    let retry;
    let stopped = false;
    onConnection(false);
    const connect = () => loadConvex().then(({ ConvexClient, api }) => {
        if (stopped) return;
        const client = new ConvexClient(url, { logger: false });
        const stopState = client.onUpdate(api.get, { roomId }, onTimer, onError);
        const stopConnection = client.subscribeToConnectionState(({ isWebSocketConnected }) => onConnection(isWebSocketConnected));
        onConnection(client.connectionState().isWebSocketConnected);
        stop = () => {
            stopState();
            stopConnection();
            void client.close();
        };
    }, error => {
        // Could not load the client: say so, and keep trying, as a dropped connection would.
        if (stopped) return;
        onError(error);
        retry = setTimeout(connect, 5000);
    });
    connect();
    return () => {
        stopped = true;
        clearTimeout(retry);
        stop?.();
    };
}
