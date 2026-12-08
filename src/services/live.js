import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { ACCESS_KEY, ROOM_ID, SHARE_CODE, randomHex } from '../../shared/timer-model.js';
import { askHuman } from './captcha.js';

const api = {
    get: makeFunctionReference('timers:get'),
    create: makeFunctionReference('timers:create'),
    apply: makeFunctionReference('timers:apply'),
    authorize: makeFunctionReference('timers:authorize'),
    share: makeFunctionReference('timers:share'),
    resolveShare: makeFunctionReference('timers:resolveShare'),
    setPin: makeFunctionReference('timers:setPin'),
    unlock: makeFunctionReference('timers:unlock'),
    remove: makeFunctionReference('timers:remove'),
    clock: makeFunctionReference('timers:clock')
};

const url = import.meta.env.VITE_CONVEX_URL;
let httpClient;

function http() {
    if (!url) throw new Error('missingBackend');
    httpClient ??= new ConvexHttpClient(url, {
        logger: false,
        fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(8000) })
    });
    return httpClient;
}

export function parseLiveHash(hash) {
    const [, prefix, roomId, role, key, ...extra] = hash.split('/');
    if (prefix !== 'live' || !ROOM_ID.test(roomId ?? '') || extra.length) return null;
    if (role === undefined) return { roomId, role: 'view' };
    if ((role === 'control' || role === 'manage') && ACCESS_KEY.test(key ?? '')) return { roomId, role, key };
    return null;
}

export function liveHash(roomId, role, key) {
    const view = `#/live/${roomId}`;
    return key ? `${view}/${role}/${key}` : view;
}

export function shareHash(code) {
    return `#s/${code}`;
}

export function parseShareHash(hash) {
    const code = hash.slice(3);
    return hash.startsWith('#s/') && SHARE_CODE.test(code) ? code : null;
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
        return gated('snapshot', { destination }, () => http().mutation(api.share, { destination }));
    }
    return written('share', { destination }, () => http().mutation(api.share, { destination }));
}

export function resolveShareLink(code) {
    return http().query(api.resolveShare, { code });
}

export function createLiveTimer(args) {
    return gated('create', args, () => http().mutation(api.create, args));
}

export function changeLiveTimer(args) {
    return written('apply', args, () => http().mutation(api.apply, args));
}

export function setLivePin(roomId, key, pin) {
    return written('setPin', { roomId, key, pin }, () => http().mutation(api.setPin, { roomId, key, pin }));
}

export function unlockLiveTimer(roomId, pin) {
    return written('unlock', { roomId, pin }, () => http().mutation(api.unlock, { roomId, pin }));
}

export function removeLiveTimer(roomId, key) {
    return written('remove', { roomId, key }, () => http().mutation(api.remove, { roomId, key }));
}

export function getLiveTimer(roomId) {
    return http().query(api.get, { roomId });
}

export function authorizeLiveTimer(roomId, key) {
    return http().query(api.authorize, { roomId, key });
}

export async function measureServerClock() {
    const sentAt = performance.now();
    const serverAt = await http().query(api.clock, { nonce: randomHex(16) });
    const receivedAt = performance.now();
    return { at: receivedAt, epoch: serverAt + (receivedAt - sentAt) / 2 };
}

export function watchLiveTimer(roomId, onTimer, onConnection, onError) {
    if (!url) throw new Error('missingBackend');
    const client = new ConvexClient(url, { logger: false });
    const stopState = client.onUpdate(api.get, { roomId }, onTimer, onError);
    const stopConnection = client.subscribeToConnectionState(({ isWebSocketConnected }) => onConnection(isWebSocketConnected));
    onConnection(client.connectionState().isWebSocketConnected);
    return () => {
        stopState();
        stopConnection();
        void client.close();
    };
}
