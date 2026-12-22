import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// The end alarm has to ring while the tab is out of sight: that is what it is for. A hidden tab is
// given no frames, which is played here by taking requestAnimationFrame away (Playwright's own
// background tabs count as visible).
const countdown = seconds => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: true, startTime: Date.now(), pauseTime: seconds, duration: seconds, timerName: '발표' }, Date.now()
));

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        // The alarm's tones, and the unheard hum that keeps Safari from stopping a hidden tab.
        window.tones = [];
        window.humming = 0;
        const { start, stop } = OscillatorNode.prototype;
        OscillatorNode.prototype.start = function (at) {
            if (this.frequency.value < 40) window.humming += 1;
            else window.tones.push(Date.now());
            return start.call(this, at);
        };
        OscillatorNode.prototype.stop = function (at) {
            if (this.frequency.value < 40) window.humming -= 1;
            return stop.call(this, at);
        };
        window.notes = [];
        window.Notification = class {
            static permission = 'granted';
            constructor(title, { body }) { window.notes.push(`${title}: ${body}`); }
        };
    });
});

// Opens a countdown that is already running, and says when it ends. The page is loaded first, so a
// slow load does not eat into the countdown.
async function openCountdown(page, seconds) {
    await page.goto('/');
    await expect(page.locator('#create-form')).toBeVisible();
    const endAt = Date.now() + seconds * 1000;
    await page.evaluate(hash => { location.hash = hash; }, countdown(seconds));
    await expect(page.locator('.timer-clock')).toBeVisible();
    return endAt;
}

async function turnOnAlarm(page) {
    await page.locator('#timer-menu-btn').click();
    await page.locator('#alarm-btn').click();
    await expect(page.locator('#alarm-btn')).toHaveAttribute('aria-pressed', 'true');
}

const setHidden = (page, hidden) => page.evaluate(hidden => {
    window.realFrame ??= window.requestAnimationFrame;
    window.requestAnimationFrame = hidden ? () => 1 : window.realFrame;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
const humming = page => page.evaluate(() => window.humming);
const rung = page => page.evaluate(() => [window.tones.length, window.notes]);

test('the alarm rings on time in a hidden tab, and only once', async ({ page }) => {
    const endAt = await openCountdown(page, 6);
    await turnOnAlarm(page);
    expect(await humming(page)).toBe(0);
    await setHidden(page, true);
    expect(await humming(page)).toBe(1);
    await page.waitForTimeout(Math.max(0, endAt - 700 - Date.now()));
    expect(await rung(page)).toEqual([0, []]);
    await expect.poll(() => rung(page), { timeout: 4000 }).toEqual([3, ['타이머 종료: 발표']]);
    const late = await page.evaluate(() => window.tones[0]) - endAt;
    expect(late).toBeGreaterThan(-300);
    expect(late).toBeLessThan(1500);
    expect(await humming(page)).toBe(0);
    // Coming back to the tab shows the end; it does not ring for it again.
    await setHidden(page, false);
    await expect(page.locator('#timer-type-label')).toContainText('종료됨');
    await page.waitForTimeout(400);
    expect(await rung(page)).toEqual([3, ['타이머 종료: 발표']]);
});

test('a countdown paused while its tab is hidden does not ring', async ({ page }) => {
    await openCountdown(page, 5);
    await turnOnAlarm(page);
    await setHidden(page, true);
    await page.evaluate(() => document.getElementById('toggle-btn').click());
    await expect(page.locator('#timer-type-label')).toContainText('일시정지');
    expect(await humming(page)).toBe(0); // nothing left to wait for
    await page.waitForTimeout(5200);
    expect(await rung(page)).toEqual([0, []]);
});

test('a hidden tab is kept running only for an alarm that is on, and only until it is back', async ({ page }) => {
    await openCountdown(page, 60);
    await setHidden(page, true);
    expect(await humming(page)).toBe(0); // the alarm is off
    await setHidden(page, false);
    await turnOnAlarm(page);
    await setHidden(page, true);
    expect(await humming(page)).toBe(1);
    await setHidden(page, false);
    expect(await humming(page)).toBe(0);
});

test('a server timer deleted while its tab is hidden lets the tab go', async ({ page }) => {
    const backend = new ConvexHttpClient(process.env.E2E_CONVEX_URL || 'http://127.0.0.1:3210', { logger: false });
    const [roomId, key] = [randomBytes(16).toString('hex'), randomBytes(32).toString('hex')];
    await backend.mutation('timers:create', { roomId, key, name: '삭제될 타이머', mode: 'deadline', targetAt: Date.now() + 600_000 });
    await page.goto(`/#/live/${roomId}`);
    await expect(page.locator('#timer-status')).toContainText('실시간 연결됨');
    await turnOnAlarm(page);
    await setHidden(page, true);
    expect(await humming(page)).toBe(1);
    await backend.mutation('timers:remove', { roomId, key });
    await expect(page.locator('#timer-status')).toHaveText('타이머를 찾을 수 없습니다.');
    expect(await humming(page)).toBe(0);
});

test('the alarm still rings in a tab that is in sight', async ({ page }) => {
    await openCountdown(page, 5);
    await turnOnAlarm(page);
    await expect.poll(() => rung(page), { timeout: 8000 }).toEqual([3, ['타이머 종료: 발표']]);
});
