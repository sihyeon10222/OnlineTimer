// Tilt: where the page is being looked at from, as two numbers from −1 to 1.
//
// On a computer it follows the mouse; on a phone or tablet, how the device is held (gyroscope).
// The numbers are written to <html> as --tilt-x and --tilt-y (right and down are positive), and
// the stylesheets do the rest: the digits turn to face that way, in perspective, and the things
// around them shift a few pixels by depth. With reduced motion both stay at 0, which is
// also what every page looks like before the first movement.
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

function write() {
    root.style.setProperty('--tilt-x', shown.x.toFixed(3));
    root.style.setProperty('--tilt-y', shown.y.toFixed(3));
}

// While the page is being cross-faded as two pictures (a theme change), the old picture cannot
// move, and it is still on screen until the new one has spread over it. A tilt that carried on
// at full speed would part the two pictures; one stopped dead and started again reads as a
// stutter. So the tilt slows almost to a stop for the first part of the change, while the old
// picture is still there, and then picks its speed back up smoothly. It never quite stops.
const SLOW = 0.06; // of normal speed, while both pictures show
let slowed; // { from, until }: timestamps (performance.now) of the change under way

export function easeTiltThrough(duration) {
    const now = performance.now();
    slowed = { from: now, until: now + duration };
}

function pace(time) {
    if (!slowed) return 1;
    const along = (time - slowed.from) / (slowed.until - slowed.from);
    if (along >= 1) {
        slowed = undefined;
        return 1;
    }
    // Down to the slow pace within the first 6%, held until 45%, then back up by the end.
    const smooth = u => u * u * (3 - 2 * u);
    if (along < 0.06) return 1 - (1 - SLOW) * smooth(Math.max(0, along) / 0.06);
    if (along < 0.45) return SLOW;
    return SLOW + (1 - SLOW) * smooth((along - 0.45) / 0.55);
}

function step(time) {
    const ease = last ? 1 - Math.exp(-Math.min(0.1, (time - last) / 1000) * follow * pace(time)) : 0;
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
let lastMouse = -Infinity;
let mouseStill;
window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    lastMouse = event.timeStamp;
    aim(event.clientX / innerWidth * 2 - 1, event.clientY / innerHeight * 2 - 1);
    clearTimeout(mouseStill);
    mouseStill = setTimeout(() => aim(0, 0, RETURN), STILL);
}, { passive: true });
// The mouse left the window: back to facing straight ahead.
root.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(mouseStill);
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
