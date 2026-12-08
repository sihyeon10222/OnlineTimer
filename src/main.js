// Entry point: loads the parts that are always on, wires up each screen, then shows the screen
// the address asks for.

// The clock is fitted to measured glyphs, so its font ships with the main stylesheet.
import '@fontsource-variable/archivo/wdth.css';
import('./styles/fonts.js');
import './features/create/time-input.js';
import './features/create/calendar.js';
import './ui/tilt.js';
import './ui/glass.js';
import { tick } from './app/loop.js';
import { initRouter, openRoute } from './app/router.js';
import { initSession } from './app/session.js';
import { state } from './app/state.js';
import { initCreateForm, updateForm } from './features/create/create-form.js';
import { openGuide } from './features/guide/guide.js';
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
el('help-btn').onclick = () => openGuide(clockPreview);
initCornerActions();
initTheme();
initSession();
initTooltips();

const defaultTargetAt = nextWholeHour(Date.now());
fillDate('target', defaultTargetAt);
fillDate('sw-target', defaultTargetAt);
updateForm();
setDisplayMode(state.displayMode);
setTheme(preferredTheme());
openRoute();
el('landing-view').inert = false;
requestAnimationFrame(tick);
