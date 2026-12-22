// localStorage access, and the offline copy of live timers and short links.
export function read(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

export function write(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

export function getList(key) {
    const value = read(key);
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string') : [];
}

// Offline copy: the last state each live timer was seen in (and where its short links lead), so
// the clock keeps going when the server cannot be reached, on reload or a later visit too.
// A timer's state fully describes its clock (start time, value, end), so it is computed on
// this device from the server time offset measured last.
export const CACHE_KEY = 'liveCache';
export const SHARE_CACHE_KEY = 'shareCache';
const CACHE_LIMIT = 40;

export function cacheEntries(key) {
    const value = read(key);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function writeCache(key, id, entry) {
    writeCacheEntries(key, { [id]: entry });
}

// Several at once is one write, so other tabs hear of one change rather than one per entry.
export function writeCacheEntries(key, changes) {
    const entries = cacheEntries(key);
    const savedAt = Date.now();
    for (const [id, entry] of Object.entries(changes)) {
        delete entries[id];
        if (entry) entries[id] = { ...entry, savedAt };
    }
    // Keep the most recent ones only.
    const kept = Object.entries(entries).sort(([, a], [, b]) => (b.savedAt ?? 0) - (a.savedAt ?? 0)).slice(0, CACHE_LIMIT);
    write(key, Object.fromEntries(kept));
}

export function forgetTimer(roomId) {
    writeCache(CACHE_KEY, roomId, null);
}
