import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// The page reacts to where it is looked at from: the mouse on a computer, the gyroscope on a
// phone. The digits turn in perspective; nothing may spill outside the window.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
});

const pausedTimer = () => encodeSnapshot(normalizeLegacy(
    { type: 'countdown', active: false, pauseTime: 754, duration: 3600, timerName: '회의 발표' }, Date.now()
));
// The numbers are written on each element that moves; the clock's display is one of them.
const tilt = page => page.evaluate(() => ['--tilt-x', '--tilt-y'].map(name => Number(document.getElementById('timer-display').style.getPropertyValue(name) || 0)));
// How far the element is turned sideways (0 when it faces straight ahead): the matrix term that
// only a rotation about the vertical axis fills in.
const turn = (page, selector) => page.locator(selector).evaluate(element => {
    const matrix = getComputedStyle(element).transform.match(/^matrix3d\((.+)\)$/);
    return matrix ? Math.abs(Number(matrix[1].split(',')[2])) : 0;
});
const overflow = page => page.evaluate(() => {
    const root = document.documentElement;
    return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight];
});

test.describe('mouse', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('the clock turns toward the mouse and stays inside the window', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        // Facing straight ahead before anything moves, and the digits are plain: no shadows.
        expect(await page.locator('.reel').first().evaluate(reel => getComputedStyle(reel, '::after').textShadow)).toBe('none');
        expect(await turn(page, '.timer-clock')).toBe(0);
        const before = await overflow(page);

        for (const [x, y, signX, signY] of [[1270, 10, 1, -1], [10, 790, -1, 1]]) {
            await page.mouse.move(x, y, { steps: 4 });
            await expect.poll(async () => Math.abs((await tilt(page))[0])).toBeGreaterThan(0.9);
            const [tiltX, tiltY] = await tilt(page);
            expect(Math.sign(tiltX)).toBe(signX);
            expect(Math.sign(tiltY)).toBe(signY);
            expect(await turn(page, '.timer-clock')).toBeGreaterThan(0.05);
            expect(await overflow(page)).toEqual(before);
            const clock = await page.locator('.timer-clock').boundingBox();
            expect(clock.x).toBeGreaterThanOrEqual(0);
            expect(clock.x + clock.width).toBeLessThanOrEqual(1280);
        }

        // The buttons stay where they can be pressed.
        await page.locator('#toggle-btn').click();
        await expect(page.locator('#toggle-label')).toHaveText('일시정지');
    });

    test('only what moves is told of the tilt, and a clock built while tilted is turned too', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        const rim = () => page.locator('#display-modes').evaluate(pane => getComputedStyle(pane).boxShadow);
        const flat = await rim();
        await page.mouse.move(1270, 10, { steps: 4 });
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.9);
        // The light slides around the glass, the controls shift, and the digits turn...
        expect(await rim()).not.toBe(flat);
        expect(await page.locator('#controls').evaluate(element => getComputedStyle(element).translate)).toMatch(/^1[4-6]/);
        // ...while the page itself and what is inside the moving parts carry nothing: a value
        // inherited by everything would restyle everything on every frame.
        expect(await page.evaluate(() => [document.documentElement, document.body, document.querySelector('.reel')]
            .map(element => getComputedStyle(element).getPropertyValue('--tilt-x')))).toEqual(['0', '0', '0']);
        // Another unit builds the digits anew: they face the same way at once.
        const turned = await page.evaluate(() => {
            document.getElementById('mode-minutes-btn').click();
            return getComputedStyle(document.querySelector('.timer-clock')).transform;
        });
        expect(turned).toMatch(/^matrix3d/);
    });

    test('a mouse left still lets the page come back to rest, and the next move tilts it again', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        await page.mouse.move(1270, 10, { steps: 4 });
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.9);
        // Not moved again: it eases back by itself.
        await expect.poll(() => tilt(page), { timeout: 6000 }).toEqual([0, 0]);
        expect(await turn(page, '.timer-clock')).toBe(0);
        await page.mouse.move(1260, 20, { steps: 2 });
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.9);
    });

    test('a theme change leaves the page running: the tilt and the digits carry on under the ink', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        await page.locator('#toggle-btn').click(); // running: the hundredths change every frame
        await expect(page.locator('#toggle-label')).toHaveText('일시정지');
        const toggle = await page.locator('#theme-toggle').boundingBox();
        await page.mouse.move(toggle.x + toggle.width / 2, toggle.y + toggle.height / 2, { steps: 4 });
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.8);
        const hundredths = () => page.locator('.timer-ms').textContent();
        await page.mouse.down();
        await page.mouse.up();
        // The ink is a pane over the live page, not a picture of it (no view transition).
        await expect(page.locator('.theme-ink')).toHaveCount(1);
        expect(await page.evaluate(() => document.getAnimations().some(animation => animation.effect?.pseudoElement?.includes('view-transition')))).toBe(false);
        const before = await hundredths();
        // The mouse crosses the window at once: the page turns with it straight away.
        await page.mouse.move(40, 40, { steps: 2 });
        await expect.poll(async () => (await tilt(page))[0], { timeout: 600 }).toBeLessThan(-0.5);
        expect(await hundredths()).not.toBe(before);
        // Then the real theme is in place and the pane is gone.
        await expect(page.locator('body')).toHaveClass(/dark-mode/);
        await expect(page.locator('.theme-ink')).toHaveCount(0);
        await expect(page.locator('html')).not.toHaveClass(/theme-reveal|theme-swap/);
        // A second press while the ink is still spreading counts the first as made.
        await page.locator('#theme-toggle').click();
        await page.locator('#theme-toggle').click();
        await expect(page.locator('.theme-ink')).toHaveCount(1);
        await expect(page.locator('.theme-ink')).toHaveCount(0);
        await expect(page.locator('body')).toHaveClass(/dark-mode/);
    });

    test('the background is one plain colour', async ({ page }) => {
        await page.goto('/');
        const before = await page.evaluate(() => getComputedStyle(document.body, '::before').content);
        expect(before).toBe('none');
    });

    test('the create screen turns its digits too, and they still take input', async ({ page }) => {
        await page.goto('/');
        const before = await overflow(page);
        await page.mouse.move(1270, 790, { steps: 4 });
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.9);
        expect(await turn(page, '#duration-input-group .dial')).toBeGreaterThan(0.05);
        expect(await overflow(page)).toEqual(before);
        await page.locator('[data-minutes="5"]').click();
        await expect(page.locator('#countdown-minutes')).toHaveValue('15');
        await page.locator('#countdown-minutes').fill('42');
        await expect(page.locator('#countdown-minutes')).toHaveValue('42');
        // While a field is being typed in the dial holds still, so the caret sits on the digits.
        await expect(page.locator('#countdown-minutes')).toBeFocused();
        expect(await turn(page, '#duration-input-group .dial')).toBe(0);
    });

    test.describe('reduced motion', () => {
        test.use({ reducedMotion: 'reduce' });

        test('nothing turns', async ({ page }) => {
            await page.goto(`/${pausedTimer()}`);
            await expect(page.locator('.timer-clock')).toBeVisible();
            await page.mouse.move(1270, 10, { steps: 4 });
            await page.waitForTimeout(400);
            expect(await tilt(page)).toEqual([0, 0]);
            expect(await turn(page, '.timer-clock')).toBe(0);
        });
    });
});

