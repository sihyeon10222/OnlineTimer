// The open timer: where it comes from (server, short link, this device), its connection, and its offline copy.
import { decodeSnapshot, encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';
import { rememberViewed, savedAccess, syncSavedName } from '../features/list/saved-store.js';
import { openPinDialog } from '../features/timer/pin.js';
import { prepareShare } from '../features/timer/share.js';
import { render } from '../features/timer/timer-view.js';
import { message } from '../lib/messages.js';
import { CACHE_KEY, cacheEntries, forgetTimer, read, SHARE_CACHE_KEY, writeCache } from '../lib/storage.js';
import { authorizeLiveTimer, getLiveTimer, measureServerClock, openShareLink, watchLiveTimer } from '../services/live.js';
import { showShortAddress } from './router.js';
import { state } from './state.js';

export function nowFor(current) {
    return current?.clock ? current.clock.epoch + performance.now() - current.clock.at : Date.now();
}

export function readLegacyHash(hash) {
    const now = Date.now();
    if (hash.startsWith('#*')) return { timer: decodeSnapshot(hash.slice(2), now) };
    if (hash.startsWith('#/+')) return { timer: decodeSnapshot(hash.slice(3), now) };
    if (!hash.startsWith('#/')) return {};
    const [id, search] = hash.slice(2).split('?');
    const inline = new URLSearchParams(search).get('v');
    if (inline) return { timer: decodeSnapshot(inline, now) };
    const localId = id.replace(/\/$/, '');
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(localId)) return {};
    const saved = read(`timer_state_${localId}`);
    return { id: localId, timer: normalizeLegacy(saved, now) };
}

// The server's clock is measured right away, alongside whatever else the route asks for, so the
// digits can show as soon as the first state arrives instead of one more round trip later.
function startClock(current) {
    current.clockRequest ??= measureServerClock().then(clock => {
        if (state.session === current && current.isLive && !current.connectedOnce) {
            current.clock = clock;
            render();
        }
        return clock;
    }, () => null);
}

export function watchRoute(current, route) {
    Object.assign(current, route, { isLive: true, connection: 'connecting' });
    useCachedTimer(current);
    startClock(current);
    try {
        current.stop = watchLiveTimer(current.roomId, timer => {
            if (state.session === current) acceptSnapshot(current, timer);
        }, connected => {
            if (state.session === current) updateConnection(current, connected);
        }, error => {
            if (state.session === current) connectionError(current, error);
        });
    } catch (error) {
        connectionError(current, error);
    }
}

export async function openShortLink(current, code) {
    startClock(current);
    try {
        let target;
        let timer;
        try {
            ({ target, timer } = await openShareLink(code) ?? {});
            if (target && target.role !== 'snapshot') writeCache(SHARE_CACHE_KEY, code, { roomId: target.roomId, role: target.role });
            else if (target) writeCache(SHARE_CACHE_KEY, code, { role: 'snapshot', snapshot: target.snapshot });
            else writeCache(SHARE_CACHE_KEY, code, null);
        } catch (error) {
            // No server: open the link from where it led last time, if this device knows.
            target = cacheEntries(SHARE_CACHE_KEY)[code];
            if (!target) throw error;
        }
        if (state.session !== current) return;
        if (!target) {
            current.connection = 'missing';
        } else if (target.role === 'snapshot') {
            timer = decodeSnapshot(target.snapshot, Date.now());
            // A snapshot runs on this device's own clock.
            Object.assign(current, { timer, clock: undefined, isLive: false, role: 'local', connection: timer ? undefined : 'missing' });
            if (timer) current.snapshotShare = { snapshot: encodeSnapshot(timer), code };
        } else {
            const { roomId, role } = target;
            const access = role === 'view' ? savedAccess(roomId) : null;
            // The answer already holds the timer: show it while the connection is being made.
            if (timer) current.timer = timer;
            watchRoute(current, access ?? { roomId, role, key: role === 'view' ? undefined : code });
            if (role === 'view') {
                current.viewShare = code;
                showShortAddress(current);
            }
        }
        render();
    } catch (error) {
        if (state.session === current) connectionError(current, error);
    }
}

