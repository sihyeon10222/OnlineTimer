// The clock: digits in the chosen unit, fitted to the space, and tapping it to change the unit.
import { isCountdown } from '../../../shared/timer-model.js';
import { renderFrame } from '../../app/loop.js';
import { state } from '../../app/state.js';
import { el } from '../../lib/dom.js';
import { clockNumber, clockTime, pad } from '../../lib/format.js';
import { setReels } from '../../ui/reels.js';

const displayModes = ['normal', 'minutes', 'seconds'];

let clockFitFrame;
export const clockFitObserver = new ResizeObserver(() => {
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

export function renderTime(current, display, valueMs) {
    const total = Math.floor(valueMs / 1000);
    const days = Math.floor(total / 86400);
    const showDays = state.displayMode === 'normal' && days > 0;
    let parts = current.displayParts;

    if (!parts || parts.mode !== state.displayMode || parts.showDays !== showDays) {
        const unit = text => `<span class="timer-unit">${text}</span>`;
        const dayMarkup = showDays ? `<span class="timer-clock-part"><span data-days></span>${unit('일')} </span>` : '';
        const minutesMarkup = state.displayMode === 'minutes' ? `<span class="timer-clock-part"><span data-minutes></span>${unit('분')} </span>` : '';
        const secondsUnit = state.displayMode === 'normal' ? '' : unit('초');
        // Hundredths only in the normal clock; minute and second counts stay whole.
        // They change on every frame, so they are drawn in a box of their own (timer-view.css).
        const fractionMarkup = state.displayMode === 'normal' ? '<span class="timer-ms"><span data-fraction>00</span></span>' : '';
        display.innerHTML = `<span class="timer-clock" aria-hidden="true">${dayMarkup}${minutesMarkup}<span class="timer-clock-part"><span data-time></span>${fractionMarkup}${secondsUnit}</span></span>`;
        parts = current.displayParts = {
            mode: state.displayMode, showDays,
            clock: display.firstElementChild,
            days: display.querySelector('[data-days]'),
            minutes: display.querySelector('[data-minutes]'),
            time: display.querySelector('[data-time]'),
            fraction: display.querySelector('[data-fraction]')?.firstChild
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
        if (state.displayMode === 'seconds') {
            const formattedSeconds = clockNumber.format(total);
            setReels(parts.time, formattedSeconds, reelOptions(current));
            label = `${formattedSeconds}초`;
            fit = formattedSeconds.length * 0.65 + 1.45;
        } else if (state.displayMode === 'minutes') {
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
    if (parts.fraction) {
        // The text itself is changed, not replaced: a new node would restyle what is around it.
        const fraction = pad(Math.floor(valueMs / 10) % 100);
        if (parts.fraction.data !== fraction) parts.fraction.data = fraction;
    }
    current.reelsShown = true;
}

export function setDisplayMode(mode) {
    state.displayMode = mode;
    for (const value of displayModes) {
        const button = el(`mode-${value}-btn`);
        button.setAttribute('aria-pressed', mode === value);
    }
}

function changeDisplayMode(mode) {
    if (mode === state.displayMode) return;
    setDisplayMode(mode);
    // The clock is rebuilt in the new unit: spin it in like on entry, and redraw now so the
    // previous unit's layout never shows for a frame.
    if (state.session) state.session.reelsShown = false;
    renderFrame();
}

// For the hint over the digits (guide-hint.js): show units for a moment, then put yours back.
export const clockPreview = {
    clock: () => el('timer-display').querySelector('.timer-clock'),
    mode: () => state.displayMode,
    show: mode => changeDisplayMode(mode)
};

export function initClock() {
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
        if (!press || press.id !== event.pointerId || !state.session?.timer || display.classList.contains('loading')) return;
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) return; // a drag, not a tap
        changeDisplayMode(displayModes[(displayModes.indexOf(state.displayMode) + 1) % displayModes.length]);
        dispatchEvent(new Event('clock-mode-gesture'));
    });
}
