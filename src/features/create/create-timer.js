// Creating a timer on the server, retried with the same identity after a failure.
import { randomHex } from '../../../shared/timer-model.js';
import { state } from '../../app/state.js';
import { el, setText } from '../../lib/dom.js';
import { message } from '../../lib/messages.js';
import { liveHash } from '../../services/links.js';
import { createLiveTimer } from '../../services/live.js';
import { saveLiveBookmark } from '../list/saved-store.js';

let createAttempt;
let creating = false;

function creationSignature(settings, current) {
    // A legacy timer keeps ticking while a failed creation request is retried.
    return JSON.stringify([current?.hash ?? '', current?.timer ?? settings]);
}

export async function create(settings, status, current) {
    if (creating) return;
    const location = window.location.hash;
    const signature = creationSignature(settings, current);
    if (createAttempt?.signature !== signature) {
        createAttempt = { signature, args: { ...settings, roomId: randomHex(16), key: randomHex(32) } };
    }
    creating = true;
    el('create-btn').disabled = true;
    setText(status, '실시간 타이머를 만드는 중입니다.');
    try {
        const { args } = createAttempt;
        const timer = await createLiveTimer(args);
        createAttempt = null;
        el('control-pin-input').value = '';
        const role = timer.mode === 'deadline' ? 'manage' : 'control';
        const hash = liveHash(args.roomId, role, args.key);
        const bookmarked = saveLiveBookmark({ id: args.roomId, hash, name: timer.name, mode: timer.mode });
        if (window.location.hash === location) {
            if (!bookmarked) state.unstoredLink = hash;
            window.location.hash = hash;
        }
        return args.roomId;
    } catch (error) {
        if (error.data === 'collision') createAttempt = null;
        if (window.location.hash === location) setText(status, message(error, '타이머를 만들지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
    } finally {
        creating = false;
        el('create-btn').disabled = false;
    }
}
