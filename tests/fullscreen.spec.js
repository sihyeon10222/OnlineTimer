import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../legacy.js';

// F opens and closes fullscreen on a timer, and the timer's name stays in view there.
const pausedTimer = () => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: false, pauseTime: 754, duration: 3600, timerName: '회의 발표' }, Date.now()
));

test('F toggles fullscreen, and fullscreen keeps the name above the digits', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'no fullscreen here');

    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(1);
    await expect(page.locator('#timer-name-display')).toBeVisible();
    await expect(page.locator('#timer-name-display')).toHaveText('회의 발표');
    await expect(page.locator('.timer-meta')).toBeHidden();
    const [name, clock, menu] = await Promise.all(['#timer-name-display', '.timer-clock', '#timer-menu-btn']
        .map(selector => page.locator(selector).boundingBox()));
    // Just above the digits (which are about .72em tall in the middle of their line), not up
    // at the top edge.
    const digitsTop = clock.y + (clock.height - await page.locator('.timer-clock')
        .evaluate(element => parseFloat(getComputedStyle(element).fontSize) * 0.72)) / 2;
    expect(name.y + name.height).toBeLessThan(digitsTop);
    expect(digitsTop - (name.y + name.height)).toBeLessThan(60);
    const apart = name.x + name.width <= menu.x || name.y >= menu.y + menu.height;
    expect(apart).toBe(true);

    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(0);
});

test('F does nothing while typing or with a modifier, and nothing on the home screen', async ({ page }) => {
    await page.goto('/');
    await page.locator('#timer-name-input').fill('f');
    await expect(page.locator('#timer-name-input')).toHaveValue('f');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(0);

    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    await page.keyboard.press('Control+f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(0);
});

test('a stopwatch has reset next to start and pause, and fullscreen leaves out editing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const stopwatch = encodeSnapshot(normalizeLegacy(
        { type: 'stopwatch', active: false, pauseTime: 754, timerName: '운동' }, Date.now()
    ));
    await page.goto(`/${stopwatch}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    const controls = page.locator('#controls button:visible');
    await expect(controls).toHaveText([/재개/, /초기화/, /스톱워치 수정하기/]);
    await expect(page.locator('#reset-btn')).toBeEnabled();

    if (await page.evaluate(() => document.fullscreenEnabled)) {
        await page.keyboard.press('f');
        await expect(page.locator('#app:fullscreen')).toHaveCount(1);
        await expect(controls).toHaveText([/재개/, /초기화/]);
        await page.keyboard.press('f');
        await expect(page.locator('#app:fullscreen')).toHaveCount(0);
    }

    await page.locator('#reset-btn').click();
    await expect(page.locator('#toggle-label')).toHaveText('시작');
    await expect(page.locator('#reset-btn')).toBeDisabled();
    await page.locator('#toggle-btn').click();
    await expect(page.locator('#toggle-label')).toHaveText('일시정지');
    await expect(page.locator('#reset-btn')).toBeEnabled();
});
