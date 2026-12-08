import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// The digits roll like the numbers on a wheel. A digit leaving the row has to fade away on its
// own: it must never be taken off the strip while it can still be seen.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
});

const timer = settings => encodeSnapshot(normalizeLegacy({ type: 'countdown', duration: 3600, timerName: '회의 발표', ...settings }, Date.now()));

// Every frame of the seconds digit for a while: which two rows are on the strip, and how much of
// each is there.
const watchSeconds = (page, duration) => page.evaluate(duration => new Promise(resolve => {
    const reel = [...document.querySelectorAll('#timer-display [data-time] .reel')].at(-1);
    const frames = [];
    const started = performance.now();
    const sample = () => {
        const [spare, upper, lower] = reel.dataset.strip.split('\n');
        frames.push({
            spare, upper, lower,
            upperThere: Number(reel.style.getPropertyValue('--upper')),
            lowerThere: Number(reel.style.getPropertyValue('--lower')),
            moving: Boolean(reel.reelMotion)
        });
        if (performance.now() - started < duration) requestAnimationFrame(sample);
        else resolve(frames);
    };
    requestAnimationFrame(sample);
}), duration);

const seen = frame => new Map([[frame.upper, frame.upperThere], [frame.lower, frame.lowerThere]]
    .filter(([digit, there]) => /\d/.test(digit) && there > 0));

test('a digit that rolls away has faded out before it is removed', async ({ page }) => {
    await page.goto(`/${timer({ active: true, startTime: Date.now(), pauseTime: 3000 })}`);
    await expect(page.locator('#timer-display .reel').first()).toBeVisible();
    await page.waitForTimeout(2200); // the opening spin is over
    const frames = await watchSeconds(page, 2400);

    // It did roll, with the outgoing and the incoming digit on the strip together.
    expect(frames.some(frame => frame.moving && seen(frame).size === 2)).toBe(true);
    for (const [index, frame] of frames.entries()) {
        expect(frame.spare, 'the spare line is never drawn').toBe(' ');
        const next = frames[index + 1];
        if (!next) break;
        const after = seen(next);
        for (const [digit, there] of seen(frame)) {
            if (!after.has(digit)) expect(there, `${digit} was removed while still visible (frame ${index})`).toBeLessThanOrEqual(0.05);
        }
    }
    // At rest there is exactly one digit, fully there.
    const still = frames.filter(frame => !frame.moving);
    expect(still.length).toBeGreaterThan(0);
    for (const frame of still) {
        expect(frame.upper).toMatch(/\d/);
        expect(frame.upperThere).toBe(1);
        expect(seen(frame).size).toBe(1);
    }
});

test('switching the unit starts every digit rolling at once', async ({ page }) => {
    await page.goto(`/${timer({ active: true, startTime: Date.now(), pauseTime: 30000, duration: 36000 })}`);
    await expect(page.locator('#timer-display .reel').first()).toBeVisible();
    await page.waitForTimeout(2200);
    const moved = await page.evaluate(() => new Promise(resolve => {
        document.getElementById('mode-seconds-btn').click();
        const positions = () => [...document.querySelectorAll('#timer-display .reel')].map(reel => reel.reelPos);
        requestAnimationFrame(() => {
            const first = positions();
            requestAnimationFrame(() => requestAnimationFrame(() => {
                const later = positions();
                resolve(first.map((position, index) => position !== later[index]));
            }));
        });
    }));
    expect(moved.length).toBeGreaterThan(3);
    expect(moved.every(Boolean)).toBe(true);
    await expect(page.locator('#timer-display')).toHaveAttribute('aria-label', /초$/);
});

test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('digits change in place', async ({ page }) => {
        await page.goto(`/${timer({ active: true, startTime: Date.now(), pauseTime: 3000 })}`);
        await expect(page.locator('#timer-display .reel').first()).toBeVisible();
        const frames = await watchSeconds(page, 1500);
        for (const frame of frames) {
            expect(frame.moving).toBe(false);
            expect(seen(frame).size).toBe(1);
        }
    });
});
