// The home screen's list of timers, with each one's progress.
import { normalizeLegacy } from '../../../shared/legacy.js';
import { ACCESS_KEY, timerReading } from '../../../shared/timer-model.js';
import { state } from '../../app/state.js';
import { el, motionTiming, reducedMotion, setText, show } from '../../lib/dom.js';
import { wholeTime } from '../../lib/format.js';
import { message, modeNames, statusNames } from '../../lib/messages.js';
import { CACHE_KEY, cacheEntries, forgetTimer, getList, read, write, writeCacheEntries } from '../../lib/storage.js';
import { parseLiveHash } from '../../services/links.js';
import { getLiveTimers, measureServerClock, removeLiveTimer } from '../../services/live.js';
import { VIEWED_KEY, viewedTimers } from './saved-store.js';

const LIST_KEYS = ['liveTimers', 'timerList', VIEWED_KEY];

function setRemovalConfirmation(button, confirming) {
    button.classList.toggle('confirming', confirming);
    button.setAttribute('aria-label', confirming ? '삭제 확인' : '목록에서 삭제');
}

// kind: 'live' (a server timer this device made or controls), 'local' (kept on this device
// only) or 'viewed' (someone else's, opened here).
function listItem(timer, kind, index) {
    const live = kind !== 'local';
    const item = el('timer-list-item-template').content.firstElementChild.cloneNode(true);
    const link = item.querySelector('.timer-list-info');
    const name = item.querySelector('.timer-list-name');
    const label = item.querySelector('.timer-list-type');
    const remove = item.querySelector('.timer-list-btn');
    const stopwatch = timer.type === 'stopwatch' || timer.mode === 'immediate' || timer.mode === 'scheduled';
    item.dataset.key = `${live ? 'live' : 'local'}:${timer.id}`;
    link.href = live ? timer.hash : `#/${timer.id}`;
    name.id = `saved-timer-name-${index}`;
    name.textContent = timer.name || modeNames[timer.mode] || (stopwatch ? '스톱워치' : '타이머');
    const owned = kind === 'live' && ACCESS_KEY.test(parseLiveHash(timer.hash ?? '')?.key ?? '');
    label.textContent = kind === 'viewed' ? `${modeNames[timer.mode] || '타이머'} · 다른 사람이 만든 타이머`
        : live ? `${modeNames[timer.mode] || '타이머'} · ${owned ? '내가 만든 타이머' : '조작 권한'}`
            : '이 기기에서만 실행';
    if (live) item.dataset.liveId = timer.id;
    else item.dataset.localId = timer.id;
    remove.setAttribute('aria-describedby', name.id);

    remove.addEventListener('blur', event => {
        // WebKit can blur the button without a new focus target before delivering its tap.
        if (event.relatedTarget) setRemovalConfirmation(remove, false);
    });
    remove.addEventListener('keydown', event => {
        if (event.key === 'Escape' && remove.classList.contains('confirming')) {
            event.preventDefault();
            setRemovalConfirmation(remove, false);
        }
    });
    remove.addEventListener('click', () => {
        if (!remove.classList.contains('confirming')) {
            setRemovalConfirmation(remove, true);
            remove.focus({ preventScroll: true });
            return;
        }
        void removeSaved(timer, kind, owned, remove);
    });
    return item;
}

