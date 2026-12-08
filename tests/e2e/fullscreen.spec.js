import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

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
    const size = await page.locator('.timer-clock').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    const digitsTop = clock.y + (clock.height - size * 0.72) / 2;
    // Neither glued to the digits nor up at the edge: a gap of about a third of a digit.
    const gap = digitsTop - (name.y + name.height);
    expect(gap).toBeGreaterThan(Math.max(24, size * 0.2));
    expect(gap).toBeLessThan(Math.max(40, size * 0.45));
    expect(name.y).toBeGreaterThan(menu.y + menu.height);
    const apart = name.x + name.width <= menu.x || name.y >= menu.y + menu.height;
    expect(apart).toBe(true);

    // The theme button stays (help does not), clear of the controls, and still switches the theme.
    await expect(page.locator('#help-btn')).toBeHidden();
    await expect(page.locator('#theme-toggle')).toBeVisible();
    const dark = await page.evaluate(() => document.body.classList.contains('dark-mode'));
    await page.locator('#theme-toggle').click();
    await expect.poll(() => page.evaluate(() => document.body.classList.contains('dark-mode'))).toBe(!dark);

    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(0);
});

test('on a phone, fullscreen keeps the theme button clear of the controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'no fullscreen here');
    await page.keyboard.press('f');
    await expect(page.locator('#app:fullscreen')).toHaveCount(1);
    await expect(page.locator('#theme-toggle')).toBeVisible();
    await page.waitForTimeout(600); // let the corner slide into place
    const boxes = await Promise.all(['#theme-toggle', '#toggle-btn', '#reset-btn', '.timer-clock']
        .map(selector => page.locator(selector).boundingBox()));
    const [toggle, ...others] = boxes;
    for (const other of others) {
        const apart = toggle.x + toggle.width <= other.x || other.x + other.width <= toggle.x
            || toggle.y + toggle.height <= other.y || other.y + other.height <= toggle.y;
        expect(apart, JSON.stringify({ toggle, other })).toBe(true);
    }
    await page.screenshot({ path: test.info().outputPath('phone-fullscreen.png') });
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
