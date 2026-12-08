// Light and dark themes: the device setting, the button, and the ink that spreads between them.
import { el, reducedMotion } from '../../lib/dom.js';

const colors = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(dark) {
    document.body.classList.toggle('dark-mode', dark);
    el('theme-toggle').setAttribute('aria-pressed', dark);
}

// Switching themes: ink spreads from the theme button until it covers the farthest corner, and
// under it the page already shows the other theme. The first paint does not animate.
//
// The ink is a pane over the page that inverts what is behind it (style.css, .theme-ink), not a
// picture of the page: everything under it stays live, so the running digits, the tilt and the
// background light carry on through the change without a hitch. (It used to be a View
// Transition, which freezes the page into a picture; Safari took about 0.1s over that, and the
// part not yet covered stood still until the ink reached it.) A black-and-white page inverted
// is its other theme to within a few shades; when the ink has covered everything the real theme
// takes its place and the pane goes.
let themeFade;
let settleTheme = null; // finishes the change under way at once
const inkSupported = CSS.supports('backdrop-filter', 'invert(1)') || CSS.supports('-webkit-backdrop-filter', 'invert(1)');
export function setTheme(theme, animate = false) {
    settleTheme?.();
    const dark = theme === 'dark';
    if (document.body.classList.contains('dark-mode') === dark) return applyTheme(dark);
    if (!animate || reducedMotion.matches) return applyTheme(dark);
    // Menus and dialogs are drawn above everything, the ink included: with one open, fade instead.
    if (inkSupported && !document.querySelector('dialog[open], :popover-open')) {
        const button = el('theme-toggle').getBoundingClientRect();
        const x = button.width ? button.left + button.width / 2 : innerWidth / 2;
        const y = button.height ? button.top + button.height / 2 : innerHeight / 2;
        const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 64;
        const root = document.documentElement;
        root.style.setProperty('--reveal-x', `${x}px`);
        root.style.setProperty('--reveal-y', `${y}px`);
        root.style.setProperty('--reveal-size', `${radius * 2}px`);
        root.classList.add('theme-reveal');
        const ink = document.createElement('div');
        ink.className = 'theme-ink';
        ink.setAttribute('aria-hidden', 'true');
        el('app').append(ink);
        const settle = () => {
            if (settleTheme !== settle) return;
            settleTheme = null;
            clearTimeout(late);
            // The real colours take over in one step: nothing fades from the old ones (the
            // digits would pass through grey), since the ink has already shown the change.
            root.classList.add('theme-swap');
            applyTheme(dark);
            ink.remove();
            root.classList.remove('theme-reveal');
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (!settleTheme) root.classList.remove('theme-swap');
            }));
        };
        settleTheme = settle;
        ink.addEventListener('animationend', settle);
        // Should the animation never report its end (a hidden tab), do not leave the pane up.
        const late = setTimeout(settle, 1500);
        return;
    }
    document.documentElement.classList.add('theme-fading');
    applyTheme(dark);
    clearTimeout(themeFade);
    themeFade = setTimeout(() => document.documentElement.classList.remove('theme-fading'), 450);
}

const systemTheme = () => (colors.matches ? 'dark' : 'light');
const THEME_KEY = 'theme';

// Every visit opens in the device's dark/light setting. A theme picked with the button lasts
// for this tab only (reloads included) and only while it differs from the device setting.
function rememberTheme(theme) {
    try {
        if (theme === systemTheme()) sessionStorage.removeItem(THEME_KEY);
        else sessionStorage.setItem(THEME_KEY, theme);
    } catch { /* Private browsing may block storage. */ }
}

function forgetTheme() {
    try { sessionStorage.removeItem(THEME_KEY); } catch { /* nothing stored */ }
}

export function preferredTheme() {
    // Older versions kept the pick forever, which stopped the site following the device.
    try { localStorage.removeItem(THEME_KEY); } catch { /* storage blocked */ }
    let picked;
    try { picked = sessionStorage.getItem(THEME_KEY); } catch { /* storage blocked */ }
    return picked === 'dark' || picked === 'light' ? picked : systemTheme();
}

export function initTheme() {
    el('theme-toggle').onclick = () => {
        settleTheme?.(); // a change still spreading counts as made
        const next = document.body.classList.contains('dark-mode') ? 'light' : 'dark';
        setTheme(next, true);
        rememberTheme(next);
    };
    // Changing the device's dark/light setting always wins: drop any earlier pick and follow it.
    colors.addEventListener('change', () => {
        forgetTheme();
        setTheme(systemTheme(), true);
    });
}
