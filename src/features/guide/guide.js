// The ? guide: four short slides with small animated scenes. Opens on the slide that fits the
// screen you are on; buttons, dots, swipe and ←/→ move between slides; Esc or × closes it.
import { playClockHint, playDialHint } from './guide-hint.js';

const dialog = document.getElementById('guide-dialog');
const track = document.getElementById('guide-track');
const viewport = document.getElementById('guide-viewport');
const slides = [...track.children];
const dotsBox = document.getElementById('guide-dots');
const prev = document.getElementById('guide-prev');
const next = document.getElementById('guide-next');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let index = 0;

const dots = slides.map((slide, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'guide-dot';
    dot.setAttribute('role', 'tab');
    dot.setAttribute('aria-label', slide.querySelector('h3').textContent);
    dot.addEventListener('click', () => go(i));
    dotsBox.append(dot);
    return dot;
});

function go(target, { instant = false } = {}) {
    index = Math.max(0, Math.min(slides.length - 1, target));
    track.classList.toggle('is-instant', instant || reducedMotion.matches);
    track.style.setProperty('--slide', index);
    slides.forEach((slide, i) => {
        const current = i === index;
        slide.classList.toggle('is-active', current);
        slide.inert = !current;
        // Restart the scene so it plays from its beginning on every visit.
        if (current) for (const scene of slide.querySelectorAll('.scene')) {
            scene.classList.remove('is-playing');
            void scene.offsetWidth;
            scene.classList.add('is-playing');
        }
    });
    dots.forEach((dot, i) => dot.setAttribute('aria-selected', i === index));
    prev.disabled = index === 0;
    next.textContent = index === slides.length - 1 ? '시작하기' : '다음';
    if (instant || reducedMotion.matches) pauseHidden();
}

// The scenes loop forever: those on slides out of view stop once their slide has moved away
// (a paused scene keeps its frame, and starts over when its slide comes back, see go).
function pauseHidden() {
    slides.forEach((slide, i) => {
        if (i !== index) for (const scene of slide.querySelectorAll('.scene.is-playing')) scene.classList.remove('is-playing');
    });
}
track.addEventListener('transitionend', event => {
    if (event.target === track && event.propertyName === 'transform') pauseHidden();
});

// Which slide helps most right now.
function startingSlide() {
    const timerOpen = !document.getElementById('timer-view').classList.contains('hidden');
    if (!timerOpen) return 0;
    const viewerWithPin = !document.getElementById('unlock-btn').classList.contains('hidden');
    return viewerWithPin ? 1 : 2;
}

let clockPreview = null;

// preview: how the clock hint shows units on the timer screen (clockPreview in features/timer/clock.js).
export function openGuide(preview) {
    clockPreview = preview ?? null;
    const timerOpen = !document.getElementById('timer-view').classList.contains('hidden');
    document.getElementById('guide-replay-clock-hint').classList.toggle('hidden', !timerOpen || !clockPreview);
    go(startingSlide(), { instant: true });
    dialog.showModal();
}

prev.addEventListener('click', () => go(index - 1));
next.addEventListener('click', () => (index === slides.length - 1 ? dialog.close() : go(index + 1)));
document.getElementById('guide-close').addEventListener('click', () => dialog.close());

dialog.addEventListener('keydown', event => {
    if (event.target.closest('input')) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
});

// Swipe between slides on touch screens.
let swipe = null;
viewport.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return;
    swipe = { x: event.clientX, y: event.clientY };
});
viewport.addEventListener('pointerup', event => {
    if (!swipe) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1));
});
viewport.addEventListener('pointercancel', () => { swipe = null; });

// Replay the scroll hint on the create screen.
document.getElementById('guide-replay-hint').addEventListener('click', () => {
    dialog.close();
    // From a timer, go home first (the back button knows how), then play it there.
    if (!document.getElementById('timer-view').classList.contains('hidden')) {
        document.getElementById('back-to-home').click();
    }
    setTimeout(() => playDialHint({ force: true }), 450);
});

// Replay the tap-the-digits hint on the timer screen that is open.
document.getElementById('guide-replay-clock-hint').addEventListener('click', () => {
    dialog.close();
    if (clockPreview) setTimeout(() => playClockHint(clockPreview, { force: true }), 350);
});

