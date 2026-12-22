// The timer screen: heading, status line, controls and clock frame.
import { settingsFromLegacy } from '../../../shared/legacy.js';
import { ACCESS_KEY, isCountdown, timerReading } from '../../../shared/timer-model.js';
import { requestFrame } from '../../app/loop.js';
import { openRoute } from '../../app/router.js';
import { nowFor } from '../../app/session.js';
import { state } from '../../app/state.js';
import { el, setText, show } from '../../lib/dom.js';
import { formatDate } from '../../lib/format.js';
import { modeNames, siteTitle, statusNames } from '../../lib/messages.js';
import { setActionLabel } from '../../ui/tooltip.js';
import { handleAlarm, keepAwake, updateAlarmButton } from './alarm.js';
import { clockFitObserver, renderTime } from './clock.js';

// Actions inside the closed timer menu cannot take focus, so dialogs return it to the menu button.
export function focusOpener(id) {
    const button = el(id);
    (button.checkVisibility() ? button : el('timer-menu-btn')).focus({ preventScroll: true });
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
    // The tab carries a server timer's name and state, as its link preview does (api/share.js).
    if (!current.isLive) document.title = siteTitle;
    else if (reading) document.title = `${current.timer.name || modeNames[current.timer.mode]} · ${statusNames[reading.status]}`;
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

export function render() {
    if (!state.session) return;
    const current = state.session;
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
    if (current.allowed && state.unstoredLink === current.hash) {
        setText(el('timer-feedback'), '이 기기의 목록에 저장할 수 없습니다. 조작 또는 관리 링크를 보관하세요.');
        state.unstoredLink = null;
    }
    updateAlarmButton();
    changeStatus(current, reading);
    renderControls(current, reading);
    updateTimerFrame(current, reading);
}

export function updateTimerFrame(current, reading) {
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
        keepAwake(false); // deleted while its tab was hidden: nothing is going to ring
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
    if (reading.status === 'running' || reading.status === 'waiting') requestFrame(reading.endAt && reading.valueMs);
}

export function initTimerView() {
    el('retry-btn').onclick = openRoute;

    // Unit switches keep the menu open to show the change; every other action closes it.
    el('timer-menu').addEventListener('click', event => {
        if (event.target.closest('.menu-item')) el('timer-menu').hidePopover();
    });

    el('timer-display').addEventListener('animationend', event => {
        if (event.animationName === 'clock-ready') el('timer-display').classList.remove('loaded');
    });
}
