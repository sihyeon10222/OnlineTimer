// This device's lists of timers: its own, and ones made by others that it opened.
import { getList, write } from '../../lib/storage.js';
import { parseLiveHash, parseShareHash, shareHash } from '../../services/links.js';

// Control this device already has for a timer (as its creator, or by passcode).
export function savedAccess(roomId) {
    const saved = getList('liveTimers').find(item => item.id === roomId);
    if (!saved?.hash) return null;
    const route = saved.hash.startsWith('#/live/') ? parseLiveHash(saved.hash) : null;
    if (route?.key) return route;
    const code = parseShareHash(saved.hash);
    return code ? { roomId, role: saved.mode === 'deadline' ? 'manage' : 'control', key: code } : null;
}

// A renamed timer shows its new name in this device's list too.
export function syncSavedName(current) {
    const name = current.timer?.name;
    if (typeof name !== 'string') return;
    const [key, id] = current.isLive ? ['liveTimers', current.roomId] : ['timerList', current.legacyId];
    if (!id) return;
    const list = getList(key);
    const item = list.find(entry => entry.id === id);
    if (item && (item.name ?? '') !== name) write(key, list.map(entry => (entry === item ? { ...entry, name } : entry)));
}

export function saveLiveBookmark(timer) {
    const list = getList('liveTimers').filter(item => item.id !== timer.id);
    // It is this device's own now: no longer just one that was opened.
    const viewed = getList(VIEWED_KEY);
    if (viewed.some(item => item.id === timer.id)) write(VIEWED_KEY, viewed.filter(item => item.id !== timer.id));
    return write('liveTimers', [timer, ...list]);
}

// Timers made by someone else that were opened on this device: kept (the most recent 30) so
// they can be found again, in their own list under the saved ones. Each is remembered by the
// link it was opened with. One this device has control of lives in the saved list instead.
export const VIEWED_KEY = 'viewedTimers';
const VIEWED_LIMIT = 30;

export function viewedTimers() {
    const own = new Set(getList('liveTimers').map(item => item.id));
    return getList(VIEWED_KEY).filter(item => /^[0-9a-f]{32}$/.test(item.id) && !own.has(item.id)
        && typeof item.hash === 'string' && (parseShareHash(item.hash) || parseLiveHash(item.hash)));
}

export function rememberViewed(current) {
    const timer = current.timer;
    if (!current.isLive || !current.roomId || !timer) return;
    if (getList('liveTimers').some(item => item.id === current.roomId)) return;
    const hash = current.viewShare ? shareHash(current.viewShare) : current.hash;
    if (!parseShareHash(hash) && !parseLiveHash(hash)) return;
    const list = getList(VIEWED_KEY);
    const entry = { id: current.roomId, hash, name: timer.name ?? '', mode: timer.mode };
    const first = list[0];
    if (first && first.id === entry.id && first.hash === entry.hash && first.name === entry.name && first.mode === entry.mode) return;
    write(VIEWED_KEY, [entry, ...list.filter(item => item.id !== entry.id)].slice(0, VIEWED_LIMIT));
}
