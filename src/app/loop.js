// What moves on its own, and how often it is drawn.
//
// The open timer's clock is drawn every frame only while it moves: running, or counting down to a
// scheduled start. A paused, ready or finished clock stands still and is redrawn only when
// something changes it (a command, a server update, a unit switch), so an idle timer screen costs
// no frames at all. The home list's progress changes once a second and is redrawn on the second.
//
// A hidden tab is given no frames, so its clock stands still unseen. A countdown still has to end
// there on time, for the alarm: a timer takes the place of the frame at that one moment.
import { timerReading } from '../../shared/timer-model.js';
import { updateList } from '../features/list/saved-list.js';
import { updateTimerFrame } from '../features/timer/timer-view.js';
import { nowFor } from './session.js';
import { state } from './state.js';

const LONGEST_WAIT = 2 ** 31 - 1; // ms a timer can hold (about 24 days); then it is set again

let frame = 0;
let endTimer;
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

// Asked by the clock after drawing a moving reading: draw the next frame too. `untilEnd` is how
// long a countdown has left (ms), for a tab that will not get that frame.
export function requestFrame(untilEnd) {
    frame ||= requestAnimationFrame(tick);
    clearTimeout(endTimer);
    if (document.hidden && untilEnd !== undefined) endTimer = setTimeout(renderFrame, Math.min(Math.ceil(untilEnd), LONGEST_WAIT));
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
        // Hidden or back in sight, the open timer is drawn once: that sets the timer for its end,
        // or lets it go.
        if (state.session) renderFrame();
        else followList();
    });
}
