import { el, touchDevice } from '../lib/dom.js';

// The help + theme pair stays in the bottom-right corner of what is visible right now (pinch zoom
// moves the visual viewport, while position: fixed follows the layout viewport). It never moves
// to dodge content: sliding out of the way as the page scrolled under it made it hop up and down
// on phones. While you type on a touch screen it steps aside.
let cornerFrame = 0;

function placeCorner() {
    cornerFrame = 0;
    const corner = el('corner-actions');
    // Only pinch zoom needs this: position: fixed already follows the browser bars. While Safari's
    // bottom bar slides in or out the two viewports disagree for a few frames, and following
    // that pushed the pair up and back down on top of the bar's own move. (While you type on a
    // touch screen the pair is away anyway.)
    const zoomed = window.visualViewport && window.visualViewport.scale > 1.01;
    const view = zoomed ? window.visualViewport : null;
    const offsetBottom = view ? Math.max(0, innerHeight - (view.offsetTop + view.height)) : 0;
    const offsetRight = view ? Math.max(0, innerWidth - (view.offsetLeft + view.width)) : 0;
    corner.style.setProperty('--corner-bottom', `${Math.round(offsetBottom)}px`);
    corner.style.setProperty('--corner-right', `${Math.round(offsetRight)}px`);
    const typing = touchDevice.matches && document.activeElement?.matches('input:not([type="button"], [type="checkbox"]), textarea');
    corner.toggleAttribute('data-away', Boolean(typing));
}

export function scheduleCorner() {
    cornerFrame ||= requestAnimationFrame(placeCorner);
}

export function initCornerActions() {
    window.visualViewport?.addEventListener('resize', scheduleCorner);
    window.visualViewport?.addEventListener('scroll', scheduleCorner);
    window.addEventListener('resize', scheduleCorner);
    document.addEventListener('focusin', scheduleCorner);
    document.addEventListener('focusout', scheduleCorner);
    placeCorner();
}
