// The clock is fitted to measured glyphs, so its font ships with the main stylesheet.
import '@fontsource-variable/archivo/wdth.css';
import('./styles/fonts.js');
import './features/create/time-input.js';
import './features/create/calendar.js';
import './ui/tilt.js';
import './ui/glass.js';
import { cancelClockHint, cancelDialHint, scheduleClockHint, scheduleDialHint } from './features/guide/guide-hint.js';
import { openGuide } from './features/guide/guide.js';
import { setReels } from './ui/reels.js';
import { timerImage } from './features/timer/timer-image.js';
import { ACCESS_KEY, CONTROL_PIN, MAX_DURATION_MS, MAX_NAME, isCountdown, isDateTime, randomHex, timerReading, transitionTimer } from '../shared/timer-model.js';
import { decodeSnapshot, encodeSnapshot, normalizeLegacy, settingsFromLegacy, toLegacy } from '../shared/legacy.js';
import {
    authorizeLiveTimer, changeLiveTimer, createLiveTimer, createShareLink, getLiveTimer,
    liveHash, measureServerClock, parseLiveHash, parseShareHash, removeLiveTimer, resolveShareLink, setLivePin, shareHash, unlockLiveTimer, watchLiveTimer
} from './services/live.js';

const el = id => document.getElementById(id);
const colors = window.matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const displayModes = ['normal', 'minutes', 'seconds'];
const clockNumber = new Intl.NumberFormat('ko-KR');
const statusNames = { ready: '시작 전', running: '진행 중', paused: '일시정지', waiting: '시작 대기 중', finished: '종료됨' };
const modeNames = { duration: '타이머', deadline: '종료 시점 타이머', immediate: '스톱워치', scheduled: '예약 스톱워치' };
const errors = {
    invalidDuration: '1초 이상으로 설정하세요.',
    tooLong: '9,999,999시간까지 설정할 수 있습니다.',
    invalidDate: '날짜와 시간을 확인하세요.',
    futureRequired: '종료 시각은 현재보다 뒤로 설정하세요.',
    conflict: '다른 기기의 변경을 반영했습니다. 다시 조작할 수 있습니다.',
    invalidAction: '현재 상태에서 이 조작을 적용할 수 없습니다.',
    forbidden: '이 링크에는 조작 권한이 없습니다.',
    missingBackend: '실시간 서버가 설정되지 않았습니다.',
    invalidPin: '조작 암호는 숫자 4~12자리로 입력하세요.',
    tooLongName: `이름은 ${MAX_NAME}자까지 쓸 수 있습니다.`,
    rateLimited: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
    blocked: '한 시간에 만들 수 있는 개수(60개)를 넘었습니다. 잠시 후 다시 시도하세요.',
    captchaCancelled: '사람인지 확인해야 만들 수 있습니다.',
    captchaUnavailable: '사람인지 확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.'
};

let session;
let createAttempt;
let creating = false;
let unstoredLink;
let audio;
let displayMode = 'normal';