// Deleting a timer you created removes it from the server too; anything else only leaves this list.
async function removeSaved(timer, kind, owned, remove) {
    const container = remove.closest('.timer-list-container');
    const index = [...container.children].indexOf(remove.closest('.timer-list-item'));
    if (owned) {
        remove.disabled = true;
        try {
            const route = parseLiveHash(timer.hash);
            await removeLiveTimer(route.roomId, route.key);
            forgetTimer(route.roomId);
        } catch (error) {
            remove.disabled = false;
            setRemovalConfirmation(remove, false);
            setText(el('create-status'), message(error, '삭제하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
            return;
        }
    }
    const key = { live: 'liveTimers', local: 'timerList', viewed: VIEWED_KEY }[kind];
    if (!write(key, getList(key).filter(entry => entry.id !== timer.id))) return;
    if (kind === 'local') {
        try { localStorage.removeItem(`timer_state_${timer.id}`); } catch { /* The list entry is already removed. */ }
    }
    renderLists(true);
    const rows = container.children;
    const next = rows[Math.min(index, rows.length - 1)]?.querySelector('.timer-list-info');
    (next ?? el('saved-title')).focus();
}

function animateSavedRows(section, rows, previous) {
    const timing = motionTiming(section, '--motion-panel', '--ease-spring');
    for (const row of rows) {
        const prior = previous.get(row.dataset.key);
        previous.delete(row.dataset.key);
        if (!prior) {
            row.animate([{ opacity: 0, transform: 'translateY(-.35rem)' }, { opacity: 1, transform: 'none' }], timing);
            continue;
        }
        const offset = prior.bounds.top - row.getBoundingClientRect().top;
        if (Math.abs(offset) > 1) {
            row.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], timing);
        }
    }
    const bounds = section.getBoundingClientRect();
    for (const { row, bounds: prior } of previous.values()) {
        const ghost = document.createElement('div');
        ghost.className = row.className;
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        ghost.append(...row.cloneNode(true).childNodes);
        for (const node of ghost.querySelectorAll('[id]')) node.removeAttribute('id');
        Object.assign(ghost.style, {
            top: `${prior.top - bounds.top}px`,
            left: `${prior.left - bounds.left}px`,
            width: `${prior.width}px`
        });
        section.append(ghost);
        const exit = ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-.25rem)' }],
            motionTiming(section, '--motion-hover'));
        exit.onfinish = exit.oncancel = () => ghost.remove();
    }
}

// Progress in the list for timers kept on the server: the state each was last seen in, counted on
// from this device's clock (plus the server offset measured then). It starts from the offline
// copy, and is asked for afresh when the list is shown and about once a minute while it stays
// open. One plain question for all of them each time, not a subscription per row.
const listStates = new Map(); // roomId → { timer, offset } or { missing: true }
const LIST_REFRESH_LIMIT = 20;
let listRefreshedAt = -Infinity;

async function refreshListStates(minimumGap) {
    if (document.hidden || performance.now() - listRefreshedAt < minimumGap) return;
    const ids = [...el('timer-list-section').querySelectorAll('[data-live-id]')]
        .slice(0, LIST_REFRESH_LIMIT).map(item => item.dataset.liveId);
    if (!ids.length) return;
    listRefreshedAt = performance.now();
    try {
        const [clock, timers] = await Promise.all([measureServerClock(), getLiveTimers(ids)]);
        const offset = Math.round(clock.epoch + performance.now() - clock.at - Date.now());
        const seen = {};
        timers.forEach((timer, index) => {
            listStates.set(ids[index], timer ? { timer, offset } : { missing: true });
            if (timer) seen[ids[index]] = { timer, offset };
        });
        writeCacheEntries(CACHE_KEY, seen);
        // Show the answers now rather than at the next second.
        listUpdatedAt = -1;
        if (!state.session) updateList();
    } catch { /* No server: the list keeps counting from the last state it knew. */ }
}

// The offline copy is at least as recent as what the list knew (an open timer keeps it current).
function readCachedStates(roomIds) {
    const cached = cacheEntries(CACHE_KEY);
    for (const roomId of roomIds) {
        const entry = cached[roomId];
        if (entry?.timer && typeof entry.timer.revision === 'number') {
            listStates.set(roomId, { timer: entry.timer, offset: Number(entry.offset) || 0 });
        }
    }
}

