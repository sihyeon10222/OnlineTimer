// Slot-machine digits: each digit is a reel that rolls to its new value.
//
// The real digit stays in the DOM (transparent) so text, width and baseline are unchanged.
// The visible reel is a strip of six 0–9 cycles drawn by CSS (.reel::after). Its position is
// a percentage of the strip's own height, so a font-size change (the clock refitting, a web
// font arriving) never restarts or jumps a roll.
//
// Rolls follow a damped spring with some starting speed: the reel glides off, slows down on its
// own, eases a little past the digit and settles back, all on one continuous curve. Damping is
// solved per roll so the overshoot is the same small fraction of a digit for a one-step tick
// and for a two-turn opening spin: elastic, never wobbly.
// While you watch, a changed digit rolls one step. Only when the clock first appears
// (opening or reloading the page) do the reels spin up and stop one after another.

const DIGIT = /\d/;
const CYCLE = 10;
const LINES = 61; // six cycles plus a closing 0, see .reel::after
const REST = 20; // the resting copy of each digit sits in the middle of the strip
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const TICK = { duration: 620, cycles: 0, overshoot: 0.1 };
const FLOURISH = { duration: 950, cycles: 1, overshoot: 0.12, stagger: 60, blur: true };
const INTRO = { duration: 1350, cycles: 2, overshoot: 0.14, stagger: 75, blur: true };
const KEYFRAMES = 60;
const LAUNCH = 1.3; // starting speed, in distances per natural period: the reel is already moving

// x'' = −(x − 1) − 2ζx', x(0) = 0, x'(0) = LAUNCH. Returns evenly spaced samples until at rest.
function simulate(zeta) {
    const dt = 0.005;
    const samples = [0];
    let x = 0;
    let v = LAUNCH;
    for (let t = 0; t < 80; t += dt) {
        v += (-(x - 1) - 2 * zeta * v) * dt;
        x += v * dt;
        samples.push(x);
        if (t > 1 && Math.abs(x - 1) < 4e-4 && Math.abs(v) < 4e-4) break;
    }
    return samples;
}

const curves = new Map();
// The spring whose single overshoot is `fraction` of the distance, as KEYFRAMES + 1 progress values.
function springCurve(fraction) {
    const key = Math.round(fraction * 2000);
    if (curves.has(key)) return curves.get(key);
    let low = 0.3;
    let high = 1.2;
    let samples;
    for (let step = 0; step < 24; step += 1) {
        const zeta = (low + high) / 2;
        samples = simulate(zeta);
        const overshoot = Math.max(...samples) - 1;
        if (overshoot > fraction) low = zeta; else high = zeta;
    }
    const curve = Array.from({ length: KEYFRAMES + 1 }, (_, index) =>
        index === KEYFRAMES ? 1 : samples[Math.round(index / KEYFRAMES * (samples.length - 1))]);
    curves.set(key, curve);
    return curve;
}

const at = position => `translateY(calc(${position} * -100% / ${LINES}))`;

// Where the strip is right now, including part-way through a roll.
function currentPosition(reel) {
    const style = getComputedStyle(reel, '::after');
    const line = parseFloat(style.height) / LINES;
    const offset = new DOMMatrix(style.transform).m42;
    return line ? -offset / line : reel.reelRest;
}

function rest(reel, digit) {
    reel.reelRest = REST + digit;
    reel.style.setProperty('--d', reel.reelRest);
}

// Position along a sampled path at progress u (0–1), linearly between samples.
function along(path, u) {
    const index = Math.min(Math.max(u, 0), 1) * (path.length - 1);
    const low = Math.floor(index);
    const high = Math.min(path.length - 1, low + 1);
    return path[low] + (path[high] - path[low]) * (index - low);
}

// Run a sampled path of strip positions. Remembers it so a later change can continue it.
function run(reel, path, duration, delay, keepBlur = false) {
    reel.reelAnimation?.cancel();
    if (!keepBlur) reel.reelBlur?.cancel();
    reel.reelMotion = { path, duration, start: document.timeline.currentTime + delay };
    if (reducedMotion.matches) return null;
    const animation = reel.animate(
        path.map((position, index) => ({ offset: index / (path.length - 1), transform: at(position) })),
        { duration, delay, fill: 'backwards', pseudoElement: '::after' }
    );
    animation.onfinish = () => { if (reel.reelAnimation === animation) reel.reelMotion = null; };
    reel.reelAnimation = animation;
    return animation;
}

