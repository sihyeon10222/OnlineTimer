// Addresses of live timers: private links with an access key (#/live/…) and short links (#s/CODE).
import { ACCESS_KEY, ROOM_ID, SHARE_CODE } from '../../shared/timer-model.js';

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