test.describe('Apple Pencil hovering over an iPad', () => {
    test.use({ viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true });

    const pen = (page, type, x, y, buttons = 0) => page.evaluate(([type, x, y, buttons]) => {
        const target = document.elementFromPoint(x, y) ?? document.body;
        target.dispatchEvent(new PointerEvent(type, { pointerType: 'pen', clientX: x, clientY: y, buttons, bubbles: true, composed: true }));
    }, [type, x, y, buttons]);

    test('a hovering pencil tilts the page and lights controls like a mouse; touching does not', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        // A tablet: its main pointer cannot hover, so no hover looks until a pencil does.
        expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
        await expect(page.locator('html')).not.toHaveAttribute('data-hover');

        for (let step = 0; step <= 6; step += 1) await pen(page, 'pointermove', 512 + step * 80, 683 - step * 100);
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.5);
        expect((await tilt(page))[1]).toBeLessThan(-0.5);
        expect(await turn(page, '.timer-clock')).toBeGreaterThan(0.05);
        await expect(page.locator('html')).toHaveAttribute('data-hover', '');

        // Over a button the light follows the pencil, and its tooltip shows.
        const share = await page.locator('#share-btn').boundingBox();
        const [x, y] = [share.x + share.width / 2, share.y + share.height / 2];
        await page.locator('#share-btn').dispatchEvent('pointerenter', { pointerType: 'pen', buttons: 0 });
        await pen(page, 'pointermove', x, y);
        await expect(page.locator('#share-btn')).toHaveCSS('--gx', /px$/);
        await expect(page.locator('#action-tooltip')).toHaveAttribute('data-visible', 'hover');

        // Lifted away: the page faces straight ahead again and the hover looks go.
        await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'pen' })));
        await expect.poll(() => tilt(page)).toEqual([0, 0]);
        await expect(page.locator('html')).not.toHaveAttribute('data-hover');

        // The pen on the glass (writing, tapping) is a hand on the page: it does not tilt.
        for (let step = 0; step <= 6; step += 1) await pen(page, 'pointermove', 100 + step * 20, 100, 1);
        await page.waitForTimeout(300);
        expect(await tilt(page)).toEqual([0, 0]);
        await expect(page.locator('html')).not.toHaveAttribute('data-hover');

        // Hovering again, then a finger: the finger takes the hover looks away.
        await pen(page, 'pointermove', 300, 300);
        await expect(page.locator('html')).toHaveAttribute('data-hover', '');
        await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })));
        await expect(page.locator('html')).not.toHaveAttribute('data-hover');
    });
});

