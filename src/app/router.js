// Which screen the address shows, and the move between the list and a timer.
import { stopFormResize } from '../features/create/create-form.js';
import { cancelClockHint, cancelDialHint, scheduleClockHint, scheduleDialHint } from '../features/guide/guide-hint.js';
import { renderLists } from '../features/list/saved-list.js';
import { savedAccess } from '../features/list/saved-store.js';
import { clockPreview, setDisplayMode } from '../features/timer/clock.js';
import { render } from '../features/timer/timer-view.js';
import { el, reducedMotion, setText, show } from '../lib/dom.js';
import { siteTitle } from '../lib/messages.js';
import { parseLiveHash, parseShareHash } from '../services/links.js';
import { hideTooltip } from '../ui/tooltip.js';
import { followList } from './loop.js';
import { openShortLink, readLegacyHash, watchRoute } from './session.js';
import { state } from './state.js';

function resetView() {
    stopFormResize();
    hideTooltip();
    clearTimeout(state.session?.retryTimer);
    state.session?.stop?.();
    el('edit-dialog').close();
    el('share-pin-dialog').close();
    el('copy-dialog').close();
    setText(el('timer-feedback'), '');
    setText(el('create-status'), '');
    setText(el('timer-status'), '');
    el('timer-status').removeAttribute('data-status');
    el('timer-display').classList.remove('loading', 'loaded');
    el('timer-display').removeAttribute('aria-busy');
}

// The screen comes from the hash, or from a short /s/CODE path (shared links and the address
// bar of an open live timer, see showShortAddress).
function currentRoute() {
    if (window.location.hash) return window.location.hash;
    const shared = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{22})\/?$/);
    return shared ? `#s/${shared[1]}` : '';
}

// Show the short view link in the address bar instead of the long private one, so copying the
// address shares the same link as 공유하기, never the control key. Access is restored on return
// from this device's saved list (see savedAccess).
export function showShortAddress(current) {
    if (state.session !== current || !current.isLive || !current.viewShare) return;
    const path = `/s/${current.viewShare}`;
    if (window.location.pathname === path && !window.location.hash) return;
    // The share stamp and unit (?t=, ?u=, see shareUrl) only matter to link previews; the address drops them.
    const search = new URLSearchParams(window.location.search);
    search.delete('t');
    search.delete('u');
    const query = search.toString();
    history.replaceState(history.state, '', `${path}${query ? `?${query}` : ''}`);
    lastRoute = currentRoute();
}

let lastRoute;

export function openRoute() {
    resetView();
    setDisplayMode('normal');
    const hash = currentRoute();
    lastRoute = hash;
    if (!hash && window.location.pathname !== '/') history.replaceState(history.state, '', `/${window.location.search}`);
    state.session = null;
    show('landing-view', !hash);
    show('timer-view', Boolean(hash));
    // The scroll hint belongs to the create screen only.
    if (hash) cancelDialHint(); else scheduleDialHint();
    // The tap-the-digits hint belongs to the timer screen.
    if (hash) scheduleClockHint(clockPreview); else cancelClockHint();
    if (!hash) {
        document.title = siteTitle;
        if (document.fullscreenElement === el('app')) void document.exitFullscreen().catch(() => {});
        renderLists(!routeMove);
        followList();
        return;
    }

    const current = { hash, timer: null, busy: false, online: false, role: 'view', onScreen: true, nameHint: routeMove?.name };
    state.session = current;
    const code = parseShareHash(hash);
    const route = hash.startsWith('#/live/') ? parseLiveHash(hash) : null;
    if (code) {
        Object.assign(current, { isLive: true, connection: 'connecting' });
        void openShortLink(current, code);
    } else if (route) {
        watchRoute(current, route.key ? route : savedAccess(route.roomId) ?? route);
    } else {
        const legacy = readLegacyHash(hash);
        Object.assign(current, { timer: legacy.timer, legacyId: legacy.id, role: 'local' });
        if (!current.timer) current.connection = 'missing';
    }
    render();
}

function showRoute() {
    openRoute();
    window.scrollTo(0, 0);
    if (document.fullscreenElement === el('app')) el('app').scrollTop = 0;
    el(currentRoute() ? 'timer-name-display' : 'create-title').focus({ preventScroll: true });
}

// Between the list and a timer, the screens cross-fade and the timer's name travels: from its
// row in the list to the heading, growing on the way, and back again on leaving (View
// Transitions; without them, or with reduced motion, the screen simply changes).
// `routeMove` is set while such a move is being drawn: { name } is the name to show in the
// heading before the timer itself has loaded.
const MOVING_NAME = 'timer-name';
let routeMove = null;
let routeTransition;
let movingName = null; // the element holding the travelling name on the new screen

function savedNameFor(key) {
    const row = [...el('timer-list-section').querySelectorAll('.timer-list-item')].find(item => item.dataset.key === key);
    return row && !row.closest('[inert]') ? row.querySelector('.timer-list-name') : null;
}

function routeChanged() {
    const route = currentRoute();
    if (route === lastRoute) return; // hashchange and popstate can both report one move
    const entering = !lastRoute && route;
    const leaving = lastRoute && !route;
    // Taken as handled from here on. A link click reports the same move twice (popstate, then
    // hashchange) and the screen changes a frame later, inside the transition: without this the
    // second report started another transition over the first, from the screen already changed.
    lastRoute = route;
    if (!document.startViewTransition || reducedMotion.matches || !(entering || leaving)
        || document.documentElement.classList.contains('theme-reveal') || document.fullscreenElement) {
        showRoute();
        return;
    }
    // A move still being drawn gives way to this one, and gives its name back first.
    routeTransition?.skipTransition();
    if (movingName) movingName.style.viewTransitionName = '';
    movingName = null;
    const heading = el('timer-name-display');
    // The row this move starts from or ends at: by its link when entering, by the open timer when leaving.
    const link = entering && [...el('timer-list-section').querySelectorAll('.timer-list-info')]
        .find(item => item.getAttribute('href') === route);
    const open = state.session;
    const key = leaving && open && (open.isLive ? open.roomId && `live:${open.roomId}` : open.legacyId && `local:${open.legacyId}`);
    const from = entering ? link && savedNameFor(link.parentElement.dataset.key) : heading;
    if (from) from.style.viewTransitionName = MOVING_NAME;
    const root = document.documentElement;
    const transition = document.startViewTransition(() => {
        if (from) from.style.viewTransitionName = '';
        routeMove = { name: entering && from ? from.textContent : undefined };
        root.classList.add('route-moving');
        try {
            showRoute();
        } finally {
            routeMove = null;
        }
        const to = entering ? from && heading : key ? savedNameFor(key) : null;
        if (to) to.style.viewTransitionName = MOVING_NAME;
        movingName = to;
    });
    routeTransition = transition;
    transition.finished.catch(() => {}).finally(() => {
        if (routeTransition !== transition) return;
        routeTransition = undefined;
        if (movingName) movingName.style.viewTransitionName = '';
        movingName = null;
        root.classList.remove('route-moving');
    });
    transition.ready.catch(() => {}); // skipped (a second move, a hidden tab): nothing to report
}

export function initRouter() {
    el('back-to-home').onclick = () => {
        history.pushState(null, '', `/${window.location.search}`);
        routeChanged();
    };

    window.addEventListener('hashchange', routeChanged);
    window.addEventListener('popstate', routeChanged);
}
