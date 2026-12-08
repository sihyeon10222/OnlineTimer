import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// Buttons are liquid glass: light gathers under the pointer or the finger and the glass swells.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
});

const pausedTimer = () => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: false, pauseTime: 754, duration: 3600, timerName: '회의 발표' }, Date.now()
));
const lightOn = button => button.evaluate(element => Number(getComputedStyle(element, '::before').opacity));
const swell = button => button.evaluate(element => {
    const matrix = getComputedStyle(element).transform.match(/^matrix\((.+)\)$/);
    return matrix ? Number(matrix[1].split(',')[0]) : 1;
});

test.describe('mouse', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('the light follows the pointer over a button, which swells and still works', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        const button = page.locator('#toggle-btn');
        await expect(button).toBeVisible();
        expect(await lightOn(button)).toBe(0);

        const box = await button.boundingBox();
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 3 });
        await expect.poll(() => lightOn(button)).toBe(1);
        await expect.poll(() => swell(button)).toBeGreaterThan(1.01);
        const left = await button.evaluate(element => parseFloat(element.style.getPropertyValue('--gx')));
        await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 3 });
        const right = await button.evaluate(element => parseFloat(element.style.getPropertyValue('--gx')));
        expect(right - left).toBeGreaterThan(box.width * 0.4);

        await page.mouse.down();
        await expect(button).toHaveAttribute('data-touch', '');
        await page.mouse.up();
        await expect(page.locator('#toggle-label')).toHaveText('일시정지');
        await expect(button).not.toHaveAttribute('data-touch');

        // A press let go outside the window is never reported: the next plain mouse move ends it.
        await button.dispatchEvent('pointerdown', { pointerType: 'mouse', buttons: 1, clientX: box.x + 10, clientY: box.y + 10, bubbles: true });
        await expect(button).toHaveAttribute('data-touch', '');
        await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', buttons: 0, bubbles: true })));
        await expect(button).not.toHaveAttribute('data-touch');

        // Away from the button the light goes out and it settles back.
        await page.mouse.move(640, 300, { steps: 3 });
        await expect.poll(() => lightOn(button)).toBe(0);
        await expect.poll(() => swell(button)).toBe(1);
    });

    test.describe('reduced motion', () => {
        test.use({ reducedMotion: 'reduce' });

        test('the light still shows, but nothing swells', async ({ page }) => {
            await page.goto(`/${pausedTimer()}`);
            const button = page.locator('#toggle-btn');
            await button.hover();
            await expect.poll(() => lightOn(button)).toBe(1);
            expect(await swell(button)).toBe(1);
        });
    });
});

test.describe('touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('a finger lights the button where it lands, and a tap still presses it', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        const button = page.locator('#toggle-btn');
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        const point = { clientX: box.x + box.width * 0.8, clientY: box.y + box.height / 2, pointerType: 'touch', bubbles: true };

        await button.dispatchEvent('pointerdown', point);
        await expect(button).toHaveAttribute('data-touch', '');
        expect(await button.evaluate(element => parseFloat(element.style.getPropertyValue('--gx')))).toBeGreaterThan(box.width * 0.6);
        await expect.poll(() => lightOn(button)).toBe(1);
        await button.dispatchEvent('pointerup', point);
        await expect(button).not.toHaveAttribute('data-touch');

        await button.tap();
        await expect(page.locator('#toggle-label')).toHaveText('일시정지');
    });
});
