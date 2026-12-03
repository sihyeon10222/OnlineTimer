import { expect, test } from '@playwright/test';

// The saved list on the home screen: progress for every timer, and the name that travels
// between a row and the timer's heading.
const ROOM = 'a'.repeat(32);

async function seed(page) {
    await page.goto('/');
    await page.evaluate(room => {
        const now = Date.now();
        localStorage.setItem('timerList', JSON.stringify([{ id: 'sw', name: '운동', type: 'stopwatch' }]));
        localStorage.setItem('timer_state_sw', JSON.stringify({ type: 'stopwatch', active: false, pauseTime: 754, timerName: '운동' }));
        localStorage.setItem('liveTimers', JSON.stringify([
            { id: room, name: '주간 회의', mode: 'duration', hash: `#/live/${room}/manage/${'b'.repeat(64)}` }
        ]));
        // What this device last saw of the server timer: 25 minutes left, running for a minute.
        localStorage.setItem('liveCache', JSON.stringify({
            [room]: {
                timer: {
                    roomId: room, revision: 3, name: '주간 회의', mode: 'duration', durationMs: 1_800_000, targetAt: 0,
                    phase: 'running', valueMs: 1_500_000, anchorAt: now - 60_000, startedAt: now - 360_000
                },
                offset: 0,
                savedAt: now
            }
        }));
    }, ROOM);
    await page.reload();
}

test.describe('saved list', () => {
    test('shows progress for server timers and for timers kept on this device', async ({ page }) => {
        await seed(page);
        const rows = page.locator('.timer-list-item');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0).locator('.timer-list-time')).toHaveText(/^00:2[34]:\d\d · 진행 중$/);
        await expect(rows.nth(1).locator('.timer-list-time')).toHaveText('00:12:34 · 일시정지');
        // It keeps counting while the list is open.
        const first = await rows.nth(0).locator('.timer-list-time').textContent();
        await expect(rows.nth(0).locator('.timer-list-time')).not.toHaveText(first, { timeout: 3000 });
    });

    test('the name travels to the heading and back, and nothing is left named', async ({ page }) => {
        await seed(page);
        // How far the name travels, in pixels: where its moving box starts, against where the
        // name stands on the new screen. Zero would mean it only faded in place.
        const travel = selector => page.evaluate(target => {
            const group = document.getAnimations().find(animation => animation.effect?.pseudoElement === '::view-transition-group(timer-name)');
            if (!group) return 0;
            const start = new DOMMatrix(group.effect.getKeyframes()[0].transform);
            const end = document.querySelector(target).getBoundingClientRect();
            return Math.hypot(start.e - end.left, start.f - end.top);
        }, selector);
        let opened = 0;
        await page.exposeFunction('routeOpened', () => { opened += 1; });
        await page.evaluate(() => new MutationObserver(() => window.routeOpened())
            .observe(document.querySelector('#timer-view'), { attributes: true, attributeFilter: ['class'] }));
        const named = () => page.evaluate(() => [...document.querySelectorAll('*')].filter(element => element.style.viewTransitionName).length);

        await page.locator('.timer-list-info').nth(1).click();
        await expect(page.locator('#timer-name-display')).toHaveText('운동');
        expect(await travel('#timer-name-display')).toBeGreaterThan(100);
        await expect.poll(named).toBe(0);
        expect(opened).toBe(1); // the click is one move, drawn once
        await expect(page.locator('html')).not.toHaveClass(/route-moving/);

        await page.locator('#back-to-home').click();
        await expect(page.locator('#create-form')).toBeVisible();
        expect(await travel('.timer-list-item:nth-child(2) .timer-list-name')).toBeGreaterThan(100);
        await expect.poll(named).toBe(0);
        await expect(page.locator('.timer-list-item')).toHaveCount(2);

        // The browser's own back button moves the name the same way (history: home, timer, home).
        await page.goBack();
        await expect(page.locator('#timer-name-display')).toBeVisible();
        expect(await travel('#timer-name-display')).toBeGreaterThan(100);
        await expect.poll(named).toBe(0);
        await page.goBack();
        await expect(page.locator('#create-form')).toBeVisible();
        expect(await travel('.timer-list-item:nth-child(2) .timer-list-name')).toBeGreaterThan(100);
    });

    test('the server timer opens under the name it had in the list', async ({ page }) => {
        await seed(page);
        await page.locator('.timer-list-info').nth(0).click();
        await expect(page.locator('#timer-name-display')).toHaveText('주간 회의');
    });

    test('with reduced motion the screen simply changes', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await seed(page);
        await page.locator('.timer-list-info').nth(1).click();
        await expect(page.locator('#timer-name-display')).toHaveText('운동');
        expect(await page.evaluate(() => document.getAnimations().some(animation => animation.effect?.pseudoElement?.includes('view-transition')))).toBe(false);
    });
});
