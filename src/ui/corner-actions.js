import { el, touchDevice } from '../lib/dom.js';

// The help + theme pair sits in the bottom-right corner of what is visible right now (the visual
// viewport shrinks for the on-screen keyboard and moves with pinch zoom, while position: fixed
// follows the layout viewport). When a button, field or text is under that corner, the pair
// slides up to the nearest spot on the right edge where it covers nothing; only when no such
// spot is on screen does it stay in the corner over the content. While you type on a touch
// screen it steps aside.
const CORNER_OBSTACLES = 'button, a[href], input, select, textarea, label, h1, h2, h3, p, li, #timer-display, .timer-clock, .segmented';
const CORNER_GAP = 8;
let cornerFrame = 0;
let cornerLift = 0;

// What could be under the pair: boxes in the band from `top` to `bottom` and from `left` to
// `right` (the pair's column, gap included). The cheap box test comes first; whether it is shown
// at all is asked only of what is in that band.
function cornerObstacles(corner, top, bottom, left, right) {
    const rects = [];
    for (const element of el('app').querySelectorAll(CORNER_OBSTACLES)) {
        if (corner.contains(element) || element.closest('dialog:not([open]), [popover]:not(:popover-open)')) continue;
        // In fullscreen the display box fills the whole middle of the screen; only the digits count.
        if (element.id === 'timer-display' && document.fullscreenElement) continue;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.bottom < top || rect.top > bottom) continue;
        if (rect.right <= left || rect.left >= right) continue;
        if (!element.checkVisibility({ visibilityProperty: true })) continue;
        if (getComputedStyle(element).clipPath === 'inset(50%)') continue;
        rects.push(rect);
    }
    return rects;
}

function placeCorner() {
    cornerFrame = 0;
    const corner = el('corner-actions');
    const view = window.visualViewport;
    const offsetBottom = view ? Math.max(0, innerHeight - (view.offsetTop + view.height)) : 0;
    const offsetRight = view ? Math.max(0, innerWidth - (view.offsetLeft + view.width)) : 0;
    corner.style.setProperty('--corner-bottom', `${Math.round(offsetBottom)}px`);
    corner.style.setProperty('--corner-right', `${Math.round(offsetRight)}px`);
    const typing = touchDevice.matches && document.activeElement?.matches('input:not([type="button"], [type="checkbox"]), textarea');
    corner.toggleAttribute('data-away', Boolean(typing));
    if (!corner.checkVisibility()) return;

    // Where the corner spot is, without any lift: from the resolved insets, not the (moving) box.
    const style = getComputedStyle(corner);
    const width = corner.offsetWidth;
    const height = corner.offsetHeight;
    const right = innerWidth - parseFloat(style.right);
    const left = right - width;
    const naturalBottom = innerHeight - parseFloat(style.bottom);
    const visibleTop = (view?.offsetTop ?? 0) + CORNER_GAP;
    const obstacles = cornerObstacles(corner, visibleTop, naturalBottom, left - CORNER_GAP, right + CORNER_GAP);

    // The lowest spot, from the corner upwards, whose box (plus a small gap) touches nothing.
    let lift = 0;
    let found = false;
    while (naturalBottom - lift - height >= visibleTop) {
        const bottom = naturalBottom - lift;
        const top = bottom - height;
        const blocking = obstacles.filter(rect => rect.bottom > top - CORNER_GAP && rect.top < bottom + CORNER_GAP);
        if (!blocking.length) { found = true; break; }
        // Jump straight above the highest thing in the way instead of stepping pixel by pixel.
        lift = naturalBottom - (Math.min(...blocking.map(rect => rect.top)) - CORNER_GAP);
    }
    lift = found ? Math.round(lift) : 0;
    corner.toggleAttribute('data-crowded', !found);
    // What is under the corner drifts a few pixels with the tilt (tilt.js). A lift this close to
    // the current one need not be taken while the current place still touches nothing: stay
    // put, do not hop.
    if (lift && cornerLift && Math.abs(lift - cornerLift) < CORNER_GAP) {
        const bottom = naturalBottom - cornerLift;
        if (!obstacles.some(rect => rect.bottom > bottom - height && rect.top < bottom)) return;
    }
    if (lift !== cornerLift) {
        cornerLift = lift;
        corner.style.setProperty('--corner-lift', `${lift}px`);
    }
}

export function scheduleCorner() {
    cornerFrame ||= requestAnimationFrame(placeCorner);
}

export function initCornerActions() {
    window.visualViewport?.addEventListener('resize', scheduleCorner);
    window.visualViewport?.addEventListener('scroll', scheduleCorner);
    window.addEventListener('resize', scheduleCorner);
    window.addEventListener('scroll', scheduleCorner, { passive: true });
    el('app').addEventListener('scroll', scheduleCorner, { passive: true }); // fullscreen scrolls #app
    document.addEventListener('focusin', scheduleCorner);
    document.addEventListener('focusout', scheduleCorner);
    // Content that appears, moves or changes size under the corner: lists, messages, other views.
    new ResizeObserver(scheduleCorner).observe(document.body);
    // (The ticking digits change every frame without moving anything: ignore them.)
    new MutationObserver(records => {
        if (records.some(record => !record.target.closest?.('#timer-display, .dial-reels, .reel')
            && !record.target.parentElement?.closest('#timer-display, .dial-reels'))) scheduleCorner();
    }).observe(el('app'), {
        subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'inert']
    });
    // Entry animations move things into place: check again once they land.
    document.addEventListener('animationend', scheduleCorner, true);
    document.addEventListener('transitionend', event => { if (event.target !== el('corner-actions')) scheduleCorner(); }, true);
    document.fonts?.ready.then(scheduleCorner);
    placeCorner();
}
