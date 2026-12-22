import { expect, test } from '@playwright/test';

// The saved list on the home screen: progress for every timer, and the name that travels
// between a row and the timer's heading.
const ROOM = 'a'.repeat(32);

async function seed(page) {
    // These rooms live only in this device's storage; the test backend would answer that they are
    // gone. Leave its queries unanswered so the list counts on from what this device last saw.
    await page.route('**/api/query', route => route.abort());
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

    test('another tab changing a timer updates its row; only a changed list rebuilds the rows', async ({ page, context }) => {
        await seed(page);
        const rows = page.locator('.timer-list-item');
        await expect(rows).toHaveCount(2);
        await rows.nth(0).evaluate(row => { row.kept = true; });
        const other = await context.newPage();
        await other.route('**/api/query', route => route.abort());
        await other.goto('/');
        // The other tab saw the server timer pause with 20 minutes left.
        await other.evaluate(room => {
            const cache = JSON.parse(localStorage.getItem('liveCache'));
            Object.assign(cache[room].timer, { revision: 4, phase: 'paused', valueMs: 1_200_000, anchorAt: 0 });
            localStorage.setItem('liveCache', JSON.stringify(cache));
        }, ROOM);
        await expect(rows.nth(0).locator('.timer-list-time')).toHaveText('00:20:00 · 일시정지');
        expect(await rows.nth(0).evaluate(row => row.kept)).toBe(true);
        // A timer leaving the list takes its row with it.
        await other.evaluate(() => localStorage.setItem('timerList', '[]'));
        await expect(rows).toHaveCount(1);
    });

    test('a refresh of many server timers is kept with one write', async ({ page }) => {
        const rooms = Array.from({ length: 12 }, (_, index) => index.toString(16).padStart(32, '0'));
        const now = Date.now();
        await page.route('**/api/query', async route => {
            const { path, args: [args] } = route.request().postDataJSON();
            const value = path === 'timers:clock' ? Date.now() : args.roomIds.map(roomId => ({
                roomId, revision: 1, name: '', mode: 'duration', durationMs: 600_000, targetAt: 0,
                phase: 'paused', valueMs: 300_000, anchorAt: 0, startedAt: now, hasPin: false
            }));
            await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { status: 'success', value } });
        });
        await page.addInitScript(rooms => {
            localStorage.setItem('liveTimers', JSON.stringify(rooms.map(room => ({ id: room, name: room.slice(-2), mode: 'duration', hash: `#/live/${room}/control/${'b'.repeat(64)}` }))));
            window.cacheWrites = 0;
            const setItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key === 'liveCache') window.cacheWrites += 1;
                return setItem.call(this, key, value);
            };
        }, rooms);
        await page.goto('/');
        await expect(page.locator('.timer-list-time').getByText('00:05:00 · 일시정지')).toHaveCount(12);
        expect(await page.evaluate(() => [window.cacheWrites, Object.keys(JSON.parse(localStorage.getItem('liveCache'))).length])).toEqual([1, 12]);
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

    test('timers someone else made, opened here, have their own list under the saved ones', async ({ page }) => {
        await seed(page);
        await expect(page.locator('#viewed-section')).toBeHidden(); // nothing opened yet
        await page.evaluate(() => {
            const other = 'c'.repeat(32);
            const now = Date.now();
            localStorage.setItem('viewedTimers', JSON.stringify([
                { id: other, name: '발표 리허설', mode: 'duration', hash: `#/live/${other}` },
                // One this device controls belongs to the saved list only.
                { id: 'a'.repeat(32), name: '주간 회의', mode: 'duration', hash: `#/live/${'a'.repeat(32)}` },
                { id: 'not-a-room', name: '깨진 항목', hash: '#nowhere' }
            ]));
            const cache = JSON.parse(localStorage.getItem('liveCache'));
            cache[other] = {
                timer: {
                    roomId: other, revision: 1, name: '발표 리허설', mode: 'duration', durationMs: 600_000, targetAt: 0,
                    phase: 'paused', valueMs: 300_000, anchorAt: 0, startedAt: now - 300_000
                },
                offset: 0,
                savedAt: now
            };
            localStorage.setItem('liveCache', JSON.stringify(cache));
        });
        await page.reload();
        await expect(page.locator('#timer-list-container .timer-list-item')).toHaveCount(2);
        const viewed = page.locator('#viewed-list-container .timer-list-item');
        await expect(viewed).toHaveCount(1);
        await expect(page.locator('#viewed-title')).toHaveText('열어 본 타이머');
        await expect(viewed.locator('.timer-list-name')).toHaveText('발표 리허설');
        await expect(viewed.locator('.timer-list-type')).toHaveText('타이머 · 다른 사람이 만든 타이머');
        await expect(viewed.locator('.timer-list-time')).toHaveText('00:05:00 · 일시정지');
        // The rows are words on the page: no fill of their own.
        expect(await viewed.evaluate(row => getComputedStyle(row).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
        // Opening it shows its name at once, and it comes off the list in two presses.
        await viewed.locator('.timer-list-info').click();
        await expect(page.locator('#timer-name-display')).toHaveText('발표 리허설');
        await page.locator('#back-to-home').click();
        const remove = page.locator('#viewed-list-container .timer-list-btn');
        await remove.click();
        await remove.click();
        await expect(page.locator('#viewed-section')).toBeHidden();
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('viewedTimers')).some(item => item.name === '발표 리허설'))).toBe(false);
        await expect(page.locator('#timer-list-container .timer-list-item')).toHaveCount(2);
    });

    test('with reduced motion the screen simply changes', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await seed(page);
        await page.locator('.timer-list-info').nth(1).click();
        await expect(page.locator('#timer-name-display')).toHaveText('운동');
        expect(await page.evaluate(() => document.getAnimations().some(animation => animation.effect?.pseudoElement?.includes('view-transition')))).toBe(false);
    });
});