function read(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function write(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
}

function setActionLabel(buttonId, labelId, label) {
    setText(el(labelId), label);
    const button = el(buttonId);
    if (button.dataset.tooltip !== label) {
        button.dataset.tooltip = label;
        if (tooltipTrigger === button) showTooltip(button, el('action-tooltip').dataset.visible);
    }
}

// Actions inside the closed timer menu cannot take focus, so dialogs return it to the menu button.
function focusOpener(id) {
    const button = el(id);
    (button.checkVisibility() ? button : el('timer-menu-btn')).focus({ preventScroll: true });
}

let tooltipTrigger;

function showTooltip(button, source) {
    const tooltip = el('action-tooltip');
    tooltipTrigger = button;
    setText(tooltip, button.dataset.tooltip);
    const bounds = button.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const left = Math.max(8, Math.min(bounds.right - width, document.documentElement.clientWidth - width - 8));
    const top = Math.max(8, bounds.bottom + height + 8 <= innerHeight ? bounds.bottom + 6 : bounds.top - height - 6);
    Object.assign(tooltip.style, { left: `${left}px`, top: `${top}px` });
    tooltip.dataset.visible = source;
}

function hideTooltip() {
    tooltipTrigger = undefined;
    delete el('action-tooltip').dataset.visible;
}

function show(id, visible) {
    el(id).classList.toggle('hidden', !visible);
}

function motionTiming(element, duration, easing = '--ease-out') {
    const styles = getComputedStyle(element);
    const time = styles.getPropertyValue(duration).trim();
    return { duration: parseFloat(time) * (time.endsWith('ms') ? 1 : 1000), easing: styles.getPropertyValue(easing).trim() };
}

function nowFor(current) {
    return current?.clock ? current.clock.epoch + performance.now() - current.clock.at : Date.now();
}

function pad(value) {
    return String(value).padStart(2, '0');
}

function dateFromFields(prefix) {
    const date = el(`${prefix}-date`).value;
    const hour = el(`${prefix}-hour`).valueAsNumber;
    const minute = el(`${prefix}-minute`).value === '' ? 0 : el(`${prefix}-minute`).valueAsNumber;
    const second = el(`${prefix}-second`).value === '' ? 0 : el(`${prefix}-second`).valueAsNumber;
    if (!date || !Number.isInteger(hour) || hour < 1 || hour > 12
        || !Number.isInteger(minute) || minute < 0 || minute > 59
        || !Number.isInteger(second) || second < 0 || second > 59) {
        throw new Error('invalidDate');
    }
    const hours = hour % 12 + (el(`${prefix}-ampm`).value === 'PM' ? 12 : 0);
    const input = `${date}T${pad(hours)}:${pad(minute)}:${pad(second)}`;
    const parsed = new Date(input);
    if (!isDateTime(parsed.getTime()) || parsed.getHours() !== hours || parsed.getMinutes() !== minute) {
        throw new Error('invalidDate');
    }
    return parsed.getTime();
}

function nextWholeHour(timestamp) {
    const date = new Date(timestamp);
    date.setHours(date.getHours() + 1, 0, 0, 0);
    if (date.getMinutes() !== 0) {
        // A daylight-saving transition can skip the beginning of a local hour.
        date.setHours(date.getHours() + 1, 0, 0, 0);
    }
    return date.getTime();
}

function fillDate(prefix, timestamp) {
    const date = new Date(timestamp);
    const hours = date.getHours();
    el(`${prefix}-date`).value = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    el(`${prefix}-ampm`).value = hours >= 12 ? 'PM' : 'AM';
    el(`${prefix}-hour`).value = hours % 12 || 12;
    el(`${prefix}-minute`).value = pad(date.getMinutes());
    el(`${prefix}-second`).value = pad(date.getSeconds());
}

let type = 'countdown';
let countdownMode = 'duration';
let stopwatchMode = 'immediate';
let formResize;

function stopFormResize() {
    formResize?.cancel();
    formResize = undefined;
    delete el('create-options').dataset.resizing;
}

function updateForm(animate = false) {
    const options = el('create-options');
    const fromHeight = animate && !reducedMotion.matches ? options.getBoundingClientRect().height : 0;
    stopFormResize();
    const countdown = type === 'countdown';
    const buttons = {
        'type-countdown': countdown,
        'type-stopwatch': !countdown,
        'mode-duration': countdownMode === 'duration',
        'mode-target': countdownMode === 'deadline',
        'sw-mode-immediate': stopwatchMode === 'immediate',
        'sw-mode-target': stopwatchMode === 'scheduled'
    };
    for (const [id, active] of Object.entries(buttons)) {
        el(id).setAttribute('aria-pressed', active);
    }
    show('countdown-settings', countdown);
    show('stopwatch-settings', !countdown);
    show('duration-input-group', countdownMode === 'duration');
    show('target-input-group', countdownMode === 'deadline');
    show('sw-target-input-group', stopwatchMode === 'scheduled');
    el('timer-name-input').placeholder = countdown ? '타이머 이름을 입력하세요' : '스톱워치 이름을 입력하세요';
    setText(el('create-button-label'), countdown ? '타이머 생성하기' : stopwatchMode === 'immediate' ? '스톱워치 시작하기' : '스톱워치 생성하기');
    if (fromHeight) {
        const toHeight = options.getBoundingClientRect().height;
        if (Math.abs(toHeight - fromHeight) > 1) {
            options.dataset.resizing = '';
            formResize = options.animate(
                [{ height: `${fromHeight}px` }, { height: `${toHeight}px` }],
                motionTiming(options, '--motion-dropdown')
            );
            formResize.onfinish = event => {
                if (formResize === event.target) stopFormResize();
            };
        }
    }
}

function formSettings() {
    const mode = type === 'countdown' ? countdownMode : stopwatchMode;
    const name = el('timer-name-input').value.trim();
    if (mode === 'duration') {
        const hours = Number(el('countdown-hours').value);
        const minutes = Number(el('countdown-minutes').value);
        const seconds = Number(el('countdown-seconds').value);
        const durationMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
        if (![hours, minutes, seconds].every(Number.isInteger) || hours < 0 || minutes < 0 || minutes > 59
            || seconds < 0 || seconds > 59 || durationMs < 1000) {
            throw new Error('invalidDuration');
        }
        if (durationMs > MAX_DURATION_MS) {
            throw new Error('tooLong');
        }
        return { name, mode, durationMs };
    }
    if (mode === 'immediate') return { name, mode };
    return { name, mode, targetAt: dateFromFields(mode === 'deadline' ? 'target' : 'sw-target') };
}

function withPin(settings) {
    const pin = el('control-pin-input').value.trim();
    if (!pin) return settings;
    if (!CONTROL_PIN.test(pin)) throw new Error('invalidPin');
    return { ...settings, pin };
}

function message(error, fallback) {
    const key = error?.data ?? error?.message;
    if (key === 'blocked' && error.retryAt) {
        const time = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' }).format(error.retryAt);
        return `한 시간에 만들 수 있는 개수(60개)를 넘었습니다. ${time} 이후에 다시 만들 수 있습니다.`;
    }
    return errors[key] ?? fallback;
}

function creationSignature(settings, current) {
    // A legacy timer keeps ticking while a failed creation request is retried.
    return JSON.stringify([current?.hash ?? '', current?.timer ?? settings]);
}

async function create(settings, status, current) {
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
            if (!bookmarked) unstoredLink = hash;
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

function readLegacyHash(hash) {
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

function resetView() {
    stopFormResize();
    hideTooltip();
    clearTimeout(session?.retryTimer);
    session?.stop?.();
    el('edit-dialog').close();
    el('share-pin-dialog').close();
    el('copy-dialog').close();
    setText(el('timer-feedback'), '');
    setText(el('create-status'), '');
    setText(el('timer-status'), '');
    el('timer-status').removeAttribute('data-status');
    el('timer-display').classList.remove('loading', 'loaded');
    el('timer-display').removeAttribute('aria-busy');
}

// The screen comes from the hash, or from a short /s/CODE path (shared links and the address
// bar of an open live timer, see showShortAddress).
function currentRoute() {
    if (window.location.hash) return window.location.hash;
    const shared = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{22})\/?$/);
    return shared ? `#s/${shared[1]}` : '';
}

// Show the short view link in the address bar instead of the long private one, so copying the
// address shares the same link as 공유하기, never the control key. Access is restored on return
// from this device's saved list (see savedAccess).
function showShortAddress(current) {
    if (session !== current || !current.isLive || !current.viewShare) return;
    const path = `/s/${current.viewShare}`;
    if (window.location.pathname === path && !window.location.hash) return;
    // The share stamp and unit (?t=, ?u=, see shareUrl) only matter to link previews; the address drops them.
    const search = new URLSearchParams(window.location.search);
    search.delete('t');
    search.delete('u');
    const query = search.toString();
    history.replaceState(history.state, '', `${path}${query ? `?${query}` : ''}`);
    lastRoute = currentRoute();
}

// Control this device already has for a timer (as its creator, or by passcode).
function savedAccess(roomId) {
    const saved = getList('liveTimers').find(item => item.id === roomId);
    if (!saved?.hash) return null;
    const route = saved.hash.startsWith('#/live/') ? parseLiveHash(saved.hash) : null;
    if (route?.key) return route;
    const code = parseShareHash(saved.hash);
    return code ? { roomId, role: saved.mode === 'deadline' ? 'manage' : 'control', key: code } : null;
}

let lastRoute;
function openRoute() {
    resetView();
    setDisplayMode('normal');
    const hash = currentRoute();
    lastRoute = hash;
    if (!hash && window.location.pathname !== '/') history.replaceState(history.state, '', `/${window.location.search}`);
    session = null;
    show('landing-view', !hash);
    show('timer-view', Boolean(hash));
    // The scroll hint belongs to the create screen only.
    if (hash) cancelDialHint(); else scheduleDialHint();
    // The tap-the-digits hint belongs to the timer screen.
    if (hash) scheduleClockHint(clockPreview); else cancelClockHint();
    if (!hash) {
        if (document.fullscreenElement === el('app')) void document.exitFullscreen().catch(() => {});
        renderLists(!routeMove);
        return;
    }

    const current = { hash, timer: null, busy: false, online: false, role: 'view', onScreen: true, nameHint: routeMove?.name };
    session = current;
    const code = parseShareHash(hash);
    const route = hash.startsWith('#/live/') ? parseLiveHash(hash) : null;
    if (code) {
        Object.assign(current, { isLive: true, connection: 'connecting' });
        void openShortLink(current, code);
    } else if (route) {
        watchRoute(current, route.key ? route : savedAccess(route.roomId) ?? route);
    } else {
        const legacy = readLegacyHash(hash);
        Object.assign(current, { timer: legacy.timer, legacyId: legacy.id, role: 'local' });
        if (!current.timer) current.connection = 'missing';
    }
    render();
}

function watchRoute(current, route) {
    Object.assign(current, route, { isLive: true, connection: 'connecting' });
    useCachedTimer(current);
    try {
        current.stop = watchLiveTimer(current.roomId, timer => {
            if (session === current) acceptSnapshot(current, timer);
        }, connected => {
            if (session === current) updateConnection(current, connected);
        }, error => {
            if (session === current) connectionError(current, error);
        });
    } catch (error) {
        connectionError(current, error);
    }
}

async function openShortLink(current, code) {
    try {
        let target;
        try {
            target = await resolveShareLink(code);
            if (target && target.role !== 'snapshot') writeCache(SHARE_CACHE_KEY, code, { roomId: target.roomId, role: target.role });
            else if (target) writeCache(SHARE_CACHE_KEY, code, { role: 'snapshot', snapshot: target.snapshot });
            else writeCache(SHARE_CACHE_KEY, code, null);
        } catch (error) {
            // No server: open the link from where it led last time, if this device knows.
            target = cacheEntries(SHARE_CACHE_KEY)[code];
            if (!target) throw error;
        }
        if (session !== current) return;
        if (!target) {
            current.connection = 'missing';
        } else if (target.role === 'snapshot') {
            const timer = decodeSnapshot(target.snapshot, Date.now());
            Object.assign(current, { timer, isLive: false, role: 'local', connection: timer ? undefined : 'missing' });
            if (timer) current.snapshotShare = { snapshot: encodeSnapshot(timer), code };
        } else {
            const { roomId, role } = target;
            const access = role === 'view' ? savedAccess(roomId) : null;
            watchRoute(current, access ?? { roomId, role, key: role === 'view' ? undefined : code });
            if (role === 'view') {
                current.viewShare = code;
                showShortAddress(current);
            }
        }
        render();
    } catch (error) {
        if (session === current) connectionError(current, error);
    }
}

// Offline copy: the last state each live timer was seen in (and where its short links lead), so
// the clock keeps going when the server cannot be reached, on reload or a later visit too.
// A timer's state fully describes its clock (start time, value, end), so it is computed on
// this device from the server time offset measured last.
const CACHE_KEY = 'liveCache';
const SHARE_CACHE_KEY = 'shareCache';
const CACHE_LIMIT = 40;

function cacheEntries(key) {
    const value = read(key);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function writeCache(key, id, entry) {
    const entries = cacheEntries(key);
    delete entries[id];
    if (entry) entries[id] = { ...entry, savedAt: Date.now() };
    // Keep the most recent ones only.
    const kept = Object.entries(entries).sort(([, a], [, b]) => (b.savedAt ?? 0) - (a.savedAt ?? 0)).slice(0, CACHE_LIMIT);
    write(key, Object.fromEntries(kept));
}

function cacheTimer(current) {
    if (!current.isLive || !current.roomId || !current.timer || !current.clock) return;
    writeCache(CACHE_KEY, current.roomId, { timer: current.timer, offset: Math.round(nowFor(current) - Date.now()) });
}

function forgetTimer(roomId) {
    writeCache(CACHE_KEY, roomId, null);
}

// Show the last known state until the server answers.
function useCachedTimer(current) {
    const cached = cacheEntries(CACHE_KEY)[current.roomId];
    if (current.timer || !cached?.timer || typeof cached.timer.revision !== 'number') return;
    current.timer = cached.timer;
    current.clock = { at: performance.now(), epoch: Date.now() + (Number(cached.offset) || 0) };
    current.fromCache = true;
}

function acceptSnapshot(current, timer) {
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
        current.connection = current.timer || current.connectedOnce || !navigator.onLine ? 'offline' : 'connecting';
        current.connectionMessage = '';
        current.observedEnd = undefined;
        if (current.connection === 'connecting') {
            current.retryTimer = setTimeout(() => {
                if (session === current && !current.socket) connectionError(current, null);
            }, 8000);
        }
        render();
    }
}

async function refreshConnection(current) {
    const version = current.syncVersion;
    const active = () => session === current && current.socket && version === current.syncVersion;
    try {
        const [timer, clock, level] = await Promise.all([
            getLiveTimer(current.roomId),
            measureServerClock(),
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
        if (pinAfterCreate && pinAfterCreate === current.roomId && current.allowed) {
            pinAfterCreate = null;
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

function formatDate(timestamp) {
    return new Intl.DateTimeFormat('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short'
    }).format(new Date(timestamp));
}

function changeStatus(current, reading) {
    const status = el('timer-status');
    const labels = {
        connecting: current.fromCache ? '서버에 연결 중 · 마지막 상태로 표시 중' : '실시간 서버에 연결 중',
        live: current.allowed ? '실시간 연결됨' : '실시간 연결됨 · 보기 전용',
        view: '실시간 연결됨 · 보기 전용',
        // The clock keeps running from the last state received; say so.
        offline: current.timer ? '서버 연결 끊김 · 마지막 상태로 계속 표시 중' : current.connectionMessage || '연결 끊김 · 재연결 중',
        missing: '타이머를 찾을 수 없습니다.'
    };
    const state = current.connection || 'local';
    status.dataset.status = state === 'view' ? 'live' : state;
    setText(status, labels[state] || '이 기기에서만 실행 중');
    const typeLabel = el('timer-type-label');
    setText(typeLabel, reading ? `${modeNames[current.timer.mode]} · ${statusNames[reading.status]}` : '');
    typeLabel.dataset.state = reading?.status || '';
    show('retry-btn', current.isLive && state === 'offline');
}

function renderControls(current, reading) {
    const timer = current.timer;
    const unlocked = Boolean(timer && (current.role === 'local' || current.allowed));
    const deadline = timer?.mode === 'deadline';
    const disabled = current.busy || (current.isLive && !current.online);
    show('controls', unlocked);
    show('reset-btn', unlocked && !deadline);
    show('restart-btn', unlocked && !deadline);
    show('toggle-btn', unlocked && !deadline && !['finished', 'waiting'].includes(reading?.status));
    show('edit-timer-btn', unlocked);
    // An end-time countdown has no start button: editing is then the main action.
    el('edit-timer-btn').classList.toggle('primary-btn', deadline);
    el('edit-timer-btn').classList.toggle('secondary-btn', !deadline);
    setText(el('edit-label'), `${timer && !isCountdown(timer) ? '스톱워치' : '타이머'} 수정하기`);
    for (const id of ['reset-btn', 'restart-btn', 'toggle-btn', 'edit-timer-btn']) el(id).disabled = disabled;
    // Next to start and pause, always in place; there is nothing to clear before the first start.
    el('reset-btn').disabled = disabled || !reading || reading.status === 'ready';
    const toggling = reading?.status === 'running';
    const toggle = el('toggle-btn');
    toggle.dataset.command = toggling ? 'pause' : 'start';
    setText(el('toggle-label'), toggling ? '일시정지' : reading?.status === 'paused' ? '재개' : '시작');
    el('toggle-icon').setAttribute('href', toggling ? '#icon-pause' : '#icon-play');
}

function render() {
    if (!session) return;
    const current = session;
    const timer = current.timer;
    const reading = timer && (!current.isLive || current.clock) && timerReading(timer, nowFor(current));
    // Until the timer has loaded, the name it had in the list it was opened from.
    setText(el('timer-name-display'), timer ? timer.name || modeNames[timer.mode] || '타이머' : current.nameHint || '타이머');
    show('share-btn', Boolean(timer));
    setActionLabel('share-btn', 'share-label', '공유하기');
    // Only the creator (private key) sets the passcode; viewers trade it for control.
    const owner = Boolean(timer && current.isLive && current.allowed && ACCESS_KEY.test(current.key ?? ''));
    // A timer kept only on this device can get a passcode too: it moves to the server first.
    const movable = Boolean(timer && !current.isLive && settingsFromLegacy(timer, Date.now()));
    show('pin-btn', owner || movable);
    setText(el('pin-label'), timer?.hasPin ? '조작 암호 변경' : '조작 암호 설정');
    show('unlock-btn', Boolean(timer && current.isLive && timer.hasPin && !current.allowed && current.online));
    show('alarm-btn', Boolean(timer && isCountdown(timer)));
    show('fullscreen-btn', Boolean(document.fullscreenEnabled && timer));
    show('display-modes', Boolean(reading));
    show('retry-btn', current.isLive && current.connection === 'offline');
    if (current.connection === 'view') setText(el('timer-feedback'), '이 링크의 조작 권한을 확인할 수 없습니다.');
    if (current.allowed && unstoredLink === current.hash) {
        setText(el('timer-feedback'), '이 기기의 목록에 저장할 수 없습니다. 조작 또는 관리 링크를 보관하세요.');
        unstoredLink = null;
    }
    updateAlarmButton();
    changeStatus(current, reading);
    renderControls(current, reading);
    updateTimerFrame(current, reading);
}

let clockFitFrame;
const clockFitObserver = new ResizeObserver(() => {
    if (clockFitFrame !== undefined) return;
    clockFitFrame = requestAnimationFrame(() => {
        clockFitFrame = undefined;
        const display = el('timer-display');
        const clock = display.querySelector('.timer-clock');
        if (!clock) return;
        const available = display.getBoundingClientRect();
        const rendered = clock.getBoundingClientRect();
        if (!rendered.width || !rendered.height) return;

        // Compare sizes in rendered coordinates so scaling affects both measurements alike.
        const widthRatio = available.width * 0.88 / rendered.width;
        const heightRatio = document.fullscreenElement === el('app') ? available.height * 0.8 / rendered.height : Infinity;
        const fontSize = parseFloat(getComputedStyle(clock).fontSize);
        const fit = Math.floor(fontSize * Math.min(widthRatio, heightRatio) * 100) / 100;
        const previous = parseFloat(clock.style.getPropertyValue('--clock-fit-size'));
        if (fit > 0 && !(Math.abs(fit - previous) < 0.1)) {
            clock.style.setProperty('--clock-fit-size', `${fit}px`);
        }
        placeNameOverClock(display, clock);
    });
});

// In fullscreen the digits sit in the middle of a tall area; the name comes down from the top to
// just above them. Measured from layout (offsetTop/offsetHeight), so the tilt does not move it.
function placeNameOverClock(display, clock) {
    const heading = document.querySelector('.timer-heading');
    const page = el('timer-view');
    if (document.fullscreenElement !== el('app') || !heading.checkVisibility()) {
        heading.style.removeProperty('--name-drop');
        return;
    }
    const drop = parseFloat(heading.style.getPropertyValue('--name-drop')) || 0;
    const nameBottom = heading.offsetTop - drop + heading.offsetHeight;
    // The digits' own top, below the empty part of their line (they are about .72em tall).
    const size = parseFloat(getComputedStyle(clock).fontSize);
    const digitsTop = display.getBoundingClientRect().top - page.getBoundingClientRect().top
        + (display.clientHeight - clock.offsetHeight) / 2 + Math.max(0, (clock.offsetHeight - size * 0.72) / 2);
    // A clear breath between name and digits (about a third of a digit), but never more than half
    // of the room, so the name does not drift back up to the edge.
    const room = digitsTop - nameBottom;
    const gap = Math.min(Math.max(28, size * 0.3), room / 2);
    heading.style.setProperty('--name-drop', `${Math.max(0, Math.round(room - gap))}px`);
}

// Reels spin up only the first time this timer's clock appears; later changes roll quietly.
function reelOptions(current) {
    return { down: isCountdown(current.timer), entrance: !current.reelsShown };
}

function renderTime(current, display, valueMs) {
    const total = Math.floor(valueMs / 1000);
    const days = Math.floor(total / 86400);
    const showDays = displayMode === 'normal' && days > 0;
    let parts = current.displayParts;

    if (!parts || parts.mode !== displayMode || parts.showDays !== showDays) {
        const unit = text => `<span class="timer-unit">${text}</span>`;
        const dayMarkup = showDays ? `<span class="timer-clock-part"><span data-days></span>${unit('일')} </span>` : '';
        const minutesMarkup = displayMode === 'minutes' ? `<span class="timer-clock-part"><span data-minutes></span>${unit('분')} </span>` : '';
        const secondsUnit = displayMode === 'normal' ? '' : unit('초');
        // Hundredths only in the normal clock; minute and second counts stay whole.
        const fractionMarkup = displayMode === 'normal' ? '<span class="timer-ms" data-fraction></span>' : '';
        display.innerHTML = `<span class="timer-clock" aria-hidden="true">${dayMarkup}${minutesMarkup}<span class="timer-clock-part"><span data-time></span>${fractionMarkup}${secondsUnit}</span></span>`;
        parts = current.displayParts = {
            mode: displayMode, showDays,
            clock: display.firstElementChild,
            days: display.querySelector('[data-days]'),
            minutes: display.querySelector('[data-minutes]'),
            time: display.querySelector('[data-time]'),
            fraction: display.querySelector('[data-fraction]')
        };
        clockFitObserver.disconnect();
        clockFitObserver.observe(display);
        clockFitObserver.observe(parts.clock);
    }

    if (parts.total !== total) {
        const minutes = Math.floor(total / 60);
        const seconds = total % 60;
        const hours = Math.floor(total / 3600) % 24;
        let label;
        // Count grouping separators in the initial width estimate.
        let fit = 5.5;
        if (displayMode === 'seconds') {
            const formattedSeconds = clockNumber.format(total);
            setReels(parts.time, formattedSeconds, reelOptions(current));
            label = `${formattedSeconds}초`;
            fit = formattedSeconds.length * 0.65 + 1.45;
        } else if (displayMode === 'minutes') {
            const formattedMinutes = clockNumber.format(minutes);
            setReels(parts.minutes, formattedMinutes, reelOptions(current));
            setReels(parts.time, pad(seconds), reelOptions(current));
            label = `${formattedMinutes}분 ${seconds}초`;
            fit = (formattedMinutes.length + 2) * 0.65 + 2;
        } else {
            let dayLabel = '';
            if (parts.days) {
                const formattedDays = clockNumber.format(days);
                setReels(parts.days, formattedDays, reelOptions(current));
                dayLabel = `${formattedDays}일 `;
                fit += formattedDays.length * 0.65 + 0.85;
            }
            setReels(parts.time, clockTime(total), reelOptions(current));
            label = `${dayLabel}${hours}시간 ${minutes % 60}분 ${seconds}초`;
        }
        if (parts.fit !== fit) {
            parts.clock.style.removeProperty('--clock-fit-size');
            display.style.setProperty('--timer-fit', fit);
            parts.fit = fit;
        }
        display.setAttribute('aria-label', label);
        parts.total = total;
    }
    if (parts.fraction) setText(parts.fraction, pad(Math.floor(valueMs / 10) % 100));
    current.reelsShown = true;
}

function clockTime(total) {
    return [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map(pad).join(':');
}

function wholeTime(total) {
    const days = Math.floor(total / 86400);
    return `${days ? `${clockNumber.format(days)}일 ` : ''}${clockTime(total)}`;
}

function updateTimerFrame(current, reading) {
    const display = el('timer-display');
    if (!reading) {
        const loading = current.connection === 'connecting';
        setText(display, '–:––:––');
        display.setAttribute('aria-label', loading ? '시간 불러오는 중' : '시간 정보 없음');
        display.classList.toggle('loading', loading);
        display.classList.remove('loaded');
        display.setAttribute('aria-busy', loading);
        display.style.removeProperty('--timer-fit');
        display.classList.remove('finished');
        show('timer-info', false);
        clockFitObserver.disconnect();
        current.displayParts = undefined;
        current.lastStatus = undefined;
        return;
    }
    if (display.classList.contains('loading')) {
        display.classList.replace('loading', 'loaded');
    }
    if (display.hasAttribute('aria-busy')) display.removeAttribute('aria-busy');
    const timer = current.timer;
    renderTime(current, display, reading.valueMs);
    if (current.lastStatus !== reading.status || current.endAt !== reading.endAt || current.startedAt !== timer.startedAt) {
        display.classList.toggle('finished', reading.status === 'finished');
        const hasClockInfo = reading.endAt || (!isCountdown(timer) && timer.startedAt);
        show('timer-info', Boolean(hasClockInfo));
        el('timer-info').classList.toggle('waiting', reading.status === 'waiting');
        if (hasClockInfo) {
            const label = reading.endAt ? reading.status === 'finished' ? '종료 시각' : '종료 예정' : '시작 시각';
            setText(el('timer-info'), `${label} · ${formatDate(reading.endAt || timer.startedAt)}`);
        }
        changeStatus(current, reading);
        renderControls(current, reading);
        current.lastStatus = reading.status;
        current.endAt = reading.endAt;
        current.startedAt = timer.startedAt;
    }
    handleAlarm(current, reading);
}

function invalidReason(command, timer) {
    if (command.type === 'edit' && command.name.trim().length > MAX_NAME) return 'tooLongName';
    const newEnd = command.type === 'setDeadline' || (command.type === 'edit' && command.targetAt !== undefined);
    return newEnd && timer.mode === 'deadline' ? 'futureRequired' : 'invalidAction';
}

async function performCommand(command, status = el('timer-feedback'), expectedRevision = session?.timer?.revision) {
    const current = session;
    if (!current?.timer || current.busy || (current.isLive && (!current.online || !current.allowed || !navigator.onLine))) return false;
    setText(status, '');
    if (!current.isLive) {
        const next = transitionTimer(current.timer, command, Date.now());
        if (!next) {
            setText(status, errors[invalidReason(command, current.timer)]);
            return false;
        }
        current.timer = next;
        if (current.legacyId) write(`timer_state_${current.legacyId}`, toLegacy(next));
        syncSavedName(current);
        render();
        return true;
    }

    current.busy = true;
    render();
    try {
        const result = await changeLiveTimer({
            roomId: current.roomId, key: current.key, expectedRevision, command
        });
        if (session !== current) return false;
        acceptSnapshot(current, result.timer);
        if (!result.applied) {
            if ((command.type === 'setDeadline' || command.type === 'edit') && result.reason === 'conflict') {
                current.editRevision = current.timer.revision;
            }
            setText(status, errors[result.reason]);
        }
        return result.applied;
    } catch (error) {
        if (session === current) {
            setText(status, message(error, '조작 결과를 확인하지 못했습니다. 최신 상태를 다시 불러옵니다.'));
            if (error.data === 'forbidden') current.allowed = false;
            // Too many commands is not a lost connection: the timer is still live.
            if (error.data !== 'rateLimited') {
                current.online = false;
                if (current.socket) void refreshConnection(current);
            }
        }
        return false;
    } finally {
        current.busy = false;
        if (session === current) render();
    }
}

function getList(key) {
    const value = read(key);
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string') : [];
}

// A renamed timer shows its new name in this device's list too.
function syncSavedName(current) {
    const name = current.timer?.name;
    if (typeof name !== 'string') return;
    const [key, id] = current.isLive ? ['liveTimers', current.roomId] : ['timerList', current.legacyId];
    if (!id) return;
    const list = getList(key);
    const item = list.find(entry => entry.id === id);
    if (item && (item.name ?? '') !== name) write(key, list.map(entry => (entry === item ? { ...entry, name } : entry)));
}

function saveLiveBookmark(timer) {
    const list = getList('liveTimers').filter(item => item.id !== timer.id);
    // It is this device's own now: no longer just one that was opened.
    const viewed = getList(VIEWED_KEY);
    if (viewed.some(item => item.id === timer.id)) write(VIEWED_KEY, viewed.filter(item => item.id !== timer.id));
    return write('liveTimers', [timer, ...list]);
}

// Timers made by someone else that were opened on this device: kept (the most recent 30) so
// they can be found again, in their own list under the saved ones. Each is remembered by the
// link it was opened with. One this device has control of lives in the saved list instead.
const VIEWED_KEY = 'viewedTimers';
const VIEWED_LIMIT = 30;

function viewedTimers() {
    const own = new Set(getList('liveTimers').map(item => item.id));
    return getList(VIEWED_KEY).filter(item => /^[0-9a-f]{32}$/.test(item.id) && !own.has(item.id)
        && typeof item.hash === 'string' && (parseShareHash(item.hash) || parseLiveHash(item.hash)));
}

function rememberViewed(current) {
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
    const time = item.querySelector('.timer-list-time');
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
    if (stopwatch) item.querySelector('.saved-item-icon use').setAttribute('href', '#icon-stopwatch');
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
// open. A plain question each time, not a subscription per row.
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
        const [clock, ...timers] = await Promise.all([
            measureServerClock(),
            ...ids.map(id => getLiveTimer(id).catch(() => undefined))
        ]);
        const offset = Math.round(clock.epoch + performance.now() - clock.at - Date.now());
        timers.forEach((timer, index) => {
            if (timer === undefined) return; // this one could not be asked: keep what is shown
            listStates.set(ids[index], timer ? { timer, offset } : { missing: true });
            if (timer) writeCache(CACHE_KEY, ids[index], { timer, offset });
        });
        listUpdatedAt = -1;
    } catch { /* No server: the list keeps counting from the last state it knew. */ }
}

let listUpdatedAt = -1;
function renderLists(animate = false) {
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
    // The offline copy is at least as recent as what the list knew (an open timer keeps it current).
    const cached = cacheEntries(CACHE_KEY);
    for (const roomId of [...live.map(item => parseLiveHash(item.hash).roomId), ...viewed.map(item => item.id)]) {
        const entry = cached[roomId];
        if (entry?.timer && typeof entry.timer.revision === 'number') {
            listStates.set(roomId, { timer: entry.timer, offset: Number(entry.offset) || 0 });
        }
    }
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

function updateList() {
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

function updateAlarmButton() {
    const enabled = Boolean(audio && audio.state === 'running');
    el('alarm-btn').setAttribute('aria-pressed', enabled);
    el('alarm-icon').setAttribute('href', enabled ? '#icon-bell-off' : '#icon-bell');
    setActionLabel('alarm-btn', 'alarm-label', enabled ? '종료 알림 끄기' : '종료 알림 켜기');
}

async function toggleAlarm() {
    const current = session;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (audio?.state === 'running') {
        try { await audio.close(); } catch { /* The context may already be closed. */ }
        audio = null;
        updateAlarmButton();
        return;
    }
    try {
        if (!Audio) throw new Error();
        audio ??= new Audio();
        const resume = audio.resume();
        if ('Notification' in window && Notification.permission === 'default') {
            void Notification.requestPermission().catch(() => {});
        }
        await resume;
        updateAlarmButton();
    } catch {
        if (session === current) setText(el('timer-feedback'), '이 브라우저에서 종료 알림 소리를 켤 수 없습니다.');
    }
}

function handleAlarm(current, reading) {
    if (current.isLive && !current.online) return;
    if (reading.status === 'running') {
        current.observedEnd = reading.endAt;
        return;
    }
    const alarmDue = reading.status === 'finished' && current.observedEnd && current.observedEnd === reading.endAt;
    current.observedEnd = undefined;
    if (!alarmDue || audio?.state !== 'running') return;
    const start = audio.currentTime;
    for (const delay of [0, 0.35, 0.7]) {
        const tone = audio.createOscillator();
        const gain = audio.createGain();
        const at = start + delay;
        tone.frequency.value = 800;
        tone.connect(gain).connect(audio.destination);
        gain.gain.setValueAtTime(0.25, at);
        gain.gain.exponentialRampToValueAtTime(0.01, at + 0.25);
        tone.start(at);
        tone.stop(at + 0.25);
    }
    if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification('타이머 종료', { body: current.timer.name || '카운트다운이 끝났습니다.' }); } catch { /* Sound remains available. */ }
    }
}

function shareUrl(hash) {
    // Short links use a path (/s/CODE) so link previews can read which timer is shared. Chat apps
    // keep a link's preview for days by its exact address, so each share gets its own stamp
    // (?t=, the second it was made): every share is a new address and gets a fresh preview.
    // The app ignores it (currentRoute reads only the path).
    const code = parseShareHash(hash);
    if (code) {
        const url = new URL(`/s/${code}`, window.location.origin);
        url.searchParams.set('t', Math.floor(Date.now() / 1000).toString(36));
        // The preview shows the time in the unit on screen now (일반 · 분 · 초).
        const unit = { minutes: 'm', seconds: 's' }[displayMode];
        if (unit) url.searchParams.set('u', unit);
        return url.href;
    }
    const url = new URL('/', window.location.origin);
    url.hash = hash;
    return url.href;
}

// Fetch the view link ahead of time so the share sheet can open within the tap.
function prepareShare(current) {
    if (!current?.isLive || !current.roomId || current.viewShare || current.viewSharePending) return;
    current.viewSharePending = createShareLink({ roomId: current.roomId })
        .then(code => {
            current.viewShare ??= code;
            showShortAddress(current);
            if (shareAfterCreate === current.roomId && session === current) {
                shareAfterCreate = null;
                void copyLink();
            }
        })
        .catch(() => {})
        .finally(() => { current.viewSharePending = undefined; });
}

const touchDevice = matchMedia('(pointer: coarse)');

async function linkForCopy(current) {
    const direct = current.isLive ? liveHash(current.roomId) : encodeSnapshot(current.timer);
    try {
        if (current.isLive) {
            current.viewShare ??= await createShareLink({ roomId: current.roomId });
            return { url: shareUrl(shareHash(current.viewShare)) };
        }

        if (direct.length <= shareHash('').length + 22) return { url: shareUrl(direct) };
        const snapshot = direct.slice(2);
        if (current.snapshotShare?.snapshot !== snapshot) current.snapshotShare = { snapshot, nonce: randomHex(16) };
        const saved = current.snapshotShare;
        saved.code ??= await createShareLink({ snapshot, nonce: saved.nonce });
        return { url: shareUrl(shareHash(saved.code)) };
    } catch {
        return { url: shareUrl(direct), fallback: true };
    }
}

// Sharing is always live: a timer kept only on this device (older versions, snapshot links)
// is first created on the server, then its view link is shared.
let shareAfterCreate = null;

// Copy/share confirmation: on screen the share icon turns into a check (markShared); screen
// readers hear the words through a hidden live region.
let toastTimer;
function showToast(text) {
    setText(el('toast-text'), text);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setText(el('toast-text'), ''), 2200);
}

let shareDoneTimer;
function markShared() {
    const button = el('share-btn');
    el('share-icon').setAttribute('href', '#icon-check');
    delete button.dataset.done;
    void button.offsetWidth; // replay the pop when shared twice in a row
    button.dataset.done = '';
    clearTimeout(shareDoneTimer);
    shareDoneTimer = setTimeout(() => {
        delete button.dataset.done;
        el('share-icon').setAttribute('href', '#icon-share');
    }, 1600);
}

async function shareTimer() {
    const current = session;
    if (!current?.timer) return;
    if (!current.isLive) {
        const settings = settingsFromLegacy(current.timer, Date.now());
        const status = el('timer-feedback');
        // Settings the server cannot hold (e.g. under one second) are shared as a snapshot.
        if (!settings) return copyLink();
        shareAfterCreate = await create(settings, status, current) ?? null;
        return;
    }
    // Phones and tablets: the system share sheet, if the link is already prepared.
    if (navigator.share && touchDevice.matches && (!current.isLive || current.viewShare)) {
        const url = current.isLive ? shareUrl(shareHash(current.viewShare)) : null;
        if (url) {
            try {
                await navigator.share({ title: current.timer.name || 'Online Timer', url });
                showToast('공유했습니다');
                markShared();
                return;
            } catch (error) {
                if (error?.name === 'AbortError') return;
            }
        }
    }
    await copyLink();
}

async function copyLink() {
    const current = session;
    if (!current?.timer || current.copying) return;
    current.copying = true;
    const feedback = el('timer-feedback');
    const link = linkForCopy(current);
    try {
        let copied = false;
        try {
            if (navigator.clipboard?.write && window.ClipboardItem) {
                // Reserve clipboard access during the click while the short link is generated.
                const data = link.then(({ url }) => new Blob([url], { type: 'text/plain' }));
                await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
            } else {
                await navigator.clipboard.writeText((await link).url);
            }
            copied = true;
        } catch {
            // The dialog still allows copying if the browser denies clipboard access.
        }

        const { url, fallback } = await link;
        if (session !== current) return;
        const access = current.isLive && current.timer?.hasPin ? '조작하려면 암호가 필요합니다.' : '';
        if (!copied) {
            setText(el('copy-title'), el('share-label').textContent);
            setText(el('copy-description'), access ? `아래 링크를 선택해 복사하세요. ${access}` : '아래 링크를 선택해 복사하세요.');
            el('copy-value').value = url;
            focusOpener('share-btn');
            el('copy-dialog').showModal();
            el('copy-value').select();
        }
        if (copied) {
            showToast(access ? '링크를 복사했습니다 · 조작은 암호로' : '링크를 복사했습니다');
            markShared();
        }
        setText(feedback, fallback ? '짧은 링크를 만들 수 없어 원래 주소를 사용합니다.' : '');
    } catch {
        if (session === current) setText(feedback, '공유 링크를 만들 수 없습니다. 다시 시도하세요.');
    } finally {
        current.copying = false;
    }
}

// What the clock shows right now, as pieces for the picture (timer-image.js): digits, the
// small hundredths, unit words, and the gaps between parts.
function clockPieces() {
    const pieces = [];
    for (const part of el('timer-display').querySelectorAll('.timer-clock-part')) {
        if (pieces.length) pieces.push({ kind: 'gap' });
        for (const node of part.children) {
            const kind = node.classList.contains('timer-unit') ? 'unit' : node.classList.contains('timer-ms') ? 'fraction' : 'digits';
            pieces.push({ kind, text: kind === 'fraction' ? `.${node.textContent}` : node.textContent });
        }
    }
    return pieces;
}

// Copies a picture of the timer as it stands to the clipboard (not a file: it is pasted
// straight into a chat or a document).
async function copyScreenshot() {
    const current = session;
    const feedback = el('timer-feedback');
    if (!current?.timer || current.copyingImage) return;
    if (!navigator.clipboard?.write || !window.ClipboardItem) {
        setText(feedback, '이 브라우저에서는 이미지를 클립보드에 복사할 수 없습니다.');
        return;
    }
    current.copyingImage = true;
    try {
        const page = getComputedStyle(document.body);
        const info = el('timer-info');
        const image = timerImage({
            name: el('timer-name-display').textContent,
            meta: el('timer-type-label').textContent,
            pieces: clockPieces(),
            info: info.classList.contains('hidden') ? '' : info.textContent,
            site: window.location.host,
            colors: {
                bg: page.getPropertyValue('--bg').trim(),
                text: page.getPropertyValue('--text').trim(),
                muted: page.getPropertyValue('--muted').trim(),
                faint: page.getPropertyValue('--faint').trim(),
                digits: getComputedStyle(el('timer-display')).color
            },
            fonts: { ui: page.fontFamily, digits: page.getPropertyValue('--font-digits').trim() }
        });
        // The promise goes to the clipboard during the click itself (Safari allows nothing later).
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
        if (session !== current) return;
        setText(feedback, '');
        showToast('스크린샷을 복사했습니다');
        markShared();
    } catch {
        if (session === current) setText(feedback, '스크린샷을 복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하세요.');
    } finally {
        current.copyingImage = false;
    }
}

function setDisplayMode(mode) {
    displayMode = mode;
    for (const value of displayModes) {
        const button = el(`mode-${value}-btn`);
        button.setAttribute('aria-pressed', mode === value);
    }
}

function applyTheme(dark) {
    document.body.classList.toggle('dark-mode', dark);
    el('theme-toggle').setAttribute('aria-pressed', dark);
}

// Switching themes: ink spreads from the theme button until it covers the farthest corner, and
// under it the page already shows the other theme. The first paint does not animate.
//
// The ink is a pane over the page that inverts what is behind it (style.css, .theme-ink), not a
// picture of the page: everything under it stays live, so the running digits, the tilt and the
// background light carry on through the change without a hitch. (It used to be a View
// Transition, which freezes the page into a picture; Safari took about 0.1s over that, and the
// part not yet covered stood still until the ink reached it.) A black-and-white page inverted
// is its other theme to within a few shades; when the ink has covered everything the real theme
// takes its place and the pane goes.
let themeFade;
let settleTheme = null; // finishes the change under way at once
const inkSupported = CSS.supports('backdrop-filter', 'invert(1)') || CSS.supports('-webkit-backdrop-filter', 'invert(1)');
function setTheme(theme, animate = false) {
    settleTheme?.();
    const dark = theme === 'dark';
    if (document.body.classList.contains('dark-mode') === dark) return applyTheme(dark);
    if (!animate || reducedMotion.matches) return applyTheme(dark);
    // Menus and dialogs are drawn above everything, the ink included: with one open, fade instead.
    if (inkSupported && !document.querySelector('dialog[open], :popover-open')) {
        const button = el('theme-toggle').getBoundingClientRect();
        const x = button.width ? button.left + button.width / 2 : innerWidth / 2;
        const y = button.height ? button.top + button.height / 2 : innerHeight / 2;
        const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 64;
        const root = document.documentElement;
        root.style.setProperty('--reveal-x', `${x}px`);
        root.style.setProperty('--reveal-y', `${y}px`);
        root.style.setProperty('--reveal-size', `${radius * 2}px`);
        root.classList.add('theme-reveal');
        const ink = document.createElement('div');
        ink.className = 'theme-ink';
        ink.setAttribute('aria-hidden', 'true');
        el('app').append(ink);
        const settle = () => {
            if (settleTheme !== settle) return;
            settleTheme = null;
            clearTimeout(late);
            // The real colours take over in one step: nothing fades from the old ones (the
            // digits would pass through grey), since the ink has already shown the change.
            root.classList.add('theme-swap');
            applyTheme(dark);
            ink.remove();
            root.classList.remove('theme-reveal');
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (!settleTheme) root.classList.remove('theme-swap');
            }));
        };
        settleTheme = settle;
        ink.addEventListener('animationend', settle);
        // Should the animation never report its end (a hidden tab), do not leave the pane up.
        const late = setTimeout(settle, 1500);
        return;
    }
    document.documentElement.classList.add('theme-fading');
    applyTheme(dark);
    clearTimeout(themeFade);
    themeFade = setTimeout(() => document.documentElement.classList.remove('theme-fading'), 450);
}

const systemTheme = () => (colors.matches ? 'dark' : 'light');
const THEME_KEY = 'theme';

// Every visit opens in the device's dark/light setting. A theme picked with the button lasts
// for this tab only (reloads included) and only while it differs from the device setting.
function rememberTheme(theme) {
    try {
        if (theme === systemTheme()) sessionStorage.removeItem(THEME_KEY);
        else sessionStorage.setItem(THEME_KEY, theme);
    } catch { /* Private browsing may block storage. */ }
}

function forgetTheme() {
    try { sessionStorage.removeItem(THEME_KEY); } catch { /* nothing stored */ }
}

function preferredTheme() {
    // Older versions kept the pick forever, which stopped the site following the device.
    try { localStorage.removeItem(THEME_KEY); } catch { /* storage blocked */ }
    let picked;
    try { picked = sessionStorage.getItem(THEME_KEY); } catch { /* storage blocked */ }
    return picked === 'dark' || picked === 'light' ? picked : systemTheme();
}

function renderFrame() {
    if (session?.timer && (!session.isLive || session.clock)) updateTimerFrame(session, timerReading(session.timer, nowFor(session)));
    else if (!session) updateList();
}

function tick() {
    renderFrame();
    requestAnimationFrame(tick);
}

el('type-countdown').onclick = () => { type = 'countdown'; updateForm(true); };
el('type-stopwatch').onclick = () => { type = 'stopwatch'; updateForm(true); };
el('mode-duration').onclick = () => { countdownMode = 'duration'; updateForm(true); };
el('mode-target').onclick = () => { countdownMode = 'deadline'; updateForm(true); };
el('sw-mode-immediate').onclick = () => { stopwatchMode = 'immediate'; updateForm(true); };
el('sw-mode-target').onclick = () => { stopwatchMode = 'scheduled'; updateForm(true); };
window.addEventListener('resize', stopFormResize);
reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    stopFormResize();
    for (const animation of el('timer-list-section').getAnimations({ subtree: true })) animation.cancel();
});
// Presets always add their time (+1시간 then +30분 gives 1:30:00 on top of what is there).
// 초기화 clears to zero.

