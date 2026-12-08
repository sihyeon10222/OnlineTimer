// What moves on its own, and how often it is drawn.
//
// The open timer's clock is drawn every frame only while it moves: running, or counting down to a
// scheduled start. A paused, ready or finished clock stands still and is redrawn only when
// something changes it (a command, a server update, a unit switch), so an idle timer screen costs
// no frames at all. The home list's progress changes once a second and is redrawn on the second.
import { timerReading } from '../../shared/timer-model.js';
import { updateList } from '../features/list/saved-list.js';
import { updateTimerFrame } from '../features/timer/timer-view.js';
import { nowFor } from './session.js';
import { state } from './state.js';

let frame = 0;
let listTimer;

export function renderFrame() {
    const current = state.session;
    if (current?.timer && (!current.isLive || current.clock)) updateTimerFrame(current, timerReading(current.timer, nowFor(current)));
    else if (!current) updateList();
}

function tick() {
    frame = 0;
    renderFrame();
}

// Asked by the clock after drawing a moving reading: draw the next frame too.
export function requestFrame() {
    frame ||= requestAnimationFrame(tick);
}

// On the home screen, redraw the list as each second turns, while the page is visible.
export function followList() {
    clearTimeout(listTimer);
    listTimer = undefined;
    if (state.session || document.hidden) return;
    updateList();
    listTimer = setTimeout(followList, 1000 - (Date.now() % 1000));
}

export function initLoop() {
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) followList();
    });
}
