// The frame loop: redraws the open timer's clock, or the home list's progress.
import { timerReading } from '../../shared/timer-model.js';
import { updateList } from '../features/list/saved-list.js';
import { updateTimerFrame } from '../features/timer/timer-view.js';
import { nowFor } from './session.js';
import { state } from './state.js';

export function renderFrame() {
    const current = state.session;
    if (current?.timer && (!current.isLive || current.clock)) updateTimerFrame(current, timerReading(current.timer, nowFor(current)));
    else if (!current) updateList();
}

export function tick() {
    renderFrame();
    requestAnimationFrame(tick);
}
