import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// Tapping the digits steps through the units, and a one-off hint on the timer screen shows it.
const pausedTimer = () => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: false, pauseTime: 754, duration: 3600, timerName: '회의 발표' }, Date.now()
));
const pressed = page => page.locator('#display-modes [aria-pressed="true"]');
const hintState = page => page.evaluate(() => JSON.parse(localStorage.getItem('guide.clock')));

test('tapping the digits steps 일반 → 분 → 초 → 일반, in fullscreen too', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/${pausedTimer()}`);
    const clock = page.locator('.timer-clock');
    await expect(clock).toBeVisible();
    await expect(pressed(page)).toHaveText('일반');

    await clock.click();
    await expect(pressed(page)).toHaveText('분');
    await expect(clock).toContainText('분');
    await clock.click();
    await expect(pressed(page)).toHaveText('초');
    await expect(clock).toContainText('754초');
    await clock.click();
    await expect(pressed(page)).toHaveText('일반');
    await expect(clock).toContainText('00:12:34');

    if (!(await page.evaluate(() => document.fullscreenEnabled))) return;
    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(1);
    await expect(page.locator('#display-modes')).toBeHidden();
    await clock.click();
    await expect(clock).toContainText('분');
    // The empty part of the big fullscreen area is not the digits: nothing changes there.
    const box = await page.locator('#timer-display').boundingBox();
    await page.mouse.click(box.x + 8, box.y + 8);
    await expect(clock).toContainText('분');
});

test.describe('the hint over the digits', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('plays once a visit, shows each unit, and puts yours back', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`/${pausedTimer()}`);
        const caption = page.locator('.clock-hint-caption');
        await expect(caption).toBeVisible({ timeout: 4000 });
        await expect(caption).toHaveText(/표시 단위가 바뀌어요/);
        await expect(page.locator('.clock-hint')).toHaveCount(1);
        await expect(pressed(page)).toHaveText('분');
        await expect(pressed(page)).toHaveText('초');
        await expect(caption).toHaveCount(0, { timeout: 8000 });
        await expect(pressed(page)).toHaveText('일반');
        expect(await hintState(page)).toEqual({ shown: 1, learned: false });

        // Same visit: not again.
        await page.reload();
        await expect(page.locator('.timer-clock')).toBeVisible();
        await page.waitForTimeout(2500);
        await expect(caption).toHaveCount(0);
    });

    test('a real tap stops it at once and counts as learned', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.clock-hint-caption')).toBeVisible({ timeout: 4000 });
        await expect(pressed(page)).toHaveText('분');
        await page.locator('.timer-clock').click();
        await expect(page.locator('.clock-hint, .clock-hint-caption, .clock-hint-ring')).toHaveCount(0);
        // Back to 일반 by the interruption, then one step on by the tap itself.
        await expect(pressed(page)).toHaveText('분');
        await page.waitForTimeout(3500);
        await expect(pressed(page)).toHaveText('분');
        expect((await hintState(page)).learned).toBe(true);
    });

    test('with reduced motion it only points, and the unit stays', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.clock-hint-caption')).toBeVisible({ timeout: 4000 });
        for (let i = 0; i < 6; i++) {
            await expect(pressed(page)).toHaveText('일반');
            await page.waitForTimeout(400);
        }
    });

    test('the guide can replay it on the timer screen', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('guide.clock', JSON.stringify({ shown: 3, learned: true })));
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        await page.locator('#help-btn').click();
        const replay = page.locator('#guide-replay-clock-hint');
        await expect(replay).toBeVisible();
        await replay.click();
        await expect(page.locator('.clock-hint-caption')).toBeVisible();
    });
});
