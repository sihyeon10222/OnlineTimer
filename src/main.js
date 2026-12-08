// Entry point: loads the parts that are always on, wires up each screen, then shows the screen
// the address asks for.

// The clock is fitted to measured glyphs, so its font ships with the main stylesheet.
import '@fontsource-variable/archivo/wdth.css';
import('./styles/fonts.js');
import './features/create/time-input.js';
import './features/create/calendar.js';
import './ui/tilt.js';
import './ui/glass.js';
import { initLoop } from './app/loop.js';
import { initRouter, openRoute } from './app/router.js';
import { initSession } from './app/session.js';
import { state } from './app/state.js';
import { initCreateForm, updateForm } from './features/create/create-form.js';
import { initSavedList } from './features/list/saved-list.js';
import { initTheme, preferredTheme, setTheme } from './features/theme/theme.js';
import { initAlarm } from './features/timer/alarm.js';
import { clockPreview, initClock, setDisplayMode } from './features/timer/clock.js';
import { initCommands } from './features/timer/commands.js';
import { initFullscreen } from './features/timer/fullscreen.js';
import { initPin } from './features/timer/pin.js';
import { initShare } from './features/timer/share.js';
import { initTimerView } from './features/timer/timer-view.js';
import { fillDate, nextWholeHour } from './lib/date-fields.js';
import { el } from './lib/dom.js';
import { loadConvex } from './services/live.js';
import { initCornerActions } from './ui/corner-actions.js';
import { initTooltips } from './ui/tooltip.js';

initCreateForm();
initSavedList();
initRouter();
initTimerView();
initCommands();
initShare();
initPin();
initFullscreen();
initAlarm();
initClock();
el('help-btn').onclick = () => import('./features/guide/guide.js').then(({ openGuide }) => openGuide(clockPreview));
initCornerActions();
initTheme();
initSession();
initTooltips();
initLoop();

const defaultTargetAt = nextWholeHour(Date.now());
fillDate('target', defaultTargetAt);
fillDate('sw-target', defaultTargetAt);
updateForm();
setDisplayMode(state.displayMode);
setTheme(preferredTheme());
openRoute();
el('landing-view').inert = false;

// What only some screens and actions need is left out of the first load, then fetched once the
// page has settled, so it is ready before it is asked for. (A server timer's route asks for the
// Convex client at once.)
const whenIdle = window.requestIdleCallback ?? (callback => setTimeout(callback, 1000));
whenIdle(() => {
    for (const load of [loadConvex, () => import('./features/guide/guide.js'), () => import('./features/timer/timer-image.js'), () => import('./services/captcha.js')]) {
        load().catch(() => { /* fetched again when used */ });
    }
}, { timeout: 3000 });
