import { expect, test } from '@playwright/test';

const minutesReel = page => page.evaluate(() =>
    [...document.querySelectorAll('#countdown-minutes + .dial-reels .reel')].map(reel => reel.dataset.strip.split('\n')[1]).join(''));

test.describe('scroll hint', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('plays once per visit on the dial without changing the value, and stops once learned', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('.dial-hint--mouse')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('.dial-hint-caption')).toHaveText('휠을 굴려서 바꿀 수 있어요');
        const seen = new Set();
        for (let i = 0; i < 12; i++) {
            seen.add(await minutesReel(page));
            await page.waitForTimeout(120);
        }
        expect([...seen]).toEqual(expect.arrayContaining(['10', '11', '12']));
        await expect(page.locator('.dial-hint')).toHaveCount(0, { timeout: 4000 });
        await expect(page.locator('#countdown-minutes')).toHaveValue('10');
        expect(await minutesReel(page)).toBe('10');

        // Same visit: not again.
        await page.reload();
        await page.waitForTimeout(3200);
        await expect(page.locator('.dial-hint')).toHaveCount(0);

        // Using the wheel for real ends the hint for good.
        await page.locator('#countdown-minutes').hover();
        await page.mouse.wheel(0, -40);
        expect(JSON.parse(await page.evaluate(() => localStorage.getItem('guide.dial'))).learned).toBe(true);
        await page.evaluate(() => sessionStorage.clear());
        await page.reload();
        await page.waitForTimeout(3200);
        await expect(page.locator('.dial-hint')).toHaveCount(0);
    });

    test('shows at most three times and gives way to the user', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 3, learned: false })));
        await page.goto('/');
        await page.waitForTimeout(3200);
        await expect(page.locator('.dial-hint')).toHaveCount(0);

        await page.evaluate(() => { localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: false })); sessionStorage.clear(); });
        await page.reload();
        await page.locator('#timer-name-input').click(); // busy before the hint is due
        await page.waitForTimeout(3200);
        await expect(page.locator('.dial-hint')).toHaveCount(0);
    });
});

test.describe('touch hint', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('uses a finger on touch screens', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('.dial-hint--touch')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('.dial-hint-caption')).toHaveText('위아래로 밀어서 바꿀 수 있어요');
    });
});

test.describe('guide', () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
    });

    for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
        test(`pages through four slides and fits ${width}x${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await page.goto('/');
            await page.locator('#help-btn').click();
            const dialog = page.locator('#guide-dialog');
            await expect(dialog).toBeVisible();
            // On phones it rises as a sheet: measure once it has settled.
            await expect.poll(async () => {
                const box = await dialog.boundingBox();
                return box.x >= -1 && box.x + box.width <= width + 1 && box.y >= -1 && box.y + box.height <= height + 1;
            }).toBe(true);
            await expect(page.locator('.guide-slide.is-active h3')).toHaveText('시간 맞추기');
            await expect(page.locator('#guide-prev')).toBeDisabled();
            for (const title of ['공유와 조작 암호', '타이머 화면', '내 타이머 목록']) {
                await page.locator('#guide-next').click();
                await expect(page.locator('.guide-slide.is-active h3')).toHaveText(title);
            }
            await expect(page.locator('#guide-next')).toHaveText('시작하기');
            await page.keyboard.press('ArrowLeft');
            await expect(page.locator('.guide-slide.is-active h3')).toHaveText('타이머 화면');
            await page.keyboard.press('Escape');
            await expect(dialog).toBeHidden();
            await expect(page.locator('#help-btn')).toBeFocused();
        });
    }

    test('opens on the timer-screen slide from a timer', async ({ page }) => {
        await page.goto('/#*,Bnwo,,,CSfA,x');
        await page.locator('#help-btn').click();
        await expect(page.locator('.guide-slide.is-active h3')).toHaveText('타이머 화면');
        await page.locator('#guide-close').click();
        await expect(page.locator('#guide-dialog')).toBeHidden();
    });
});