let listUpdatedAt = -1;
export function renderLists(animate = false) {
    const list = el('timer-list-container');
    const animateRows = animate && !reducedMotion.matches && !el('saved-panel').inert;
    const previous = new Map();
    const previousHeight = animateRows ? list.getBoundingClientRect().height : 0;
    if (animateRows) {
        for (const row of list.children) {
            previous.set(row.dataset.key, { row, bounds: row.getBoundingClientRect() });
        }
        for (const animation of list.getAnimations()) animation.cancel();
    }
    const live = getList('liveTimers').filter(item => typeof item.hash === 'string' && item.hash.startsWith('#/live/') && parseLiveHash(item.hash));
    const local = getList('timerList').filter(item => /^[a-zA-Z0-9_-]{1,80}$/.test(item.id));
    const viewed = viewedTimers();
    list.replaceChildren(
        ...live.map((item, index) => listItem({ ...item, id: parseLiveHash(item.hash).roomId }, 'live', index)),
        ...local.map((item, index) => listItem(item, 'local', live.length + index))
    );
    el('viewed-list-container').replaceChildren(
        ...viewed.map((item, index) => listItem(item, 'viewed', live.length + local.length + index))
    );
    show('viewed-section', Boolean(viewed.length));
    readCachedStates([...live.map(item => parseLiveHash(item.hash).roomId), ...viewed.map(item => item.id)]);
    const hasTimers = Boolean(live.length + local.length);
    show('timer-list-container', hasTimers);
    show('timer-list-empty', !hasTimers);
    listUpdatedAt = -1;
    updateList();
    if (animateRows) {
        const height = list.getBoundingClientRect().height;
        if (height && previousHeight > height + 1) {
            list.animate([{ minHeight: `${previousHeight}px` }, { minHeight: `${height}px` }], motionTiming(list, '--motion-panel'));
        }
        animateSavedRows(el('timer-list-section'), list.children, previous);
    }
    void refreshListStates(15000);
}

function showListProgress(item, timer, now) {
    const reading = timerReading(timer, now);
    item.classList.toggle('finished', reading.status === 'finished');
    setText(item.querySelector('.timer-list-time'), `${wholeTime(Math.floor(reading.valueMs / 1000))} · ${statusNames[reading.status]}`);
}

export function updateList() {
    const now = Date.now();
    const timestamp = Math.floor(now / 1000);
    if (timestamp === listUpdatedAt) return;
    listUpdatedAt = timestamp;
    for (const item of el('timer-list-section').querySelectorAll('[data-local-id]')) {
        const timer = normalizeLegacy(read(`timer_state_${item.dataset.localId}`), now);
        if (timer) showListProgress(item, timer, now);
    }
    for (const item of el('timer-list-section').querySelectorAll('[data-live-id]')) {
        const state = listStates.get(item.dataset.liveId);
        if (state?.timer) showListProgress(item, state.timer, now + state.offset);
        else if (state?.missing) setText(item.querySelector('.timer-list-time'), '서버에서 찾을 수 없음');
    }
    void refreshListStates(60000);
}

export function initSavedList() {
    el('landing-view').addEventListener('pointerdown', event => {
        const pending = el('timer-list-section').querySelector('.confirming');
        if (pending && !pending.contains(event.target)) setRemovalConfirmation(pending, false);
    });

    el('saved-toggle').onclick = event => {
        const panel = el('saved-panel');
        panel.inert = !panel.inert;
        if (panel.inert) panel.setAttribute('aria-hidden', 'true');
        else panel.removeAttribute('aria-hidden');
        event.currentTarget.setAttribute('aria-expanded', !panel.inert);
    };

    // Another tab changed something. Only a change to the lists themselves rebuilds the rows; the
    // state of a timer shows in the row it already has.
    window.addEventListener('storage', ({ key }) => {
        if (state.session) return;
        if (key === null || LIST_KEYS.includes(key)) {
            renderLists(true);
        } else if (key === CACHE_KEY || key.startsWith('timer_state_')) {
            readCachedStates([...el('timer-list-section').querySelectorAll('[data-live-id]')].map(item => item.dataset.liveId));
            listUpdatedAt = -1;
            updateList();
        }
    });
}
