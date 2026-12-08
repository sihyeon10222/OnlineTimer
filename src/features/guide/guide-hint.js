// A short, one-off hint on the create screen: a finger (touch) or a mouse wheel (pointer)
// moves over the minutes and the minutes really roll, showing that the digits can be changed
// by dragging or scrolling. It never blocks input and backs off as soon as you do anything.
import { previewDial } from '../create/time-input.js';

const KEY = 'guide.dial';
const SESSION_KEY = 'guide.dial.session';
const MAX_SHOWS = 3;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touch = matchMedia('(pointer: coarse)');

const FINGER = `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="dial-hint-hand" d="M19 7a4 4 0 0 1 8 0v14.5l8.6 2.1a5 5 0 0 1 3.7 5.7l-1.5 10A6 6 0 0 1 31.9 44h-9.4a6 6 0 0 1-4.5-2l-8.2-9.4a3.4 3.4 0 0 1 5-4.6l4.2 3.6z"/></svg>`;
const MOUSE = `<svg viewBox="0 0 40 60" aria-hidden="true"><rect x="3" y="3" width="34" height="54" rx="17"/><line class="dial-hint-wheel" x1="20" y1="13" x2="20" y2="24"/></svg>`;

function readState(key = KEY) {
    try { return JSON.parse(localStorage.getItem(key)) ?? { shown: 0, learned: false }; } catch { return null; }
}

function writeState(state, key = KEY) {
    try { localStorage.setItem(key, JSON.stringify(state)); return true; } catch { return false; }
}

const seenInMemory = new Set();
function seenThisSession(key = SESSION_KEY) {
    try { return sessionStorage.getItem(key) === '1'; } catch { return seenInMemory.has(key); }
}

function markSession(key = SESSION_KEY) {
    seenInMemory.add(key);
    try { sessionStorage.setItem(key, '1'); } catch { /* memory flag is enough */ }
}

// Whether a hint may play now (and if so, count it): not once learned, not more than
// MAX_SHOWS times, not twice in one visit.
function claimShow(key, sessionKey, force) {
    if (!force) {
        const state = readState(key);
        if (state && (state.learned || state.shown >= MAX_SHOWS)) return false;
        if (seenThisSession(sessionKey)) return false;
        if (state) writeState({ ...state, shown: state.shown + 1 }, key);
    }
    markSession(sessionKey);
    return true;
}

// Every wheel notch and drag step says so: only the first one needs to reach storage.
const learnedNow = new Set();
function markLearned(key) {
    if (learnedNow.has(key)) return;
    learnedNow.add(key);
    const state = readState(key);
    if (state && !state.learned) writeState({ ...state, learned: true }, key);
}

// Using the gesture for real means the hint has done its job.
addEventListener('dial-gesture', () => markLearned(KEY));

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
    if (!claimShow(KEY, SESSION_KEY, force)) return false;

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

// ---------- Clock hint ----------
// On the timer screen: a finger (touch) or a pointer (mouse) taps the digits three times and the
// units really change with each tap, 일반 → 분 → 초 and back to where you were, showing that
// tapping the time changes how it is shown (the only way in fullscreen).
const CLOCK_KEY = 'guide.clock';
const CLOCK_SESSION_KEY = 'guide.clock.session';
const POINTER = `<svg viewBox="0 0 40 48" aria-hidden="true"><path class="dial-hint-hand" d="M8 4v32l8.2-7.4 5.6 13.1 6-2.6-5.6-12.9H33z"/></svg>`;
const CLOCK_DURATION = 4800;
const TAPS = [0.2, 0.47, 0.74];
const MODES = ['normal', 'minutes', 'seconds'];

addEventListener('clock-mode-gesture', () => markLearned(CLOCK_KEY));

let clockActive = null;

export function stopClockHint() {
    clockActive?.();
}

