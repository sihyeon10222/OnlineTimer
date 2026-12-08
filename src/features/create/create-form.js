// The create form: timer or stopwatch, how it is set, presets, and its settings.
import { CONTROL_PIN, MAX_DURATION_MS } from '../../../shared/timer-model.js';
import { dateFromFields } from '../../lib/date-fields.js';
import { el, motionTiming, reducedMotion, setText, show } from '../../lib/dom.js';
import { pad } from '../../lib/format.js';
import { message } from '../../lib/messages.js';
import { create } from './create-timer.js';

let type = 'countdown';
let countdownMode = 'duration';
let stopwatchMode = 'immediate';
let formResize;

export function stopFormResize() {
    formResize?.cancel();
    formResize = undefined;
    delete el('create-options').dataset.resizing;
}

export function updateForm(animate = false) {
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

export function initCreateForm() {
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
}
