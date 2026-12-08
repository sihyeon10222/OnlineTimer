// Time fields: type as before, or roll values with the wheel, a vertical drag or the arrow keys.
// Hours typed in 24-hour form switch the AM/PM toggle on their own.

import { easing } from '../../lib/dom.js';
import { setReels } from '../../ui/reels.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const FIELD = '.time-inputs input[type="number"]';
const WHEEL_STEP = 40;
const DRAG_STEP = 22;

const pad = value => String(value).padStart(2, '0');
const isTwelveHour = input => input.id.endsWith('-hour') && !input.id.startsWith('countdown');
const periodToggle = input => document.getElementById(input.id.replace(/-hour$/, '-ampm'));
const padded = input => input.closest('.dial') || /-(minute|second)$/.test(input.id);

function roll(element, direction) {
    // Dial digits are drawn as slot reels (below); other fields slide.
    if (reducedMotion.matches || !direction || dialReels.has(element)) return;
    // Larger values arrive from below and smaller ones from above, like a picker wheel.
    element.animate([
        { transform: `translateY(${direction * 38}%)`, opacity: 0 },
        { transform: 'none', opacity: 1 }
    ], { duration: 320, easing: easing('--ease-bounce') });
}

function setPeriod(toggle, value) {
    if (toggle && toggle.value !== value) toggle.value = value;
}

function commit(input, value, direction) {
    quiet = true;
    input.value = padded(input) ? pad(value) : String(value);
    quiet = false;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    roll(input, direction);
}

function step(input, delta) {
    if (input.disabled || input.readOnly) return;
    // The user found the wheel/drag/arrow gesture on their own: hints can stop teaching it.
    dispatchEvent(new CustomEvent('dial-gesture'));
    if (isTwelveHour(input)) {
        const toggle = periodToggle(input);
        const hour = Number(input.value) || 12;
        const hours = ((hour % 12) + (toggle?.value === 'PM' ? 12 : 0) + delta + 24) % 24;
        setPeriod(toggle, hours >= 12 ? 'PM' : 'AM');
        commit(input, hours % 12 || 12, Math.sign(delta));
        return;
    }
    const min = Number(input.min || 0);
    const max = Number(input.max || 59);
    let value = (Number(input.value) || 0) + delta;
    if (input.id === 'countdown-hours') {
        // Hours have no useful top to wrap to: stop at 0 and at the ceiling.
        value = Math.min(max, Math.max(min, value));
    } else {
        if (value > max) value = min;
        if (value < min) value = max;
    }
    commit(input, value, Math.sign(delta));
}

// AM/PM toggles
function syncToggle(toggle) {
    const pm = toggle.value === 'PM';
    toggle.setAttribute('aria-label', `오전·오후 전환, 현재 ${pm ? '오후' : '오전'}`);
}

