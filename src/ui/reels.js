// Slot-machine digits: each digit is a reel that rolls to its new value.
//
// The real digit stays in the DOM (transparent) so text, width and baseline are unchanged.
// What you see is .reel::after: a short strip of digits, one em apart, shifted by a fraction of
// a line, so a digit follows closely behind the one leaving. A frame loop moves a continuous
// position along the roll and redraws only that small strip, so nothing tall is ever handed to
// the GPU. (A full 0–9 strip was ~15,000px tall at clock size; on 2× and 3× screens that exceeds
// the GPU texture limit, which drew the moving strip slightly off and made it jump back when the
// roll ended.)
//
// Rolls follow a damped spring with some starting speed: the reel glides off, slows down on its
// own, eases a little past the digit and settles back, all on one continuous curve. Damping is
// solved per roll so the overshoot is the same small fraction of a digit for a one-step tick
// and for the opening spin: elastic, never wobbly.
// While you watch, a changed digit rolls one step. Only when the clock first appears
// (opening or reloading the page) do the reels spin up and stop one after another.

const DIGIT = /\d/;
const CYCLE = 10;
const REST = 20; // positions are kept around here; any integer shows the digit (position mod 10)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// `stagger`: how much later each further reel lands, so they stop one after another.
const TICK = { duration: 620, steps: 0, overshoot: 0.1 };
const FLOURISH = { duration: 800, steps: 10, overshoot: 0.12, stagger: 55 };
const INTRO = { duration: 950, steps: 15, overshoot: 0.14, stagger: 50 };
const SAMPLES = 120;
const LAUNCH = 1.3; // starting speed, in distances per natural period: the reel is already moving
const MAX_BLUR = 0.035; // em, at full spinning speed

// x'' = −(x − 1) − 2ζx', x(0) = 0, x'(0) = LAUNCH. Samples until the motion is visibly over
// (within 0.3% and nearly still); the tail below that is handled by `land` instead of simulated.
function simulate(zeta) {
    const dt = 0.005;
    const samples = [0];
    let x = 0;
    let v = LAUNCH;
    for (let t = 0; t < 80; t += dt) {
        v += (-(x - 1) - 2 * zeta * v) * dt;
        x += v * dt;
        samples.push(x);
        if (t > 1 && Math.abs(x - 1) < 3e-3 && Math.abs(v) < 6e-3) break;
    }
    return samples;
}

const smoothstep = u => u * u * (3 - 2 * u); // 0 → 1, starting and ending with zero speed
// A spring never quite arrives: its leftover offset, times a long distance, used to crawl at
// sub-pixel speed and then snap a few pixels in the last frame. Fade that leftover out over the
// last 40% so the curve reaches exactly 1, with zero speed, at the end.
function land(curve) {
    const from = Math.floor(curve.length * 0.6);
    return curve.map((x, index) => {
        if (index < from) return x;
        const fade = smoothstep((index - from) / (curve.length - 1 - from));
        return 1 - (1 - x) * (1 - fade);
    });
}

const curves = new Map();
// The spring whose single overshoot is `fraction` of the distance, as SAMPLES + 1 progress values.
function springCurve(fraction) {
    const key = Math.round(fraction * 2000);
    if (curves.has(key)) return curves.get(key);
    let low = 0.3;
    let high = 1.2;
    let samples;
    for (let step = 0; step < 24; step += 1) {
        const zeta = (low + high) / 2;
        samples = simulate(zeta);
        let peak = 0;
        for (const x of samples) if (x > peak) peak = x;
        if (peak - 1 > fraction) low = zeta; else high = zeta;
    }
    const curve = land(Array.from({ length: SAMPLES + 1 }, (_, index) =>
        samples[Math.round(index / SAMPLES * (samples.length - 1))]));
    curves.set(key, curve);
    return curve;
}

// Position along a sampled path at progress u (0–1), linearly between samples.
function along(path, u) {
    const index = Math.min(Math.max(u, 0), 1) * (path.length - 1);
    const low = Math.floor(index);
    const high = Math.min(path.length - 1, low + 1);
    return path[low] + (path[high] - path[low]) * (index - low);
}

const digitAt = index => ((index % CYCLE) + CYCLE) % CYCLE;

// How much of a digit is there, by how far (in lines) it is from the row. It is whole while it
// is near, then thins out, and is gone exactly one line away: where the next digit has taken its
// place. So nothing is ever removed while it can still be seen. The stretch where it stays whole
// is wider than any overshoot, so a digit springing past its place does not dim.
const WHOLE = 0.45;
const presence = distance => 1 - smoothstep(Math.min(1, Math.max(0, (distance - WHOLE) / (1 - WHOLE))));

const BLANK = ' '; // keeps its line in the strip, draws nothing

// Show the strip at a (fractional) position. The strip is three lines: a spare one, then the
// two rows the position lies between (the middle line is `row`, which is what stands in the
// window when the position is a whole number). --f shifts the strip by the fraction of a line;
// --upper and --lower are how much of each of the two rows is there (see `presence`).
//
// Only the rows a roll actually passes (reel.reelSpan, from where it starts to where it lands)
// are drawn, so a roll that springs a little past its digit shows nothing beyond it.
function draw(reel, position) {
    const row = Math.floor(position);
    const fraction = position - row;
    const rest = Math.round(position);
    const [first, last] = reel.reelSpan ?? [rest, rest];
    const shown = index => (index >= first && index <= last ? digitAt(index) : BLANK);
    const strip = `${BLANK}\n${shown(row)}\n${shown(row + 1)}`;
    if (reel.reelStrip !== strip) {
        reel.reelStrip = strip;
        reel.dataset.strip = strip;
    }
    const speed = Math.abs(position - (reel.reelPos ?? position));
    reel.reelPos = position;
    setVar(reel, '--f', fraction.toFixed(4));
    setVar(reel, '--upper', presence(fraction).toFixed(3));
    setVar(reel, '--lower', presence(1 - fraction).toFixed(3));
    setVar(reel, '--blur', `${Math.min(MAX_BLUR, speed * 0.03).toFixed(4)}em`);
}