function play(reel, from, to, { duration, overshoot, blur }, delay) {
    const distance = Math.abs(to - from) || 1;
    const curve = springCurve(Math.min(0.5, overshoot / distance));
    const options = { duration, delay, fill: 'backwards', pseudoElement: '::after' };
    reel.reelBlur?.cancel();
    if (!run(reel, curve.map(progress => from + (to - from) * progress), duration, delay)) return;
    if (blur) {
        reel.reelBlur = reel.animate([
            { offset: 0, filter: 'blur(0)' },
            { offset: 0.1, filter: 'blur(0.03em)' },
            { offset: 0.5, filter: 'blur(0.01em)' },
            { offset: 0.72, filter: 'blur(0)' },
            { offset: 1, filter: 'blur(0)' }
        ], { ...options, easing: 'linear' });
    }
}

const ease = u => u * u * (3 - 2 * u); // starts and ends with zero speed

// A new digit while the reel is still moving: keep the current path (and its speed) and bend
// the remaining part so it lands on the new digit instead. No restart, no change of direction.
function retarget(reel, to, down) {
    const motion = reel.reelMotion;
    if (!motion || reducedMotion.matches) return false;
    const elapsed = document.timeline.currentTime - motion.start;
    const remaining = motion.duration - elapsed;
    if (remaining < 160) return false;
    const end = motion.path.at(-1);
    const glyph = ((Math.round(end) % CYCLE) + CYCLE) % CYCLE;
    const shift = down ? -((glyph - to + CYCLE) % CYCLE) : (to - glyph + CYCLE) % CYCLE;
    rest(reel, to);
    if (elapsed <= 0) {
        // Still waiting for its turn to start: just aim the whole path at the new digit.
        run(reel, motion.path.map(position => position + shift), motion.duration, -elapsed, true);
        return true;
    }
    const steps = 60;
    const path = Array.from({ length: steps + 1 }, (_, index) => {
        const s = index / steps;
        return along(motion.path, (elapsed + s * remaining) / motion.duration) + shift * ease(s);
    });
    run(reel, path, remaining, 0, true);
    return true;
}

function spin(reel, to, timing, delay, down) {
    if (retarget(reel, to, down)) return;
    // Start from wherever the strip is, moved to the middle copy of the same glyph (an
    // invisible jump of whole cycles) so there is room to travel either way.
    let start = currentPosition(reel);
    start -= CYCLE * Math.round((start - (REST + 5)) / CYCLE);
    const glyph = ((Math.round(start) % CYCLE) + CYCLE) % CYCLE;
    // Countdowns roll down (smaller strip index), stopwatches up.
    const steps = (down ? (glyph - to + CYCLE) % CYCLE : (to - glyph + CYCLE) % CYCLE) + timing.cycles * CYCLE;
    const target = Math.round(start) + (down ? -steps : steps);
    // When the roll ends the strip rests on the middle copy of `to`: same glyph as `target`.
    rest(reel, to);
    play(reel, start, target, timing, delay);
}

// Opening spin: each reel runs two full turns onto its digit, left to right, in the same
// direction the timer counts (down for countdowns, up for stopwatches).
function intro(container, down) {
    const turns = INTRO.cycles * CYCLE;
    container.querySelectorAll('.reel').forEach((reel, index) => {
        const from = reel.reelRest + (down ? turns : -turns);
        play(reel, from, reel.reelRest, INTRO, index * INTRO.stagger);
    });
}

function build(container, chars) {
    container.replaceChildren(...chars.map(char => {
        if (!DIGIT.test(char)) return document.createTextNode(char);
        const reel = document.createElement('span');
        reel.className = 'reel';
        reel.textContent = char;
        rest(reel, Number(char));
        return reel;
    }));
}

// `down`: the timer counts down, so reels roll downward.
// `entrance`: this is the clock's first appearance on screen, so play the opening spin.
// `flourish`: a deliberate jump (a preset, a reset): changed reels spin once, left to right.
export function setReels(container, text, { down = false, entrance = false, flourish = false } = {}) {
    if (container.reelText === text) return;
    const chars = [...text];
    const shape = chars.map(char => (DIGIT.test(char) ? '#' : char)).join('');
    if (container.reelShape !== shape) {
        // New layout (first paint, more digits, another unit): build in place.
        build(container, chars);
        if (entrance) intro(container, down);
    } else {
        const reels = [...container.childNodes];
        let order = 0;
        chars.forEach((char, index) => {
            const reel = reels[index];
            if (reel.nodeType !== Node.ELEMENT_NODE || reel.textContent === char) return;
            reel.textContent = char;
            if (flourish) spin(reel, Number(char), FLOURISH, order++ * FLOURISH.stagger, down);
            else spin(reel, Number(char), TICK, 0, down);
        });
    }
    container.reelShape = shape;
    container.reelText = text;
}
