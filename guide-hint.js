// A short, one-off hint on the create screen: a finger (touch) or a mouse wheel (pointer)
// moves over the minutes and the minutes really roll, showing that the digits can be changed
// by dragging or scrolling. It never blocks input and backs off as soon as you do anything.
import { previewDial } from './time-input.js';

const KEY = 'guide.dial';
const SESSION_KEY = 'guide.dial.session';
const MAX_SHOWS = 3;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touch = matchMedia('(pointer: coarse)');

const FINGER = `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="dial-hint-hand" d="M19 7a4 4 0 0 1 8 0v14.5l8.6 2.1a5 5 0 0 1 3.7 5.7l-1.5 10A6 6 0 0 1 31.9 44h-9.4a6 6 0 0 1-4.5-2l-8.2-9.4a3.4 3.4 0 0 1 5-4.6l4.2 3.6z"/></svg>`;
const MOUSE = `<svg viewBox="0 0 40 60" aria-hidden="true"><rect x="3" y="3" width="34" height="54" rx="17"/><line class="dial-hint-wheel" x1="20" y1="13" x2="20" y2="24"/></svg>`;

function readState() {
    try { return JSON.parse(localStorage.getItem(KEY)) ?? { shown: 0, learned: false }; } catch { return null; }
}

function writeState(state) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}

function seenThisSession() {
    try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch { return seenInMemory; }
}

let seenInMemory = false;
function markSession() {
    seenInMemory = true;
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* memory flag is enough */ }
}

// Using the gesture for real means the hint has done its job.
addEventListener('dial-gesture', () => {
    const state = readState();
    if (state && !state.learned) writeState({ ...state, learned: true });
});

const visible = element => element && !element.closest('.hidden') && element.checkVisibility();
const somethingOpen = () => document.querySelector('dialog[open], :popover-open') !== null;

let lastInput = 0;
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    addEventListener(type, () => { lastInput = performance.now(); }, { capture: true, passive: true });
}

let active = null;

export function stopDialHint() {
    active?.();
}

export function playDialHint({ force = false } = {}) {
    if (active) return false;
    const input = document.getElementById('countdown-minutes');
    const field = input?.closest('.number-field');
    if (!visible(field) || document.hidden || somethingOpen()) return false;
    if (!force) {
        const state = readState();
        if (state && (state.learned || state.shown >= MAX_SHOWS)) return false;
        if (seenThisSession()) return false;
        if (state) writeState({ ...state, shown: state.shown + 1 });
    }
    markSession();

    const mode = touch.matches ? 'touch' : 'mouse';
    const hint = document.createElement('div');
    hint.className = `dial-hint dial-hint--${mode}`;
    hint.setAttribute('aria-hidden', 'true');
    hint.innerHTML = `<span class="dial-hint-icon">${mode === 'touch' ? FINGER : MOUSE}</span>`;
    const caption = document.createElement('p');
    caption.className = 'dial-hint-caption';
    caption.setAttribute('role', 'status');
    caption.textContent = mode === 'touch' ? '위아래로 밀어서 바꿀 수 있어요' : '휠을 굴려서 바꿀 수 있어요';
    field.append(hint, caption);

    const minutes = Number(input.value) || 0;
    const at = (offset, delay) => [(minutes + offset + 60) % 60, delay];
    const restore = reducedMotion.matches ? () => {} : previewDial(input, [at(1, 450), at(2, 720), at(1, 1180), at(0, 1450)]);
    const animations = [];
    const timing = (duration, extra = {}) => ({ duration, fill: 'both', easing: 'cubic-bezier(.22, 1, .36, 1)', ...extra });

    if (reducedMotion.matches) {
        animations.push(hint.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], timing(2400)));
    } else if (mode === 'touch') {
        // Appear, push up (minutes go up), pull down (back), fade.
        animations.push(hint.animate([
            { opacity: 0, transform: 'translateY(.75rem) scale(.9)' },
            { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.14 },
            { opacity: 1, transform: 'translateY(0) scale(.94)', offset: 0.2 },
            { opacity: 1, transform: 'translateY(-2.25rem) scale(.94)', offset: 0.42 },
            { opacity: 1, transform: 'translateY(.5rem) scale(.94)', offset: 0.66 },
            { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.76 },
            { opacity: 0, transform: 'translateY(.25rem) scale(.96)' }
        ], timing(2500, { easing: 'ease-in-out' })));
    } else {
        animations.push(hint.animate([
            { opacity: 0, transform: 'translateY(.5rem)' },
            { opacity: 1, transform: 'none', offset: 0.12 },
            { opacity: 1, transform: 'none', offset: 0.85 },
            { opacity: 0, transform: 'translateY(.25rem)' }
        ], timing(2500, { easing: 'ease-in-out' })));
        const wheel = hint.querySelector('.dial-hint-wheel');
        animations.push(wheel.animate([
            { transform: 'translateY(0)', offset: 0.16 },
            { transform: 'translateY(-5px)', offset: 0.28 },
            { transform: 'translateY(0)', offset: 0.36 },
            { transform: 'translateY(-5px)', offset: 0.44 },
            { transform: 'translateY(0)', offset: 0.5 },
            { transform: 'translateY(5px)', offset: 0.6 },
            { transform: 'translateY(0)', offset: 0.68 }
        ], timing(2500, { easing: 'linear' })));
    }
    animations.push(caption.animate([
        { opacity: 0, transform: 'translate(-50%, .375rem)' },
        { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.12 },
        { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.86 },
        { opacity: 0, transform: 'translate(-50%, -.25rem)' }
    ], timing(2600, { easing: 'ease-in-out' })));

    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        removeEventListener('pointerdown', interrupt, true);
        removeEventListener('keydown', interrupt, true);
        removeEventListener('wheel', interrupt, true);
        hint.remove();
        caption.remove();
        active = null;
    };
    // Anything you do takes over at once: fade out fast and put the real minutes back.
    function interrupt() {
        restore();
        animations.forEach(animation => animation.pause());
        Promise.all([hint, caption].map(element =>
            element.animate([{ opacity: getComputedStyle(element).opacity }, { opacity: 0 }], { duration: 140, fill: 'forwards' }).finished
        )).finally(finish);
    }
    addEventListener('pointerdown', interrupt, true);
    addEventListener('keydown', interrupt, true);
    addEventListener('wheel', interrupt, { capture: true, passive: true });
    Promise.all(animations.map(animation => animation.finished)).then(() => { restore(); finish(); }, () => {});
    active = interrupt;
    return true;
}

// Offer the hint a moment after the create screen settles, unless you are already busy.
let pending;
export function scheduleDialHint() {
    clearTimeout(pending);
    const shownAt = performance.now();
    pending = setTimeout(() => {
        if (lastInput > shownAt) return; // you started on your own: do not interrupt
        if (document.hidden) {
            addEventListener('visibilitychange', () => scheduleDialHint(), { once: true });
            return;
        }
        playDialHint();
    }, 2600);
}

export function cancelDialHint() {
    clearTimeout(pending);
    stopDialHint();
}