test.describe('gyroscope', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    const hold = (page, beta, gamma) => page.evaluate(([beta, gamma]) => {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }));
    }, [beta, gamma]);

    test('turning the phone tilts the page, from however it was being held', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        const before = await overflow(page);
        // Held at 50°: that is the resting pose, so nothing tilts yet.
        await hold(page, 50, 0);
        await page.waitForTimeout(200);
        expect(await tilt(page)).toEqual([0, 0]);

        // Right edge down and top edge toward the viewer.
        for (let step = 1; step <= 15; step += 1) await hold(page, 50 + step, step);
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.5);
        expect((await tilt(page))[1]).toBeGreaterThan(0.5);
        expect(await turn(page, '.timer-clock')).toBeGreaterThan(0.03);
        expect(await overflow(page)).toEqual(before);

        // A sensor that reports nothing changes nothing.
        await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation')));
        expect((await tilt(page))[0]).toBeGreaterThan(0.5);
    });

    test('a phone held still in its new pose comes back to rest', async ({ page }) => {
        await page.goto(`/${pausedTimer()}`);
        await expect(page.locator('.timer-clock')).toBeVisible();
        await hold(page, 50, 0);
        for (let step = 1; step <= 15; step += 1) await hold(page, 50 + step, step);
        await expect.poll(async () => (await tilt(page))[0]).toBeGreaterThan(0.5);
        // The sensor keeps reporting the same pose (with a little jitter), as a real one does.
        await page.evaluate(() => {
            let count = 0;
            const timer = setInterval(() => {
                window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 65 + Math.sin(count) * .2, gamma: 15 + Math.cos(count) * .2 }));
                if ((count += 1) > 400) clearInterval(timer);
            }, 16);
        });
        await expect.poll(async () => Math.hypot(...await tilt(page)), { timeout: 8000 }).toBeLessThan(0.05);
    });
});