// A frame often leaves some of these as they were (a digit stays whole for most of a roll):
// write only the ones that change.
function setVar(reel, name, value) {
    const vars = reel.reelVars ??= {};
    if (vars[name] === value) return;
    vars[name] = value;
    reel.style.setProperty(name, value);
}

// One frame loop drives every moving reel and stops when none are left.
const moving = new Set();
let frame = 0;

function step(now) {
    for (const reel of moving) {
        const motion = reel.reelMotion;
        if (!reel.isConnected || !motion) {
            moving.delete(reel);
            continue;
        }
        const elapsed = now - motion.start;
        if (elapsed >= motion.duration) {
            reel.reelMotion = null;
            reel.reelSpan = null;
            moving.delete(reel);
            draw(reel, motion.path.at(-1));
            setVar(reel, '--blur', '0em');
        } else {
            draw(reel, along(motion.path, elapsed / motion.duration));
        }
    }
    frame = moving.size ? requestAnimationFrame(step) : 0;
}

function run(reel, path, duration) {
    if (reducedMotion.matches) {
        reel.reelMotion = null;
        reel.reelSpan = null;
        moving.delete(reel);
        draw(reel, path.at(-1));
        setVar(reel, '--blur', '0em');
        return;
    }
    // The rows between where this roll starts (possibly mid-roll) and the digit it lands on.
    const from = path[0];
    const to = path.at(-1);
    reel.reelSpan = [Math.floor(Math.min(from, to) + 1e-6), Math.ceil(Math.max(from, to) - 1e-6)];
    reel.reelMotion = { path, duration, start: performance.now() };
    moving.add(reel);
    reel.reelPos = from; // a whole-cycle move to the start is not speed: no blur spike
    draw(reel, from);
    frame ||= requestAnimationFrame(step);
}

function play(reel, from, to, { overshoot }, duration) {
    const curve = springCurve(Math.min(0.5, overshoot / (Math.abs(to - from) || 1)));
    run(reel, curve.map(progress => from + (to - from) * progress), duration);
}

// A new digit while the reel is still moving: keep the current path (and its speed) and bend
// the remaining part so it lands on the new digit instead. No restart, no change of direction.
function retarget(reel, to, down) {
    const motion = reel.reelMotion;
    if (!motion || reducedMotion.matches) return false;
    const elapsed = Math.max(0, performance.now() - motion.start);
    const remaining = motion.duration - elapsed;
    if (remaining < 160) return false;
    const glyph = digitAt(Math.round(motion.path.at(-1)));
    const shift = down ? -((glyph - to + CYCLE) % CYCLE) : (to - glyph + CYCLE) % CYCLE;
    const path = Array.from({ length: SAMPLES + 1 }, (_, index) => {
        const s = index / SAMPLES;
        return along(motion.path, (elapsed + s * remaining) / motion.duration) + shift * smoothstep(s);
    });
    run(reel, path, remaining);
    return true;
}

function spin(reel, to, timing, duration, down) {
    if (retarget(reel, to, down)) return;
    // Start from where the reel is, moved by whole cycles (same digit) back near REST.
    let start = reel.reelPos ?? REST;
    start -= CYCLE * Math.round((start - (REST + 5)) / CYCLE);
    const glyph = digitAt(Math.round(start));
    // Countdowns roll down (digits arrive from above), stopwatches up.
    const steps = (down ? (glyph - to + CYCLE) % CYCLE : (to - glyph + CYCLE) % CYCLE) + timing.steps;
    play(reel, start, Math.round(start) + (down ? -steps : steps), timing, duration);
}

// Opening spin: every reel starts turning at once, in the direction the timer counts, and they
// land on their digits one after another, left to right. Each reel to the right runs a little
// longer and one digit further, so none of them stands still waiting for its turn.
function intro(container, down) {
    container.querySelectorAll('.reel').forEach((reel, index) => {
        const to = reel.reelPos;
        const steps = INTRO.steps + index;
        play(reel, to + (down ? steps : -steps), to, INTRO, INTRO.duration + index * INTRO.stagger);
    });
}

function build(container, chars) {
    container.replaceChildren(...chars.map(char => {
        if (!DIGIT.test(char)) return document.createTextNode(char);
        const reel = document.createElement('span');
        reel.className = 'reel';
        reel.textContent = char;
        draw(reel, REST + Number(char));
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
        const reels = container.childNodes;
        let order = 0;
        chars.forEach((char, index) => {
            const reel = reels[index];
            if (reel.nodeType !== Node.ELEMENT_NODE || reel.textContent === char) return;
            reel.textContent = char;
            // Changed reels all start at once and, in a flourish, land one after another.
            if (flourish) spin(reel, Number(char), FLOURISH, FLOURISH.duration + order++ * FLOURISH.stagger, down);
            else spin(reel, Number(char), TICK, TICK.duration, down);
        });
    }
    container.reelShape = shape;
    container.reelText = text;
}
