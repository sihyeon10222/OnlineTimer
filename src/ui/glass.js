// Liquid glass: where the light falls on a button.
//
// The stylesheet draws a soft light inside each glass control and lets it swell; this file only
// says where. While the pointer is over a control, --gx / --gy (pixels from the control's own
// corner) follow it. A touch has no hover, so a touched control is marked with data-touch for as
// long as the finger is down, and a moment longer, so that a quick tap still shows the light
// gathering and the glass springing back.

const GLASS = '.primary-btn, .secondary-btn, .icon-btn, .preset-btn, .menu-item, .segmented button';
const LINGER = 320; // ms a tap stays lit at least
const touched = new Map(); // control → { since, timer }

// Hover effects need a pointer that can hover: a mouse, or an Apple Pencil held over an iPad.
// The stylesheet keys them on <html data-hover>, set while such a pointer is in use, rather than
// on (hover: hover): an iPad reports no hover (its main pointer is a finger) even with a pencil
// that hovers, and a finger must not leave a control looking hovered after a tap.
const root = document.documentElement;
const hoverDevice = matchMedia('(hover: hover)');
let hovered;
const setHover = on => {
    if (on !== hovered) root.toggleAttribute('data-hover', hovered = on);
};
setHover(hoverDevice.matches);
hoverDevice.addEventListener('change', () => setHover(hoverDevice.matches));
document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') setHover(false);
}, { passive: true });
// The pencil lifted out of range: nothing is under it any more.
root.addEventListener('pointerleave', event => {
    if (event.pointerType === 'pen') setHover(false);
});

const glassAt = event => (event.target instanceof Element ? event.target.closest(GLASS) : null);

function light(control, event) {
    const box = control.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // In the control's own layout pixels: it may be drawn larger than it is laid out (swelling).
    control.style.setProperty('--gx', `${((event.clientX - box.left) / box.width * control.offsetWidth).toFixed(1)}px`);
    control.style.setProperty('--gy', `${((event.clientY - box.top) / box.height * control.offsetHeight).toFixed(1)}px`);
}

function release(control) {
    const state = touched.get(control);
    if (!state) return;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
        touched.delete(control);
        delete control.dataset.touch;
    }, Math.max(0, LINGER - (performance.now() - state.since)));
}

const releaseAll = () => {
    for (const control of touched.keys()) release(control);
};

document.addEventListener('pointermove', event => {
    const hovering = event.pointerType === 'mouse' || (event.pointerType === 'pen' && event.buttons === 0);
    if (hovering) setHover(true);
    // A mouse moving with no button held: any press has ended, even one let go outside the
    // window, where its release was never reported here.
    if (touched.size && (event.pointerType === 'mouse' || event.pointerType === 'pen') && event.buttons === 0) releaseAll();
    const control = glassAt(event);
    if (control) light(control, event);
}, { passive: true });

document.addEventListener('pointerdown', event => {
    const control = glassAt(event);
    if (!control || control.disabled) return;
    light(control, event);
    clearTimeout(touched.get(control)?.timer);
    touched.set(control, { since: performance.now() });
    control.dataset.touch = '';
}, { passive: true });

for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, releaseAll, { passive: true });
window.addEventListener('blur', releaseAll);