function cacheTimer(current) {
    if (!current.isLive || !current.roomId || !current.timer || !current.clock) return;
    writeCache(CACHE_KEY, current.roomId, { timer: current.timer, offset: Math.round(nowFor(current) - Date.now()) });
}

// Show the last known state until the server answers.
function useCachedTimer(current) {
    const cached = cacheEntries(CACHE_KEY)[current.roomId];
    if (current.timer || !cached?.timer || typeof cached.timer.revision !== 'number') return;
    current.timer = cached.timer;
    current.clock = { at: performance.now(), epoch: Date.now() + (Number(cached.offset) || 0) };
    current.fromCache = true;
}

export function acceptSnapshot(current, timer) {
    // The timer was deleted on the server: show that instead of the last known state.
    if (!timer && current.timer && current.connection !== 'missing') {
        forgetTimer(current.roomId);
        current.timer = null;
        current.connection = 'missing';
        current.online = false;
        render();
        return;
    }
    if (current.timer && timer && timer.revision < current.timer.revision) return;
    current.timer = timer;
    if (timer) current.fromCache = false;
    syncSavedName(current);
    rememberViewed(current);
    cacheTimer(current);
    render();
}

function connectionError(current, error) {
    current.online = false;
    current.connection = 'offline';
    current.connectionMessage = message(error, '실시간 서버에 연결하지 못했습니다.');
    render();
}

function updateConnection(current, connected) {
    if (current.socket === connected) return;
    current.socket = connected;
    current.online = false;
    current.syncVersion = (current.syncVersion ?? 0) + 1;
    clearTimeout(current.retryTimer);
    if (connected) void refreshConnection(current);
    else {
        // A timer that came with its short link is fresh, not a last known state: the first
        // connection is still on its way.
        const lastKnown = current.timer && current.fromCache;
        current.connection = lastKnown || current.connectedOnce || !navigator.onLine ? 'offline' : 'connecting';
        current.connectionMessage = '';
        current.observedEnd = undefined;
        if (current.connection === 'connecting') {
            current.retryTimer = setTimeout(() => {
                if (state.session === current && !current.socket) connectionError(current, null);
            }, 8000);
        }
        render();
    }
}

export async function refreshConnection(current) {
    const version = current.syncVersion;
    const active = () => state.session === current && current.socket && version === current.syncVersion;
    // The first time, the measurement started with the connection (see watchRoute) is used.
    const early = current.clockRequest;
    current.clockRequest = undefined;
    try {
        const [timer, clock, level] = await Promise.all([
            getLiveTimer(current.roomId),
            early ? early.then(clock => clock ?? measureServerClock()) : measureServerClock(),
            current.key ? authorizeLiveTimer(current.roomId, current.key) : null
        ]);
        if (!active()) return;
        current.clock = clock;
        current.allowed = level === current.role;
        current.connection = !timer ? 'missing' : current.key && !current.allowed ? 'view' : 'live';
        current.connectionMessage = '';
        current.online = Boolean(timer) && navigator.onLine;
        current.connectedOnce = true;
        prepareShare(current);
        if (state.pinAfterCreate && state.pinAfterCreate === current.roomId && current.allowed) {
            state.pinAfterCreate = null;
            queueMicrotask(openPinDialog);
        }
        acceptSnapshot(current, timer);
    } catch (error) {
        if (!active()) return;
        connectionError(current, error);
        current.retryTimer = setTimeout(() => {
            if (active()) void refreshConnection(current);
        }, 2500);
    }
}

export function initSession() {
    window.addEventListener('offline', () => {
        if (!state.session?.isLive) return;
        state.session.online = false;
        state.session.connection = 'offline';
        state.session.observedEnd = undefined;
        state.session.syncVersion = (state.session.syncVersion ?? 0) + 1;
        render();
    });
    window.addEventListener('online', () => {
        if (state.session?.isLive && state.session.socket) {
            clearTimeout(state.session.retryTimer);
            void refreshConnection(state.session);
        }
    });
    document.addEventListener('visibilitychange', () => {
        const current = state.session;
        if (document.hidden || !current?.online) return;
        measureServerClock().then(clock => {
            if (current === state.session && current.online) current.clock = clock;
        }).catch(() => {});
    });
}
