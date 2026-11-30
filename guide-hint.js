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
    hint.innerHTML = `<span class="dial-hint-touch"></span><span class="dial-hint-icon">${mode === 'touch' ? FINGER : MOUSE}</span>`;
    // A soft pulsing ring around the minutes draws the eye to where the gesture works.
    const ring = document.createElement('span');
    ring.className = 'dial-hint-ring';
    ring.setAttribute('aria-hidden', 'true');
    const caption = document.createElement('p');
    caption.className = 'dial-hint-caption';
    caption.setAttribute('role', 'status');
    caption.textContent = mode === 'touch' ? '위아래로 밀어서 바꿀 수 있어요' : '휠을 굴려서 바꿀 수 있어요';
    field.append(ring, hint, caption);

    // Two rounds of "push up, pull back", about 5 s in all; the minutes roll along with it.
    const DURATION = 5200;
    const minutes = Number(input.value) || 0;
    const at = (offset, delay) => [(minutes + offset + 60) % 60, delay];
    const restore = reducedMotion.matches ? () => {} : previewDial(input, [
        at(1, 750), at(2, 1100), at(1, 1650), at(0, 2000),
        at(1, 3050), at(2, 3400), at(1, 3950), at(0, 4300)
    ]);
    const animations = [];
    const timing = (duration, extra = {}) => ({ duration, fill: 'both', easing: 'ease-in-out', ...extra });
    const fade = [
        { opacity: 0, offset: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.93 }, { opacity: 0, offset: 1 }
    ];

    if (reducedMotion.matches) {
        animations.push(hint.animate(fade, timing(3500)));
    } else if (mode === 'touch') {
        animations.push(hint.animate([
            { offset: 0, opacity: 0, transform: 'translateY(1rem) scale(.85)' },
            { offset: 0.06, opacity: 1, transform: 'translateY(0) scale(1)' },
            { offset: 0.1, transform: 'translateY(0) scale(.9)' },      // press
            { offset: 0.26, transform: 'translateY(-2.75rem) scale(.9)' }, // push up
            { offset: 0.42, transform: 'translateY(.75rem) scale(.9)' },   // pull down
            { offset: 0.5, transform: 'translateY(0) scale(1)' },          // lift
            { offset: 0.54, transform: 'translateY(0) scale(.9)' },
            { offset: 0.7, transform: 'translateY(-2.75rem) scale(.9)' },
            { offset: 0.86, transform: 'translateY(.75rem) scale(.9)' },
            { offset: 0.93, opacity: 1, transform: 'translateY(0) scale(1)' },
            { offset: 1, opacity: 0, transform: 'translateY(.25rem) scale(.96)' }
        ], timing(DURATION)));
        // A ripple where the fingertip touches, at each press.
        const press = (offset) => [
            { offset, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' },
            { offset: offset + 0.02, opacity: .55, transform: 'translate(-50%, -50%) scale(.8)' },
            { offset: offset + 0.12, opacity: 0, transform: 'translate(-50%, -50%) scale(2.2)' }
        ];
        animations.push(hint.querySelector('.dial-hint-touch').animate([
            { offset: 0, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' },
            ...press(0.08), ...press(0.52),
            { offset: 1, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' }
        ], timing(DURATION, { easing: 'ease-out' })));
    } else {
        animations.push(hint.animate([
            { offset: 0, opacity: 0, transform: 'translateY(.75rem)' },
            { offset: 0.06, opacity: 1, transform: 'none' },
            { offset: 0.93, opacity: 1, transform: 'none' },
            { offset: 1, opacity: 0, transform: 'translateY(.25rem)' }
        ], timing(DURATION)));
        // The wheel rolls up twice then down twice, twice over, matching the minutes.
        const roll = start => [
            { offset: start, transform: 'translateY(0)' },
            { offset: start + 0.04, transform: 'translateY(-6px)' },
            { offset: start + 0.08, transform: 'translateY(0)' },
            { offset: start + 0.11, transform: 'translateY(-6px)' },
            { offset: start + 0.15, transform: 'translateY(0)' },
            { offset: start + 0.2, transform: 'translateY(6px)' },
            { offset: start + 0.24, transform: 'translateY(0)' },
            { offset: start + 0.27, transform: 'translateY(6px)' },
            { offset: start + 0.31, transform: 'translateY(0)' }
        ];
        animations.push(hint.querySelector('.dial-hint-wheel').animate([
            { offset: 0, transform: 'translateY(0)' }, ...roll(0.1), ...roll(0.54), { offset: 1, transform: 'translateY(0)' }
        ], timing(DURATION, { easing: 'linear' })));
    }
    animations.push(ring.animate([
        { offset: 0, opacity: 0, transform: 'scale(.96)' },
        { offset: 0.08, opacity: 1, transform: 'scale(1)' },
        { offset: 0.3, opacity: .45 },
        { offset: 0.52, opacity: 1 },
        { offset: 0.74, opacity: .45 },
        { offset: 0.9, opacity: 1, transform: 'scale(1)' },
        { offset: 1, opacity: 0, transform: 'scale(1.02)' }
    ], timing(reducedMotion.matches ? 3500 : DURATION)));
    animations.push(caption.animate([
        { offset: 0, opacity: 0, transform: 'translate(-50%, .5rem)' },
        { offset: 0.06, opacity: 1, transform: 'translate(-50%, 0)' },
        { offset: 0.94, opacity: 1, transform: 'translate(-50%, 0)' },
        { offset: 1, opacity: 0, transform: 'translate(-50%, -.25rem)' }
    ], timing(reducedMotion.matches ? 3500 : DURATION + 100)));

    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        removeEventListener('pointerdown', interrupt, true);
        removeEventListener('keydown', interrupt, true);
        removeEventListener('wheel', interrupt, true);
        hint.remove();
        ring.remove();
        caption.remove();
        active = null;
    };
    // Anything you do takes over at once: fade out fast and put the real minutes back.
    function interrupt() {
        restore();
        animations.forEach(animation => animation.pause());
        Promise.all([hint, ring, caption].map(element =>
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

// Offer the hint almost right away on the create screen, unless you are already busy.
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
    }, 700);
}

export function cancelDialHint() {
    clearTimeout(pending);
    stopDialHint();
}