for (const toggle of document.querySelectorAll('.ampm-toggle')) {
    syncToggle(toggle);
    // lib/date-fields.js writes the value directly when it fills a date; keep the label in step.
    new MutationObserver(() => syncToggle(toggle)).observe(toggle, { attributes: true, attributeFilter: ['value'] });
    toggle.addEventListener('click', () => {
        toggle.value = toggle.value === 'PM' ? 'AM' : 'PM';
        toggle.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

// 24-hour entry: 13–23 become 1–11 PM while typing; 0 becomes 12 AM once the field is left.
document.addEventListener('input', event => {
    const input = event.target;
    if (!input.matches?.(FIELD) || !isTwelveHour(input) || !/^\d{1,2}$/.test(input.value)) return;
    const hours = Number(input.value);
    if (hours >= 13 && hours <= 23) {
        setPeriod(periodToggle(input), 'PM');
        input.value = String(hours - 12);
    }
});

document.addEventListener('change', event => {
    const input = event.target;
    if (!input.matches?.(FIELD) || input.value === '') return;
    if (isTwelveHour(input) && Number(input.value) === 0) {
        setPeriod(periodToggle(input), 'AM');
        input.value = '12';
    } else if (padded(input) && /^\d$/.test(input.value)) {
        quiet = true;
        input.value = pad(input.value);
        quiet = false;
    }
});

// Arrow keys step with the same wrapping and AM/PM rules as the wheel.
document.addEventListener('keydown', event => {
    if (!event.target.matches?.(FIELD) || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    step(event.target, event.key === 'ArrowUp' ? 1 : -1);
});

// Wheel: scrolling up raises the value, one step per notch of a mouse wheel.
//
// A notch arrives as one event whose size depends on the browser, the system and how fast the
// wheel turns (40 to 120 pixels and more). Cutting that into fixed-size steps gave one step for
// some notches and two for others. So an event of at least a step's size is one notch, one step;
// smaller events (a trackpad's smooth stream) add up, and every full step's worth moves one.
//
// The listener sits on the time fields' own groups, not the document: it has to be able to stop
// the page from scrolling, and a blocking listener on the document would hold up every scroll.
let wheelInput;
let wheelTotal = 0;
let wheelReset;
function wheel(event) {
    const input = event.target.closest?.(FIELD);
    if (!input || input.disabled) return;
    event.preventDefault();
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * WHEEL_STEP;
    // Another field, or the other way: start counting afresh.
    if (wheelInput !== input || Math.sign(delta) !== Math.sign(wheelTotal)) wheelTotal = 0;
    wheelInput = input;
    if (Math.abs(delta) >= WHEEL_STEP) {
        wheelTotal = 0;
        step(input, delta < 0 ? 1 : -1);
    } else if (delta) {
        wheelTotal += delta;
        if (Math.abs(wheelTotal) >= WHEEL_STEP) {
            const direction = wheelTotal < 0 ? 1 : -1;
            step(input, direction);
            wheelTotal += direction * WHEEL_STEP;
        }
    }
    clearTimeout(wheelReset);
    wheelReset = setTimeout(() => { wheelTotal = 0; }, 180);
}
for (const group of document.querySelectorAll('.time-inputs')) group.addEventListener('wheel', wheel, { passive: false });

// Vertical drag (touch or mouse): dragging up raises the value; a plain tap still opens the keyboard.
document.addEventListener('pointerdown', event => {
    const input = event.target.closest?.(FIELD);
    if (!input || input.disabled || !event.isPrimary || event.button !== 0) return;
    const startY = event.clientY;
    let applied = 0;
    let dragging = false;

    const move = moveEvent => {
        if (moveEvent.pointerId !== event.pointerId) return;
        const distance = startY - moveEvent.clientY;
        if (!dragging) {
            if (Math.abs(distance) < 6) return;
            dragging = true;
            input.classList.add('is-dragging');
            input.setPointerCapture?.(event.pointerId);
        }
        moveEvent.preventDefault();
        const steps = Math.trunc(distance / DRAG_STEP);
        while (applied !== steps) {
            const direction = Math.sign(steps - applied);
            step(input, direction);
            applied += direction;
        }
    };
    const end = endEvent => {
        if (endEvent.pointerId !== event.pointerId) return;
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', end);
        removeEventListener('pointercancel', end);
        if (!dragging) return;
        input.classList.remove('is-dragging');
        // A drag is not a request to type: keep the on-screen keyboard closed.
        if (event.pointerType !== 'mouse') {
            const blur = () => input.blur();
            input.addEventListener('focus', blur);
            setTimeout(() => {
                input.removeEventListener('focus', blur);
                blur();
            }, 350);
        }
    };
    addEventListener('pointermove', move, { passive: false });
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
});

// Dial reels: the countdown digits on the create screen are slot reels laid over the inputs.
// Presets and 초기화 set the value from code, which spins the reels; wheel, drag, arrows and
// typing roll them one step. Focusing a field hides the reels so you type into the input.
const dialReels = new Map();
let quiet = false;

function syncDial(input, flourish) {
    const overlay = dialReels.get(input);
    const value = Number(input.value) || 0;
    const previous = overlay.dialValue ?? value;
    setReels(overlay, pad(value), { down: value < previous, flourish });
    overlay.dialValue = value;
    fitDial(input.closest('.dial'));
}

// Long hours (e.g. 1,234) need room: each field gets width in proportion to its digits and
// the digits shrink together so the whole dial still fits on one line.
// Each step reaches here twice (the value, then its input event): write only when a count changes.
function fitDial(dial) {
    if (!dial) return;
    const fields = [...dial.querySelectorAll('input')];
    const chars = fields.map(field => Math.max(2, String(Number(field.value) || 0).length));
    const key = chars.join();
    if (dial.dialChars === key) return;
    dial.dialChars = key;
    fields.forEach((field, index) => field.closest('.number-field').style.setProperty('--chars', chars[index]));
    dial.style.setProperty('--dial-chars', chars.reduce((sum, count) => sum + count, 0));
}

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
for (const input of document.querySelectorAll('.dial input')) {
    const overlay = document.createElement('span');
    overlay.className = 'dial-reels';
    overlay.setAttribute('aria-hidden', 'true');
    input.after(overlay);
    dialReels.set(input, overlay);
    Object.defineProperty(input, 'value', {
        configurable: true,
        get() { return nativeValue.get.call(this); },
        set(value) {
            nativeValue.set.call(this, value);
            syncDial(this, !quiet);
        }
    });
    input.addEventListener('input', () => syncDial(input, false));
    input.addEventListener('blur', () => syncDial(input, false));
    // First appearance: the dial spins up like the timer clock does.
    overlay.dialValue = Number(input.value) || 0;
    setReels(overlay, pad(overlay.dialValue), { entrance: true });
}
fitDial(document.querySelector('.dial'));

// Show values on a dial's reels at given times without touching the input (used by the hint).
// `steps` is [[value, atMs], …]. Returns a function that rolls the reels back to the real value.
export function previewDial(input, steps) {
    const overlay = dialReels.get(input);
    if (!overlay) return () => {};
    let shown = Number(input.value) || 0;
    const timers = steps.map(([value, at]) => setTimeout(() => {
        setReels(overlay, pad(value), { down: value < shown });
        shown = value;
    }, at));
    return () => {
        timers.forEach(clearTimeout);
        const value = Number(input.value) || 0;
        if (shown !== value) setReels(overlay, pad(value), { down: value < shown });
        overlay.dialValue = value;
    };
}