function durationSeconds() {
    return Number(el('countdown-hours').value) * 3600 + Number(el('countdown-minutes').value) * 60
        + Number(el('countdown-seconds').value);
}

function setDuration(total) {
    const seconds = Math.max(0, Math.min(MAX_DURATION_MS / 1000, total));
    el('countdown-hours').value = pad(Math.floor(seconds / 3600));
    el('countdown-minutes').value = pad(Math.floor(seconds / 60) % 60);
    el('countdown-seconds').value = pad(seconds % 60);
}

for (const button of document.querySelectorAll('[data-minutes]')) {
    button.addEventListener('click', () => setDuration(durationSeconds() + Number(button.dataset.minutes) * 60));
}
el('duration-reset').addEventListener('click', () => setDuration(0));

el('create-form').onsubmit = event => {
    event.preventDefault();
    try {
        void create(withPin(formSettings()), el('create-status'));
    } catch (error) {
        setText(el('create-status'), message(error, '타이머 설정을 확인하세요.'));
    }
};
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
el('back-to-home').onclick = () => {
    history.pushState(null, '', `/${window.location.search}`);
    routeChanged();
};
el('retry-btn').onclick = openRoute;
el('reset-btn').onclick = () => performCommand({ type: 'reset' });
el('restart-btn').onclick = () => performCommand({ type: 'restart' });
el('toggle-btn').onclick = event => performCommand({ type: event.currentTarget.dataset.command });
// Edit: the name of any timer, and the end time of an end-time countdown.
el('edit-timer-btn').onclick = () => {
    const current = session;
    if (!current?.timer) return;
    const deadline = current.timer.mode === 'deadline';
    current.editRevision = current.timer.revision;
    current.editTarget = deadline ? current.timer.targetAt : undefined;
    setText(el('edit-title'), el('edit-label').textContent);
    el('edit-name').value = current.timer.name ?? '';
    el('edit-target-fields').hidden = !deadline;
    el('edit-target-fields').disabled = !deadline;
    if (deadline) fillDate('new-target', current.timer.targetAt > 0 ? current.timer.targetAt : nextWholeHour(nowFor(current)));
    setText(el('edit-feedback'), '');
    el('edit-timer-btn').focus({ preventScroll: true });
    el('edit-dialog').showModal();
};
el('cancel-edit-btn').onclick = () => el('edit-dialog').close();
el('edit-form').onsubmit = async event => {
    event.preventDefault();
    const current = session;
    const dialog = el('edit-dialog');
    const status = el('edit-feedback');
    const button = el('confirm-edit-btn');
    if (button.disabled || !current?.timer) return;
    button.disabled = true;
    try {
        const name = el('edit-name').value.trim();
        const command = { type: 'edit', name };
        if (current.timer.mode === 'deadline') {
            const targetAt = dateFromFields('new-target');
            // Only send a new end time when it changed: a finished timer can still be renamed.
            if (Math.floor(targetAt / 1000) !== Math.floor((current.editTarget ?? 0) / 1000)) command.targetAt = targetAt;
        }
        if (name === (current.timer.name ?? '') && command.targetAt === undefined) {
            dialog.close();
            return;
        }
        const applied = await performCommand(command, status, current.editRevision);
        if (session !== current || !dialog.open) return;
        if (applied) dialog.close();
        else if (current.isLive && !current.online) setText(status, '연결이 복구된 뒤 다시 저장하세요.');
    } catch (error) {
        setText(status, message(error, errors.invalidDate));
    } finally {
        button.disabled = false;
    }
};
// Before sharing a timer without a passcode, suggest setting one (once per timer per visit).
function canSetPin(current) {
    const timer = current?.timer;
    if (!timer || timer.hasPin) return false;
    const owner = current.isLive && current.allowed && ACCESS_KEY.test(current.key ?? '');
    return owner || Boolean(!current.isLive && settingsFromLegacy(timer, Date.now()));
}

