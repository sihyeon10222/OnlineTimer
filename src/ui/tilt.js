// Tilt: where the page is being looked at from, as two numbers from −1 to 1.
//
// On a computer it follows the mouse; on a phone or tablet, how the device is held (gyroscope).
// The numbers are written as --tilt-x and --tilt-y (right and down are positive) on the elements
// that move, and the stylesheets do the rest: the digits turn to face that way, in perspective,
// and the things around them shift a few pixels by depth. With reduced motion both stay at 0,
// which is also what every page looks like before the first movement.
//
// An Apple Pencil held over an iPad's screen (hovering, not touching) is a pointer too: it
// tilts the page exactly as a mouse does. A pen touching the screen is a hand on the page,
// like a finger, and does not.
//
// The tilt answers movement, not position: once the mouse or the hand has been still for a
// moment, the page eases back to facing straight ahead, and the next movement starts from there.

const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const FOLLOW = 7; // per second: how quickly the page catches up with the pointer or the hand
const RETURN = 2.4; // per second: how gently it comes back to rest once they are still
const STILL = 1100; // ms without movement before it comes back
const SETTLED = 0.002;
const clamp = value => Math.max(-1, Math.min(1, value));

const target = { x: 0, y: 0 };
const shown = { x: 0, y: 0 };
let frame;
let last = 0;
let follow = FOLLOW;

// Every element whose style uses the two numbers. They are written on each of these rather than
// once on <html>: from there they would be inherited by the whole page, and every frame would
// restyle all of it (style.css registers them as not inherited). All of them are in the page from
// the start; the clock's digits, which are not, take theirs from the display.
const TILTED = [
    '.timer-type-selector', '.create-mode-selector', '.presets', '.name-field', '.create-action', '.dial',
    '.timer-heading', '.timer-display', '.timer-controls', '.timer-info',
    '.segmented.pills', '.secondary-btn'
].join();
const tilted = document.querySelectorAll(TILTED);

// The last frames of an ease round to the same value: skip the writes that change nothing.
const written = { x: '', y: '' };
function put(name, value) {
    for (const element of tilted) element.style.setProperty(name, value);
}
function write() {
    const x = shown.x.toFixed(3);
    const y = shown.y.toFixed(3);
    if (x !== written.x) put('--tilt-x', written.x = x);
    if (y !== written.y) put('--tilt-y', written.y = y);
}

function step(time) {
    const ease = last ? 1 - Math.exp(-Math.min(0.1, (time - last) / 1000) * follow) : 0;
    last = time;
    shown.x += (target.x - shown.x) * ease;
    shown.y += (target.y - shown.y) * ease;
    const settled = Math.abs(target.x - shown.x) < SETTLED && Math.abs(target.y - shown.y) < SETTLED;
    if (settled) Object.assign(shown, target);
    write();
    // Frames run only while something is moving.
    frame = settled ? undefined : requestAnimationFrame(step);
    if (settled) last = 0;
}

function aim(x, y, speed = FOLLOW) {
    follow = speed;
    target.x = reducedMotion.matches ? 0 : clamp(x);
    target.y = reducedMotion.matches ? 0 : clamp(y);
    if (frame === undefined && (Math.abs(target.x - shown.x) >= SETTLED || Math.abs(target.y - shown.y) >= SETTLED)) {
        frame = requestAnimationFrame(step);
    }
}

// Mouse: the position in the window, from its centre. Touches do not tilt (the hand does).
// The window's size is kept from its resize events rather than read on every move.
let lastMouse = -Infinity;
let viewport = { width: innerWidth, height: innerHeight };
window.addEventListener('resize', () => { viewport = { width: innerWidth, height: innerHeight }; }, { passive: true });

// One timer watches for the mouse coming to rest: it wakes STILL after the first move, and
// again for whatever is left until STILL has passed since the latest one.
let movedAt = 0;
let stillTimer;
function checkStill() {
    const idle = performance.now() - movedAt;
    if (idle < STILL) {
        stillTimer = setTimeout(checkStill, STILL - idle);
        return;
    }
    stillTimer = undefined;
    aim(0, 0, RETURN);
}
function stopStill() {
    clearTimeout(stillTimer);
    stillTimer = undefined;
}

const hovering = event => event.pointerType === 'mouse' || (event.pointerType === 'pen' && event.buttons === 0);
window.addEventListener('pointermove', event => {
    if (!hovering(event)) return;
    lastMouse = event.timeStamp;
    movedAt = performance.now();
    aim(event.clientX / viewport.width * 2 - 1, event.clientY / viewport.height * 2 - 1);
    stillTimer ??= setTimeout(checkStill, STILL);
}, { passive: true });
// The mouse left the window, or the pencil was lifted away from the screen: back to facing
// straight ahead.
root.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    stopStill();
    aim(0, 0);
});

// Gyroscope: how far the device has been turned from the way it is usually held. That resting
// pose is learned from the readings themselves. While the hand is moving it follows slowly, so
// a turn shows in full; once the device has been held still for a moment it catches up within
// about a second, and the page faces you again however the device is now held.
const RANGE = 14; // degrees of turning for a full tilt
const REST_FOLLOW = 0.004; // per reading (about 60 a second), while moving
const REST_SETTLE = 0.045; // per reading, once still
const MOVED = 1.5; // degrees: less than this from where it last moved is a hand holding still
let rest;
let held; // the pose at the last real movement, and when

function turned(event) {
    // No sensor (a desktop reports empty readings), or a mouse is in use on a touch laptop.
    if (event.beta === null || event.gamma === null || event.timeStamp - lastMouse < 2000) return;
    // beta: top edge toward you / away. gamma: right edge down / up. Both in the device's own
    // portrait frame, so a rotated screen swaps them.
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const [across, along] = angle === 90 ? [event.beta, -event.gamma]
        : angle === 270 || angle === -90 ? [-event.beta, event.gamma]
            : angle === 180 ? [-event.gamma, -event.beta]
                : [event.gamma, event.beta];
    if (!rest || rest.angle !== angle) {
        rest = { angle, across, along };
        held = undefined;
    }
    if (!held || Math.hypot(across - held.across, along - held.along) > MOVED) held = { across, along, at: event.timeStamp };
    const settle = event.timeStamp - held.at > STILL ? REST_SETTLE : REST_FOLLOW;
    rest.across += (across - rest.across) * settle;
    rest.along += (along - rest.along) * settle;
    aim((across - rest.across) / RANGE, (along - rest.along) / RANGE);
}

const Orientation = window.DeviceOrientationEvent;
if (Orientation && navigator.maxTouchPoints > 0) {
    const listen = () => window.addEventListener('deviceorientation', turned, { passive: true });
    listen();
    // iOS sends nothing until the person has been asked, and only asks from a tap. Where the
    // browser needs no permission this resolves at once without a prompt.
    if (typeof Orientation.requestPermission === 'function') {
        window.addEventListener('click', () => {
            Orientation.requestPermission().then(answer => {
                if (answer === 'granted') listen();
            }).catch(() => { /* not allowed: the page simply stays flat */ });
        }, { once: true });
    }
}

reducedMotion.addEventListener('change', () => aim(target.x, target.y));
