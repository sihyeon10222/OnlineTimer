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

test('a short link shows its timer from the first answer, before the live connection is made', async ({ page }) => {
    const roomId = 'c'.repeat(32);
    const asked = [];
    await page.routeWebSocket(/\/sync$/, () => { /* accepted, but never answers */ });
    await page.route('**/api/query', async route => {
        const { path } = route.request().postDataJSON();
        asked.push(path);
        const value = path === 'timers:clock' ? Date.now() : path !== 'timers:card' ? null : {
            target: { role: 'view', roomId },
            timer: {
                roomId, revision: 2, name: '주간 회의', mode: 'duration', durationMs: 1_800_000, targetAt: 0,
                phase: 'paused', valueMs: 754_000, anchorAt: 0, startedAt: Date.now() - 60_000, hasPin: false
            }
        };
        // The connection is left hanging, so nothing but these two answers can show the timer.
        if (value !== null) await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { status: 'success', value } });
    });
    await page.goto('/#s/ABCDEFGHIJKLMNOPQRSTUV');
    await expect(page.locator('.timer-clock')).toHaveText('00:12:3400');
    await expect(page.locator('#timer-name-display')).toHaveText('주간 회의');
    // Both were asked at once, and the page does not claim a lost connection meanwhile.
    expect(asked.slice(0, 2).sort()).toEqual(['timers:card', 'timers:clock']);
    // The tab is named as the link's preview is; home has the site's own name again.
    await expect(page).toHaveTitle('주간 회의 · 일시정지');
    await page.locator('#back-to-home').click();
    await expect(page).toHaveTitle('Online Timer | 웹 타이머');
});

test('running hundredths change two digits in place, not the clock around them', async ({ page }) => {
    await page.goto(`/${pausedTimer()}`);
    await page.locator('#toggle-btn').click();
    await expect(page.locator('#toggle-label')).toHaveText('일시정지');
    const [kept, widths, values] = await page.evaluate(async () => {
        const clock = document.querySelector('.timer-clock');
        const digits = document.querySelector('.timer-ms > span').firstChild;
        const widths = new Set();
        const values = new Set();
        for (let frame = 0; frame < 30; frame += 1) {
            await new Promise(requestAnimationFrame);
            widths.add(clock.offsetWidth);
            values.add(document.querySelector('.timer-ms').textContent);
        }
        return [digits.isConnected, widths.size, values.size];
    });
    expect(kept).toBe(true);
    expect(widths).toBe(1);
    expect(values).toBeGreaterThan(5);
});
