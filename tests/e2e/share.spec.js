import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// The share button offers two things: the link, or a picture of the timer on the clipboard.
const pausedTimer = () => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: false, pauseTime: 754, duration: 3600, timerName: '회의 발표' }, Date.now()
));

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

// The picture on the clipboard: its size, and how many clearly different shades it has (a blank
// or one-colour image would have one).
const clipboardImage = page => page.evaluate(async () => {
    const item = (await navigator.clipboard.read()).find(entry => entry.types.includes('image/png'));
    if (!item) return null;
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const middle = context.getImageData(0, bitmap.height / 2, bitmap.width, 1).data;
    const shades = new Set();
    for (let index = 0; index < middle.length; index += 4) shades.add(Math.round(middle[index] / 32));
    return { width: bitmap.width, height: bitmap.height, shades: shades.size, corner: [...context.getImageData(2, 2, 1, 1).data.slice(0, 3)] };
});

test('the share button offers the link or a screenshot, and the screenshot goes to the clipboard', async ({ page }) => {
    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    await page.locator('#share-btn').click();
    await expect(page.locator('#share-menu')).toBeVisible();
    await expect(page.locator('#share-menu .menu-item')).toHaveText(['링크 복사', '스크린샷 복사']);

    await page.locator('#share-shot-btn').click();
    await expect(page.locator('#share-menu')).toBeHidden();
    await expect(page.locator('#toast-text')).toHaveText('스크린샷을 복사했습니다');
    const light = await clipboardImage(page);
    expect(light.width).toBe(1600);
    expect(light.height).toBe(900);
    expect(light.shades).toBeGreaterThan(2); // the digits are drawn across the middle
    expect(light.corner).toEqual([255, 255, 255]);
    await expect(page.locator('#timer-feedback')).toBeEmpty();

    // In the dark theme the picture is dark too.
    await page.locator('#theme-toggle').click();
    await expect(page.locator('body')).toHaveClass(/dark-mode/);
    await expect(page.locator('.theme-ink')).toHaveCount(0);
    await page.locator('#share-btn').click();
    await page.locator('#share-shot-btn').click();
    await expect.poll(async () => (await clipboardImage(page))?.corner).toEqual([0, 0, 0]);
});

test('the link choice starts the usual link sharing', async ({ page }) => {
    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    await page.locator('#share-btn').click();
    await page.locator('#share-link-btn').click();
    await expect(page.locator('#share-menu')).toBeHidden();
    // No passcode yet: sharing a link first suggests one, as it always has.
    await expect(page.locator('#share-pin-dialog')).toBeVisible();
});

test('without an image clipboard the page says so', async ({ page }) => {
    await page.addInitScript(() => { delete window.ClipboardItem; });
    await page.goto(`/${pausedTimer()}`);
    await expect(page.locator('.timer-clock')).toBeVisible();
    await page.locator('#share-btn').click();
    await page.locator('#share-shot-btn').click();
    await expect(page.locator('#timer-feedback')).toHaveText('이 브라우저에서는 이미지를 클립보드에 복사할 수 없습니다.');
});