let shareAfterPin = false;
el('share-shot-btn').onclick = () => void copyScreenshot();
el('share-link-btn').onclick = () => {
    const current = session;
    if (!canSetPin(current) || current.pinSuggested) return shareTimer();
    current.pinSuggested = true;
    focusOpener('share-btn');
    el('share-pin-dialog').returnValue = '';
    el('share-pin-dialog').showModal();
};
el('share-without-pin').onclick = event => {
    event.preventDefault();
    el('share-pin-dialog').close('skip');
    void shareTimer();
};
el('share-set-pin').onclick = event => {
    event.preventDefault();
    el('share-pin-dialog').close('pin');
    shareAfterPin = true;
    el('pin-btn').click();
};

// Passcode: viewers unlock control, the creator sets or changes it.
function pinValue(id) {
    const pin = el(id).value.trim();
    if (!CONTROL_PIN.test(pin)) throw new Error('invalidPin');
    return pin;
}

function lockMessage(retryAt) {
    const time = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' }).format(retryAt);
    return `시도가 많아 잠겼습니다. ${time} 이후에 다시 시도하세요.`;
}

el('unlock-btn').onclick = () => {
    el('unlock-pin').value = '';
    setText(el('unlock-feedback'), '');
    focusOpener('unlock-btn');
    el('unlock-dialog').showModal();
};
el('cancel-unlock-btn').onclick = () => el('unlock-dialog').close();
el('unlock-form').onsubmit = async event => {
    event.preventDefault();
    const current = session;
    const status = el('unlock-feedback');
    const button = el('confirm-unlock-btn');
    if (button.disabled || !current?.roomId) return;
    button.disabled = true;
    try {
        const result = await unlockLiveTimer(current.roomId, pinValue('unlock-pin'));
        if (session !== current) return;
        if (result.ok) {
            const hash = shareHash(result.code);
            saveLiveBookmark({ id: current.roomId, hash, name: current.timer?.name ?? '', mode: current.timer?.mode });
            el('unlock-dialog').close();
            window.location.replace(hash);
            return;
        }
        el('unlock-pin').value = '';
        setText(status, result.reason === 'locked' ? lockMessage(result.retryAt)
            : result.reason === 'wrong' ? `암호가 맞지 않습니다. 남은 시도 ${result.remaining}회`
            : '이 타이머에는 조작 암호가 설정되어 있지 않습니다.');
    } catch (error) {
        setText(status, message(error, '확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
    } finally {
        button.disabled = false;
    }
};

function openPinDialog() {
    el('new-pin').value = '';
    setText(el('pin-feedback'), '');
    setText(el('pin-title'), session?.timer?.hasPin ? '조작 암호 변경' : '조작 암호 설정');
    show('clear-pin-btn', Boolean(session?.timer?.hasPin));
    focusOpener('pin-btn');
    el('pin-dialog').showModal();
}

// For a timer kept only on this device: create it on the server, then ask for the passcode.
let pinAfterCreate = null;
el('pin-btn').onclick = async () => {
    const current = session;
    if (!current?.timer) return;
    if (current.isLive) return openPinDialog();
    const settings = settingsFromLegacy(current.timer, Date.now());
    if (settings) pinAfterCreate = await create(settings, el('timer-feedback'), current) ?? null;
};
el('cancel-pin-btn').onclick = () => el('pin-dialog').close();
// Closing the passcode dialog any way ends a pending "set a passcode, then share".
el('pin-dialog').addEventListener('close', () => { shareAfterPin = false; });

async function savePin(pin) {
    const current = session;
    const status = el('pin-feedback');
    if (!current?.roomId) return;
    for (const id of ['save-pin-btn', 'clear-pin-btn']) el(id).disabled = true;
    try {
        await setLivePin(current.roomId, current.key, pin);
        if (session !== current) return;
        const share = shareAfterPin && pin !== null;
        el('pin-dialog').close();
        setText(el('timer-feedback'), pin === null ? '조작 암호를 해제했습니다.' : '조작 암호를 저장했습니다. 보기 링크와 함께 알려 주세요.');
        if (share) void shareTimer();
    } catch (error) {
        setText(status, message(error, '저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
    } finally {
        for (const id of ['save-pin-btn', 'clear-pin-btn']) el(id).disabled = false;
    }
}

el('pin-form').onsubmit = event => {
    event.preventDefault();
    try {
        void savePin(pinValue('new-pin'));
    } catch (error) {
        setText(el('pin-feedback'), message(error, errors.invalidPin));
    }
};
el('clear-pin-btn').onclick = () => savePin(null);

// Passcode fields take digits only.
for (const id of ['control-pin-input', 'unlock-pin', 'new-pin']) {
    el(id).addEventListener('input', event => {
        const digits = event.target.value.replace(/\D/g, '').slice(0, 12);
        if (digits !== event.target.value) event.target.value = digits;
    });
}
// F opens and closes fullscreen on a timer, like a video player (KeyF, so a Korean keyboard
// layout's ㄹ works too). Not while typing, with a modifier held, or with a dialog open.
document.addEventListener('keydown', event => {
    if (event.code !== 'KeyF' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (el('timer-view').classList.contains('hidden') || el('fullscreen-btn').classList.contains('hidden')
        || document.querySelector('.dialog[open]')) return;
    event.preventDefault();
    el('fullscreen-btn').click();
});
el('fullscreen-btn').onclick = async () => {
    try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await el('app').requestFullscreen();
    } catch {
        setText(el('timer-feedback'), '이 화면에서 전체 화면을 열 수 없습니다.');
    }
};
document.addEventListener('fullscreenchange', () => {
    const fullscreen = document.fullscreenElement === el('app');
    el('fullscreen-icon').setAttribute('href', fullscreen ? '#icon-minimize' : '#icon-maximize');
    setActionLabel('fullscreen-btn', 'fullscreen-label', fullscreen ? '전체 화면 닫기' : '전체 화면');
    scheduleCorner(); // only the theme button stays, over a new layout
    // In fullscreen tapping the digits is the only way to change the unit: offer the hint there
    // too (it still plays at most once a visit). Leaving fullscreen stops one that is playing.
    cancelClockHint();
    if (fullscreen) scheduleClockHint(clockPreview);
});
el('alarm-btn').onclick = toggleAlarm;
function changeDisplayMode(mode) {
    if (mode === displayMode) return;
    setDisplayMode(mode);
    // The clock is rebuilt in the new unit: spin it in like on entry, and redraw now so the
    // previous unit's layout never shows for a frame.
    if (session) session.reelsShown = false;
    renderFrame();
}
for (const mode of displayModes) {
    el(`mode-${mode}-btn`).onclick = () => {
        changeDisplayMode(mode);
        dispatchEvent(new Event('clock-mode-gesture'));
    };
}
// Tapping the digits steps through the units (일반 → 분 → 초 → 일반); in fullscreen, where the
// unit buttons are hidden, this is the only way.
// A tap is a press and release on the digits without moving (pointerup, not click: a press that
// stops the hint rebuilds the digits under the finger, and the browser then sends no click).
let clockPress = null;
el('timer-display').addEventListener('pointerdown', event => {
    clockPress = event.isPrimary && event.button === 0 && event.target.closest?.('.timer-clock')
        ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null;
});
el('timer-display').addEventListener('pointercancel', () => { clockPress = null; });
el('timer-display').addEventListener('pointerup', event => {
    const press = clockPress;
    clockPress = null;
    const display = el('timer-display');
    if (!press || press.id !== event.pointerId || !session?.timer || display.classList.contains('loading')) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) return; // a drag, not a tap
    changeDisplayMode(displayModes[(displayModes.indexOf(displayMode) + 1) % displayModes.length]);
    dispatchEvent(new Event('clock-mode-gesture'));
});
// For the hint over the digits (guide-hint.js): show units for a moment, then put yours back.
const clockPreview = {
    clock: () => el('timer-display').querySelector('.timer-clock'),
    mode: () => displayMode,
    show: mode => changeDisplayMode(mode)
};
el('help-btn').onclick = () => openGuide(clockPreview);

// The help + theme pair sits in the bottom-right corner of what is visible right now (the visual
// viewport shrinks for the on-screen keyboard and moves with pinch zoom, while position: fixed
// follows the layout viewport). When a button, field or text is under that corner, the pair
// slides up to the nearest spot on the right edge where it covers nothing; only when no such
// spot is on screen does it stay in the corner over the content. While you type on a touch
// screen it steps aside.
const CORNER_OBSTACLES = 'button, a[href], input, select, textarea, label, h1, h2, h3, p, li, #timer-display, .timer-clock, .segmented';
const CORNER_GAP = 8;
let cornerFrame = 0;
let cornerLift = 0;

function cornerObstacles(corner, top, bottom) {
    const rects = [];
    for (const element of el('app').querySelectorAll(CORNER_OBSTACLES)) {
        if (corner.contains(element) || element.closest('dialog:not([open]), [popover]:not(:popover-open)')) continue;
        // In fullscreen the display box fills the whole middle of the screen; only the digits count.
        if (element.id === 'timer-display' && document.fullscreenElement) continue;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.bottom < top || rect.top > bottom) continue;
        if (!element.checkVisibility({ visibilityProperty: true })) continue;
        if (getComputedStyle(element).clipPath === 'inset(50%)') continue;
        rects.push(rect);
    }
    return rects;
}

function placeCorner() {
    cornerFrame = 0;
    const corner = el('corner-actions');
    const view = window.visualViewport;
    const offsetBottom = view ? Math.max(0, innerHeight - (view.offsetTop + view.height)) : 0;
    const offsetRight = view ? Math.max(0, innerWidth - (view.offsetLeft + view.width)) : 0;
    corner.style.setProperty('--corner-bottom', `${Math.round(offsetBottom)}px`);
    corner.style.setProperty('--corner-right', `${Math.round(offsetRight)}px`);
    const typing = touchDevice.matches && document.activeElement?.matches('input:not([type="button"], [type="checkbox"]), textarea');
    corner.toggleAttribute('data-away', Boolean(typing));
    if (!corner.checkVisibility()) return;

    // Where the corner spot is, without any lift: from the resolved insets, not the (moving) box.
    const style = getComputedStyle(corner);
    const width = corner.offsetWidth;
    const height = corner.offsetHeight;
    const right = innerWidth - parseFloat(style.right);
    const left = right - width;
    const naturalBottom = innerHeight - parseFloat(style.bottom);
    const visibleTop = (view?.offsetTop ?? 0) + CORNER_GAP;
    const obstacles = cornerObstacles(corner, visibleTop, naturalBottom).filter(rect =>
        rect.right > left - CORNER_GAP && rect.left < right + CORNER_GAP);

    // The lowest spot, from the corner upwards, whose box (plus a small gap) touches nothing.
    let lift = 0;
    let found = false;
    while (naturalBottom - lift - height >= visibleTop) {
        const bottom = naturalBottom - lift;
        const top = bottom - height;
        const blocking = obstacles.filter(rect => rect.bottom > top - CORNER_GAP && rect.top < bottom + CORNER_GAP);
        if (!blocking.length) { found = true; break; }
        // Jump straight above the highest thing in the way instead of stepping pixel by pixel.
        lift = naturalBottom - (Math.min(...blocking.map(rect => rect.top)) - CORNER_GAP);
    }
    lift = found ? Math.round(lift) : 0;
    corner.toggleAttribute('data-crowded', !found);
    // What is under the corner drifts a few pixels with the tilt (tilt.js). A lift this close to
    // the current one need not be taken while the current place still touches nothing: stay
    // put, do not hop.
    if (lift && cornerLift && Math.abs(lift - cornerLift) < CORNER_GAP) {
        const bottom = naturalBottom - cornerLift;
        if (!obstacles.some(rect => rect.bottom > bottom - height && rect.top < bottom)) return;
    }
    if (lift !== cornerLift) {
        cornerLift = lift;
        corner.style.setProperty('--corner-lift', `${lift}px`);
    }
}

function scheduleCorner() {
    cornerFrame ||= requestAnimationFrame(placeCorner);
}

window.visualViewport?.addEventListener('resize', scheduleCorner);
window.visualViewport?.addEventListener('scroll', scheduleCorner);
window.addEventListener('resize', scheduleCorner);
window.addEventListener('scroll', scheduleCorner, { passive: true });
el('app').addEventListener('scroll', scheduleCorner, { passive: true }); // fullscreen scrolls #app
document.addEventListener('focusin', scheduleCorner);
document.addEventListener('focusout', scheduleCorner);
// Content that appears, moves or changes size under the corner: lists, messages, other views.
new ResizeObserver(scheduleCorner).observe(document.body);
// (The ticking digits change every frame without moving anything: ignore them.)
new MutationObserver(records => {
    if (records.some(record => !record.target.closest?.('#timer-display, .dial-reels, .reel')
        && !record.target.parentElement?.closest('#timer-display, .dial-reels'))) scheduleCorner();
}).observe(el('app'), {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'inert']
});
// Entry animations move things into place: check again once they land.
document.addEventListener('animationend', scheduleCorner, true);
document.addEventListener('transitionend', event => { if (event.target !== el('corner-actions')) scheduleCorner(); }, true);
document.fonts?.ready.then(scheduleCorner);
placeCorner();
el('theme-toggle').onclick = () => {
    settleTheme?.(); // a change still spreading counts as made
    const next = document.body.classList.contains('dark-mode') ? 'light' : 'dark';
    setTheme(next, true);
    rememberTheme(next);
};
// Changing the device's dark/light setting always wins: drop any earlier pick and follow it.
colors.addEventListener('change', () => {
    forgetTheme();
    setTheme(systemTheme(), true);
});
function showRoute() {
    openRoute();
    window.scrollTo(0, 0);
    if (document.fullscreenElement === el('app')) el('app').scrollTop = 0;
    el(currentRoute() ? 'timer-name-display' : 'create-title').focus({ preventScroll: true });
}

// Between the list and a timer, the screens cross-fade and the timer's name travels: from its
// row in the list to the heading, growing on the way, and back again on leaving (View
// Transitions; without them, or with reduced motion, the screen simply changes).
// `routeMove` is set while such a move is being drawn: { name } is the name to show in the
// heading before the timer itself has loaded.
const MOVING_NAME = 'timer-name';
let routeMove = null;
let routeTransition;
let movingName = null; // the element holding the travelling name on the new screen

function savedNameFor(key) {
    const row = [...el('timer-list-section').querySelectorAll('.timer-list-item')].find(item => item.dataset.key === key);
    return row && !row.closest('[inert]') ? row.querySelector('.timer-list-name') : null;
}

function routeChanged() {
    const route = currentRoute();
    if (route === lastRoute) return; // hashchange and popstate can both report one move
    const entering = !lastRoute && route;
    const leaving = lastRoute && !route;
    // Taken as handled from here on. A link click reports the same move twice (popstate, then
    // hashchange) and the screen changes a frame later, inside the transition: without this the
    // second report started another transition over the first, from the screen already changed.
    lastRoute = route;
    if (!document.startViewTransition || reducedMotion.matches || !(entering || leaving)
        || document.documentElement.classList.contains('theme-reveal') || document.fullscreenElement) {
        showRoute();
        return;
    }
    // A move still being drawn gives way to this one, and gives its name back first.
    routeTransition?.skipTransition();
    if (movingName) movingName.style.viewTransitionName = '';
    movingName = null;
    const heading = el('timer-name-display');
    // The row this move starts from or ends at: by its link when entering, by the open timer when leaving.
    const link = entering && [...el('timer-list-section').querySelectorAll('.timer-list-info')]
        .find(item => item.getAttribute('href') === route);
    const key = leaving && session && (session.isLive ? session.roomId && `live:${session.roomId}` : session.legacyId && `local:${session.legacyId}`);
    const from = entering ? link && savedNameFor(link.parentElement.dataset.key) : heading;
    if (from) from.style.viewTransitionName = MOVING_NAME;
    const root = document.documentElement;
    const transition = document.startViewTransition(() => {
        if (from) from.style.viewTransitionName = '';
        routeMove = { name: entering && from ? from.textContent : undefined };
        root.classList.add('route-moving');
        try {
            showRoute();
        } finally {
            routeMove = null;
        }
        const to = entering ? from && heading : key ? savedNameFor(key) : null;
        if (to) to.style.viewTransitionName = MOVING_NAME;
        movingName = to;
    });
    routeTransition = transition;
    transition.finished.catch(() => {}).finally(() => {
        if (routeTransition !== transition) return;
        routeTransition = undefined;
        if (movingName) movingName.style.viewTransitionName = '';
        movingName = null;
        root.classList.remove('route-moving');
    });
    transition.ready.catch(() => {}); // skipped (a second move, a hidden tab): nothing to report
}
window.addEventListener('hashchange', routeChanged);
window.addEventListener('popstate', routeChanged);
window.addEventListener('offline', () => {
    if (!session?.isLive) return;
    session.online = false;
    session.connection = 'offline';
    session.observedEnd = undefined;
    session.syncVersion = (session.syncVersion ?? 0) + 1;
    render();
});
window.addEventListener('online', () => {
    if (session?.isLive && session.socket) {
        clearTimeout(session.retryTimer);
        void refreshConnection(session);
    }
});
document.addEventListener('visibilitychange', () => {
    const current = session;
    if (document.hidden || !current?.online) return;
    measureServerClock().then(clock => {
        if (current === session && current.online) current.clock = clock;
    }).catch(() => {});
});
window.addEventListener('storage', () => {
    if (!session) renderLists(true);
});

for (const button of document.querySelectorAll('[data-tooltip]')) {
    button.addEventListener('pointerenter', event => {
        // A mouse, or a pencil hovering over an iPad (not one touching it).
        if (event.pointerType === 'mouse' || (event.pointerType === 'pen' && event.buttons === 0)) showTooltip(button, 'hover');
    });
    button.addEventListener('pointerleave', () => {
        if (tooltipTrigger === button && !button.matches(':focus-visible')) hideTooltip();
    });
    button.addEventListener('focus', () => {
        if (button.matches(':focus-visible')) showTooltip(button, 'focus');
    });
    button.addEventListener('blur', () => {
        if (tooltipTrigger === button) hideTooltip();
    });
}
window.addEventListener('resize', hideTooltip);
// Scrolling moves the button away from its tooltip: a keyboard-focus tooltip follows it (focus
// itself can scroll the page), a hover tooltip goes.
document.addEventListener('scroll', () => {
    const trigger = tooltipTrigger;
    if (trigger && el('action-tooltip').dataset.visible === 'focus' && trigger.matches(':focus-visible')) showTooltip(trigger, 'focus');
    else hideTooltip();
}, { capture: true, passive: true });
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && tooltipTrigger) hideTooltip();
});
// Unit switches keep the menu open to show the change; every other action closes it.
el('timer-menu').addEventListener('click', event => {
    if (event.target.closest('.menu-item')) el('timer-menu').hidePopover();
});
el('share-menu').addEventListener('click', event => {
    if (event.target.closest('.menu-item')) el('share-menu').hidePopover();
});
el('timer-display').addEventListener('animationend', event => {
    if (event.animationName === 'clock-ready') el('timer-display').classList.remove('loaded');
});

const defaultTargetAt = nextWholeHour(Date.now());
fillDate('target', defaultTargetAt);
fillDate('sw-target', defaultTargetAt);
updateForm();
setDisplayMode(displayMode);
setTheme(preferredTheme());
openRoute();
el('landing-view').inert = false;
requestAnimationFrame(tick);