// preview: { clock(), mode(), show(mode) } (clockPreview in features/timer/clock.js).
export function playClockHint(preview, { force = false } = {}) {
    if (clockActive) return false;
    const clock = preview.clock();
    const face = clock?.closest('.timer-face');
    if (!face || !visible(clock) || document.hidden || somethingOpen()) return false;
    if (!claimShow(CLOCK_KEY, CLOCK_SESSION_KEY, force)) return false;

    const mode = touch.matches ? 'touch' : 'mouse';
    const hint = document.createElement('div');
    hint.className = `dial-hint clock-hint clock-hint--${mode}`;
    hint.setAttribute('aria-hidden', 'true');
    hint.innerHTML = `<span class="dial-hint-touch"></span><span class="dial-hint-icon">${mode === 'touch' ? FINGER : POINTER}</span>`;
    const ring = document.createElement('span');
    ring.className = 'clock-hint-ring';
    ring.setAttribute('aria-hidden', 'true');
    const caption = document.createElement('p');
    caption.className = 'dial-hint-caption clock-hint-caption';
    caption.setAttribute('role', 'status');
    caption.textContent = mode === 'touch' ? '숫자를 누르면 표시 단위가 바뀌어요' : '숫자를 클릭하면 표시 단위가 바뀌어요';
    face.append(ring, hint, caption);

    // Everything is placed from the digits' box inside the face (the digits change width with
    // the unit, so the ring follows them after each tap). The positions are written on the hint's
    // own elements, and only when they move, so the digits beside them are not restyled.
    const units = face.querySelector('.display-mode-container');
    let placed = '';
    const place = () => {
        const digits = preview.clock();
        if (!digits) return;
        const box = face.getBoundingClientRect();
        const rect = digits.getBoundingClientRect();
        const size = parseFloat(getComputedStyle(digits).fontSize) || 48;
        const glyphTop = rect.top + (rect.height - size * 0.72) / 2 - box.top;
        const glyphHeight = size * 0.72;
        const pad = Math.max(8, size * 0.12);
        // The caption goes under the digits, or under the unit buttons when they show, so you
        // can watch those change along with the taps.
        const below = units?.checkVisibility() ? units.getBoundingClientRect().bottom - box.top : glyphTop + glyphHeight + pad;
        const left = rect.left - box.left;
        const where = [left, glyphTop, rect.width, glyphHeight, pad, below].join();
        if (where === placed) return;
        placed = where;
        Object.assign(ring.style, {
            left: `${left - pad}px`, top: `${glyphTop - pad}px`,
            width: `${rect.width + 2 * pad}px`, height: `${glyphHeight + 2 * pad}px`
        });
        hint.style.setProperty('--clock-hint-x', `${left + rect.width / 2}px`);
        hint.style.setProperty('--clock-hint-y', `${glyphTop + glyphHeight * 0.55}px`);
        caption.style.setProperty('--clock-hint-bottom', `${below}px`);
    };
    // The digits re-fit over a few frames after each change of unit: follow them while it plays.
    let frame = 0;
    const follow = () => { place(); frame = requestAnimationFrame(follow); };
    follow();

    const start = preview.mode();
    const timers = [];
    if (!reducedMotion.matches) {
        let step = MODES.indexOf(start);
        for (const tap of TAPS) {
            timers.push(setTimeout(() => {
                step = (step + 1) % MODES.length;
                preview.show(MODES[step]);
            }, CLOCK_DURATION * tap + 60));
        }
    }
    const restore = () => {
        timers.forEach(clearTimeout);
        if (preview.mode() !== start) preview.show(start);
    };

    const animations = [];
    const timing = (duration, extra = {}) => ({ duration, fill: 'both', easing: 'ease-in-out', ...extra });
    const total = reducedMotion.matches ? 3500 : CLOCK_DURATION;
    if (reducedMotion.matches) {
        animations.push(hint.animate([{ opacity: 0 }], timing(total)));
    } else {
        // Comes in, presses at each tap, and leaves.
        const presses = TAPS.flatMap(tap => [
            { offset: tap - 0.05, transform: 'translateY(0) scale(1)' },
            { offset: tap, transform: 'translateY(2px) scale(.86)' },
            { offset: tap + 0.06, transform: 'translateY(0) scale(1)' }
        ]);
        animations.push(hint.animate([
            { offset: 0, opacity: 0, transform: 'translateY(1.25rem) scale(1)' },
            { offset: 0.1, opacity: 1, transform: 'translateY(0) scale(1)' },
            ...presses,
            { offset: 0.9, opacity: 1, transform: 'translateY(0) scale(1)' },
            { offset: 1, opacity: 0, transform: 'translateY(.5rem) scale(1)' }
        ], timing(total)));
        const ripple = TAPS.flatMap(tap => [
            { offset: tap - 0.001, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' },
            { offset: tap + 0.01, opacity: .55, transform: 'translate(-50%, -50%) scale(.8)' },
            { offset: tap + 0.12, opacity: 0, transform: 'translate(-50%, -50%) scale(2.4)' }
        ]);
        animations.push(hint.querySelector('.dial-hint-touch').animate([
            { offset: 0, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' },
            ...ripple,
            { offset: 1, opacity: 0, transform: 'translate(-50%, -50%) scale(.3)' }
        ], timing(total, { easing: 'ease-out' })));
    }
    animations.push(ring.animate([
        { offset: 0, opacity: 0, transform: 'scale(.97)' },
        { offset: 0.08, opacity: 1, transform: 'scale(1)' },
        { offset: 0.9, opacity: 1, transform: 'scale(1)' },
        { offset: 1, opacity: 0, transform: 'scale(1.02)' }
    ], timing(total)));
    animations.push(caption.animate([
        { offset: 0, opacity: 0, transform: 'translate(-50%, .5rem)' },
        { offset: 0.06, opacity: 1, transform: 'translate(-50%, 0)' },
        { offset: 0.94, opacity: 1, transform: 'translate(-50%, 0)' },
        { offset: 1, opacity: 0, transform: 'translate(-50%, -.25rem)' }
    ], timing(total + 100)));

    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(frame);
        removeEventListener('pointerdown', interrupt, true);
        removeEventListener('keydown', interrupt, true);
        removeEventListener('wheel', interrupt, true);
        hint.remove();
        ring.remove();
        caption.remove();
        clockActive = null;
    };
    // Anything you do takes over at once: your unit comes back and the hint fades out fast.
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
    clockActive = interrupt;
    return true;
}

// Offer it a moment after the digits first show, unless you are already busy.
let clockPending;
export function scheduleClockHint(preview) {
    clearTimeout(clockPending);
    const shownAt = performance.now();
    const attempt = (tries) => {
        clockPending = setTimeout(() => {
            if (lastInput > shownAt) return;
            if (document.hidden) {
                addEventListener('visibilitychange', () => scheduleClockHint(preview), { once: true });
                return;
            }
            // Still loading (a shared timer): look again shortly.
            if (!playClockHint(preview) && tries > 0 && !preview.clock()) attempt(tries - 1);
        }, tries === 8 ? 1200 : 500);
    };
    attempt(8);
}

export function cancelClockHint() {
    clearTimeout(clockPending);
    stopClockHint();
}
