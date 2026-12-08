import { randomBytes } from 'node:crypto';
import { expect, test, devices } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { setTimeout as delay } from 'node:timers/promises';

const fn = name => makeFunctionReference(`timers:${name}`);
const backend = new ConvexHttpClient(process.env.E2E_CONVEX_URL || 'http://127.0.0.1:3210', { logger: false });
const id = size => randomBytes(size).toString('hex');
const liveStatus = page => page.locator('#timer-status');
const label = page => page.locator('#timer-type-label');
const display = page => page.locator('#timer-display');

// The first-visit scroll hint is covered by its own test; keep it out of these flows.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => (localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })), localStorage.setItem('guide.clock', JSON.stringify({ shown: 0, learned: true }))));
});

function viewLink(url) {
    const address = new URL(url);
    address.hash = address.hash.split('/').slice(0, 3).join('/');
    return address.href;
}

// Sharing a timer you can set a passcode for first suggests one; these tests share without.
async function skipPinSuggestion(page) {
    if (await page.locator('#share-pin-dialog').isVisible()) await page.locator('#share-without-pin').click();
}

async function copiedShortLink(page, button, original) {
    await page.bringToFront();
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.locator(button).click();
    await page.locator('#share-link-btn').click();
    await skipPinSuggestion(page);
    const read = () => page.evaluate(() => navigator.clipboard.readText());
    // Short links are paths so link previews can identify the timer.
    await expect.poll(read).toMatch(/\/s\/[A-Za-z0-9_-]{22}\?t=[0-9a-z]+$/);
    const url = await read();
    expect(url.length).toBeLessThan(original.length);
    // Each share is stamped so chat apps fetch a fresh preview for it.
    expect(new URL(url).search).toMatch(/^\?t=[0-9a-z]+$/);
    expect(new URL(url).hash).toBe('');
    return url;
}

// The long private link now lives only in this device's saved list, not in the address bar.
async function privateLink(page, baseURL) {
    const hash = await page.evaluate(() => JSON.parse(localStorage.getItem('liveTimers'))[0].hash);
    return new URL(hash, baseURL).href;
}

const SHORT_PATH = /\/s\/[A-Za-z0-9_-]{22}$/;

async function menuAction(page, name) {
    await page.locator('#timer-menu-btn').click();
    await page.getByRole('button', { name, exact: true }).click();
}

async function unlockWithPin(page, pin) {
    await page.getByRole('button', { name: '암호 입력하고 조작하기' }).click();
    await page.locator('#unlock-pin').fill(pin);
    await page.locator('#confirm-unlock-btn').click();
}

async function localDateInput(page, prefix, timestamp) {
    const date = new Date(timestamp);
    const day = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()].map(x => String(x).padStart(2, '0')).join('-');
    await page.locator(`#${prefix}-date`).fill(day);
    const period = page.locator(`#${prefix}-ampm`);
    if (await period.getAttribute('value') !== (date.getUTCHours() < 12 ? 'AM' : 'PM')) await period.click();
    await page.locator(`#${prefix}-hour`).fill(String(date.getUTCHours() % 12 || 12));
    await page.locator(`#${prefix}-minute`).fill(String(date.getUTCMinutes()));
    await page.locator(`#${prefix}-second`).fill(String(date.getUTCSeconds()));
}

test.describe('scheduled input defaults', () => {
    test.use({ timezoneId: 'Asia/Seoul' });

    test('countdown and stopwatch default to the next local hour', async ({ page, baseURL }) => {
        await page.clock.setFixedTime(new Date('2026-11-24T23:42:37+09:00'));
        await page.goto(baseURL);
        await page.locator('#mode-target').click();

        await expect(page.locator('#target-date')).toHaveValue('2026-11-25');
        await expect(page.locator('#target-ampm')).toHaveAttribute('value', 'AM');
        await expect(page.locator('#target-hour')).toHaveValue('12');
        await expect(page.locator('#target-minute')).toHaveValue('00');
        await expect(page.locator('#target-second')).toHaveValue('00');

        await page.locator('#type-stopwatch').click();
        await page.locator('#sw-mode-target').click();

        await expect(page.locator('#sw-target-date')).toHaveValue('2026-11-25');
        await expect(page.locator('#sw-target-ampm')).toHaveAttribute('value', 'AM');
        await expect(page.locator('#sw-target-hour')).toHaveValue('12');
        await expect(page.locator('#sw-target-minute')).toHaveValue('00');
        await expect(page.locator('#sw-target-second')).toHaveValue('00');
    });
});

test('two browser contexts share countdown, reconnect, reopen and keep running without the creator', async ({ browser, baseURL }) => {
    const controllerContext = await browser.newContext({ timezoneId: 'UTC', permissions: ['clipboard-read', 'clipboard-write'] });
    const viewerContext = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, timezoneId: 'Asia/Seoul' });
    try {
        const controller = await controllerContext.newPage();
        const viewer = await viewerContext.newPage();
        await viewer.clock.setFixedTime(Date.now() + 5 * 60 * 1000);
        await controller.goto(new URL('?source=verification', baseURL).href);
        await controller.locator('.preset-btn[data-minutes="1"]').click();
        await controller.locator('#timer-name-input').fill('함께 보는 타이머');
        await controller.locator('#control-pin-input').fill('2468');
        await controller.getByRole('button', { name: '타이머 생성하기' }).click();
        await expect(liveStatus(controller)).toHaveText('실시간 연결됨');
        // The address bar shows the short view link (no control key), keeping the query.
        await expect.poll(() => new URL(controller.url()).pathname).toMatch(SHORT_PATH);
        const actualAddress = new URL(controller.url());
        expect(actualAddress.searchParams.get('source')).toBe('verification');
        expect(actualAddress.hash).toBe('');
        const controlUrl = await privateLink(controller, baseURL);
        expect(controller.url()).not.toContain(new URL(controlUrl).hash.split('/').pop());
        await expect(controller.locator('#control-pin-input')).toHaveValue('');
        const viewUrl = await copiedShortLink(controller, '#share-btn', viewLink(controlUrl));
        expect(new URL(viewUrl).pathname).toBe(actualAddress.pathname);
        await viewer.goto(viewUrl);
        await expect(liveStatus(viewer)).toContainText('보기 전용');
        await expect(viewer.locator('#timer-name-display')).toHaveText('함께 보는 타이머');
        await expect(viewer.locator('#controls')).toBeHidden();
        await expect(viewer.locator('#alarm-btn')).toHaveAttribute('aria-pressed', 'false');
        expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            await viewer.evaluate(() => window.innerWidth)
        );

        await controller.getByRole('button', { name: '시작', exact: true }).click();
        await expect(label(viewer)).toContainText('진행 중');
        await expect.poll(async () => {
            const milliseconds = async page => {
                const [hours, minutes, seconds, fraction] = (await display(page).textContent()).match(/\d{2}/g).map(Number);
                return (hours * 3600 + minutes * 60 + seconds) * 1000 + fraction * 10;
            };
            return Math.abs(await milliseconds(controller) - await milliseconds(viewer));
        }).toBeLessThan(600);

        await controller.getByRole('button', { name: '일시정지' }).click();
        await expect(label(viewer)).toContainText('일시정지');
        const paused = await display(viewer).textContent();
        await viewer.reload();
        await expect(liveStatus(viewer)).toContainText('보기 전용');
        await expect(display(viewer)).toHaveText(paused);
        await controller.getByRole('button', { name: '재개' }).click();
        await expect(label(viewer)).toContainText('진행 중');

        await controllerContext.setOffline(true);
        await expect(liveStatus(controller)).toContainText('연결 끊김');
        await expect(controller.locator('#restart-btn')).toBeDisabled();
        const remoteController = await viewerContext.newPage();
        await remoteController.goto(viewUrl);
        await expect(liveStatus(remoteController)).toContainText('보기 전용');
        await unlockWithPin(remoteController, '1357');
        await expect(remoteController.locator('#unlock-feedback')).toContainText('남은 시도 4회');
        await remoteController.locator('#unlock-pin').fill('2468');
        await remoteController.locator('#confirm-unlock-btn').click();
        await expect(liveStatus(remoteController)).toHaveText('실시간 연결됨');
        await menuAction(remoteController, '초기화');
        await expect(label(viewer)).toContainText('시작 전');
        await controllerContext.setOffline(false);
        await expect(liveStatus(controller)).toHaveText('실시간 연결됨');
        await expect(label(controller)).toContainText('시작 전');
        await expect(label(viewer)).toContainText('시작 전');
        await remoteController.close();
        await menuAction(controller, '다시 시작');
        await expect(label(viewer)).toContainText('진행 중');
        const beforeClose = await display(viewer).innerText();
        await controller.close();
        await expect.poll(() => display(viewer).innerText()).not.toBe(beforeClose);
        await expect(label(viewer)).toContainText('진행 중');

        const reopened = await controllerContext.newPage();
        await reopened.goto(baseURL);
        await reopened.getByRole('link', { name: /함께 보는 타이머/ }).click();
        await expect(liveStatus(reopened)).toHaveText('실시간 연결됨');
        // On the creator's own device the view link (or a reload) restores control.
        await reopened.goto(viewUrl);
        await expect(liveStatus(reopened)).toHaveText('실시간 연결됨');
        await expect(reopened.locator('#controls')).toBeVisible();
        await reopened.reload();
        await expect(liveStatus(reopened)).toHaveText('실시간 연결됨');
        await reopened.goto(viewLink(controlUrl));
        await expect(liveStatus(reopened)).toHaveText('실시간 연결됨');
    } finally {
        await viewerContext.close();
        await controllerContext.close();
    }
});

test('the deadline passcode works on another device and viewers only receive the changed deadline', async ({ browser, baseURL }) => {
    const creatorContext = await browser.newContext({ timezoneId: 'UTC', permissions: ['clipboard-read', 'clipboard-write'] });
    const otherContext = await browser.newContext({ timezoneId: 'UTC', isMobile: true, viewport: { width: 390, height: 844 } });
    try {
        const creator = await creatorContext.newPage();
        const viewer = await otherContext.newPage();
        const manager = await otherContext.newPage();
        await creator.goto(baseURL);
        await creator.locator('#mode-target').click();
        await localDateInput(creator, 'target', Date.now() + 60000);
        await creator.locator('#control-pin-input').fill('90210');
        await creator.getByRole('button', { name: '타이머 생성하기' }).click();
        await expect(liveStatus(creator)).toHaveText('실시간 연결됨');
        await expect.poll(() => new URL(creator.url()).pathname).toMatch(SHORT_PATH);
        const manageUrl = await privateLink(creator, baseURL);
        expect(manageUrl).toContain('/manage/');
        await viewer.goto(viewLink(manageUrl));
        await expect(liveStatus(viewer)).toContainText('보기 전용');
        await expect(viewer.locator('#edit-timer-btn')).toBeHidden();
        await manager.goto(viewLink(manageUrl));
        await unlockWithPin(manager, '90210');
        await expect(liveStatus(manager)).toHaveText('실시간 연결됨');
        await expect(manager.locator('#toggle-btn')).toBeHidden();
        await expect(manager.locator('#reset-btn')).toBeHidden();
        await expect(manager.locator('#restart-btn')).toBeHidden();
        const before = await viewer.locator('#timer-info').innerText();
        await creator.getByRole('button', { name: '타이머 수정하기' }).click();
        await manager.getByRole('button', { name: '타이머 수정하기' }).click();
        await localDateInput(manager, 'new-target', Date.now() + 120000);
        await manager.getByRole('button', { name: '저장' }).click();
        await expect(viewer.locator('#timer-info')).not.toHaveText(before);
        // Read the new deadline only once the manager's own screen shows it too.
        await expect(manager.locator('#timer-info')).not.toHaveText(before);
        const updated = await manager.locator('#timer-info').innerText();
        await expect(viewer.locator('#timer-info')).toHaveText(updated);
        await localDateInput(creator, 'new-target', Date.now() + 180000);
        await creator.getByRole('button', { name: '저장' }).click();
        await expect(creator.locator('#edit-feedback')).toContainText('다른 기기의 변경');
        await expect(viewer.locator('#timer-info')).toHaveText(updated);
        await creator.getByRole('button', { name: '저장' }).click();
        await expect(viewer.locator('#timer-info')).not.toHaveText(updated);

        const wrongRole = new URL(manageUrl);
        wrongRole.hash = wrongRole.hash.replace('/manage/', '/control/');
        await manager.goto(wrongRole.href);
        await expect(liveStatus(manager)).toContainText('보기 전용');
        await expect(manager.locator('#edit-timer-btn')).toBeHidden();
    } finally {
        await otherContext.close();
        await creatorContext.close();
    }
});

test('server validates links and applies only one command per revision', async () => {
    const roomId = id(16);
    const key = id(32);
    const input = { roomId, key, mode: 'duration', name: '동시 조작', durationMs: 1000 };
    const [first, retry] = await Promise.all([
        backend.mutation(fn('create'), input, { skipQueue: true }),
        backend.mutation(fn('create'), input, { skipQueue: true })
    ]);
    expect(retry).toEqual(first);
    const published = await backend.query(fn('get'), { roomId });
    expect(published).not.toHaveProperty('accessHash');
    expect(published).not.toHaveProperty('key');
    expect(await backend.query(fn('authorize'), { roomId, key: id(32) })).toBeNull();
    await expect(backend.mutation(fn('apply'), {
        roomId, key: id(32), expectedRevision: 0, command: { type: 'start' }
    })).rejects.toThrow('forbidden');

    const [viewCode, duplicateView, controlCode] = await Promise.all([
        backend.mutation(fn('share'), { destination: { roomId } }, { skipQueue: true }),
        backend.mutation(fn('share'), { destination: { roomId } }, { skipQueue: true }),
        backend.mutation(fn('share'), { destination: { roomId, key } }, { skipQueue: true })
    ]);
    expect(viewCode).toBe(duplicateView);
    expect(viewCode).not.toBe(controlCode);
    expect(await backend.query(fn('resolveShare'), { code: controlCode })).toEqual({ roomId, role: 'control' });
    expect(await backend.query(fn('authorize'), { roomId, key: controlCode })).toBe('control');
    expect(await backend.query(fn('authorize'), { roomId, key: viewCode })).toBeNull();
    await expect(backend.mutation(fn('share'), { destination: { roomId, key: viewCode } })).rejects.toThrow('forbidden');

    const commands = [{ type: 'start' }, { type: 'restart' }];
    const results = await Promise.all(commands.map(command =>
        backend.mutation(fn('apply'), { roomId, key, expectedRevision: 0, command }, { skipQueue: true })));
    expect(results.filter(result => result.applied)).toHaveLength(1);
    expect(results.find(result => !result.applied).reason).toBe('conflict');
    const timer = await backend.query(fn('get'), { roomId });
    expect(timer.revision).toBe(1);
    await delay(1050);
    const afterDeadline = await backend.mutation(fn('apply'), { roomId, key, expectedRevision: 1, command: { type: 'pause' } });
    expect(afterDeadline.reason).toBe('invalidAction');
    expect(afterDeadline.timer.revision).toBe(1);
});

test('passcodes unlock control, lock after five misses and are revoked when changed', async () => {
    const roomId = id(16);
    const key = id(32);
    await expect(backend.mutation(fn('create'), { roomId, key, mode: 'duration', name: '암호', durationMs: 60000, pin: '123' }))
        .rejects.toThrow('invalidPin');
    await backend.mutation(fn('create'), { roomId, key, mode: 'duration', name: '암호', durationMs: 60000, pin: '4321' });
    const published = await backend.query(fn('get'), { roomId });
    expect(published.hasPin).toBe(true);
    expect(published).not.toHaveProperty('pinHash');

    expect(await backend.mutation(fn('unlock'), { roomId, pin: '0000' })).toEqual({ ok: false, reason: 'wrong', remaining: 4 });
    const granted = await backend.mutation(fn('unlock'), { roomId, pin: '4321' });
    expect(granted).toMatchObject({ ok: true, role: 'control' });
    expect(await backend.query(fn('authorize'), { roomId, key: granted.code })).toBe('control');
    // Passcode holders cannot change the passcode; only the creator's key can.
    await expect(backend.mutation(fn('setPin'), { roomId, key: granted.code, pin: '9999' })).rejects.toThrow('forbidden');

    await backend.mutation(fn('setPin'), { roomId, key, pin: '87654321' });
    expect(await backend.query(fn('authorize'), { roomId, key: granted.code })).toBeNull();
    expect((await backend.mutation(fn('unlock'), { roomId, pin: '4321' })).reason).toBe('wrong');
    const regranted = await backend.mutation(fn('unlock'), { roomId, pin: '87654321' });
    expect(regranted.ok).toBe(true);
    expect(regranted.code).not.toBe(granted.code);

    for (let attempt = 1; attempt <= 4; attempt += 1) {
        expect((await backend.mutation(fn('unlock'), { roomId, pin: '1111' })).remaining).toBe(5 - attempt);
    }
    expect((await backend.mutation(fn('unlock'), { roomId, pin: '1111' })).reason).toBe('locked');
    const locked = await backend.mutation(fn('unlock'), { roomId, pin: '87654321' });
    expect(locked.reason).toBe('locked');
    expect(locked.retryAt).toBeGreaterThan(Date.now());

    await backend.mutation(fn('setPin'), { roomId, key, pin: null });
    expect((await backend.query(fn('get'), { roomId })).hasPin).toBe(false);
    expect(await backend.query(fn('authorize'), { roomId, key: regranted.code })).toBeNull();
    expect((await backend.mutation(fn('unlock'), { roomId, pin: '87654321' })).reason).toBe('noPin');
});

test('sharing a timer kept on this device moves it to the server first', async ({ page, baseURL }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
        localStorage.setItem('timerList', JSON.stringify([{ id: 'old123', name: '<회,의>', type: 'countdown' }]));
        localStorage.setItem('timer_state_old123', JSON.stringify({
            type: 'countdown', countdownMode: 'duration', active: false, pauseTime: 17,
            duration: 60, timerName: '<회,의>'
        }));
    });
    await page.goto(baseURL);
    await page.getByRole('link', { name: /<회,의>/ }).click();
    await expect(label(page)).toContainText('일시정지');
    await expect(display(page)).toHaveText('00:00:1700');
    await expect(page.locator('#timer-menu-btn')).toBeVisible();
    await page.locator('#timer-menu-btn').click();
    await expect(page.getByRole('button', { name: '실시간 링크 만들기' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.locator('#share-btn').click();
    await page.locator('#share-link-btn').click();
    await skipPinSuggestion(page);
    await expect(liveStatus(page)).toHaveText('실시간 연결됨');
    await expect(label(page)).toContainText('일시정지');
    await expect(display(page)).toHaveText('00:00:1700');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/s\/[A-Za-z0-9_-]{22}\?t=[0-9a-z]+$/);

    const snapshot = new URL('#*,O0,,,,%ED%83%80%EC%9D%B4%EB%A8%B8', baseURL).href;
    await page.goto(snapshot);
    await expect(liveStatus(page)).toContainText('이 기기에서만');
    // Under one second cannot live on the server, so it is shared as a snapshot instead.
    const shared = await copiedShortLink(page, '#share-btn', snapshot);
    await page.goto(shared);
    await expect(liveStatus(page)).toContainText('이 기기에서만');
    await expect(page.locator('#timer-name-display')).toHaveText('타이머');
});

test('deleting a timer you created removes it from the server for everyone', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const other = await browser.newContext();
    try {
        const creator = await context.newPage();
        await creator.goto(baseURL);
        await creator.locator('#timer-name-input').fill('지울 타이머');
        await creator.getByRole('button', { name: '타이머 생성하기' }).click();
        await expect(liveStatus(creator)).toHaveText('실시간 연결됨');
        const viewUrl = await copiedShortLink(creator, '#share-btn', viewLink(await privateLink(creator, baseURL)));
        const viewer = await other.newPage();
        await viewer.goto(viewUrl);
        await expect(liveStatus(viewer)).toContainText('보기 전용');

        await creator.locator('#back-to-home').click();
        const row = creator.locator('.timer-list-item', { hasText: '지울 타이머' });
        await expect(row).toContainText('내가 만든 타이머');
        await row.locator('.timer-list-btn').click();
        await row.locator('.timer-list-btn').click();
        await expect(creator.locator('.timer-list-item', { hasText: '지울 타이머' })).toHaveCount(0);
        await expect(liveStatus(viewer)).toContainText('찾을 수 없습니다');
    } finally {
        await other.close();
        await context.close();
    }
});

test('a scheduled stopwatch and an expired countdown are correct without an open creator page', async ({ page, baseURL }) => {
    const scheduledId = id(16);
    const scheduledKey = id(32);
    const targetAt = Date.now() + 3000;
    await backend.mutation(fn('create'), {
        roomId: scheduledId, key: scheduledKey, mode: 'scheduled', name: '예약', targetAt
    });
    await page.goto(new URL(`#/live/${scheduledId}`, baseURL).href);
    await expect(liveStatus(page)).toContainText('보기 전용');
    await expect(label(page)).toContainText('진행 중', { timeout: 8000 });
    await expect(display(page)).not.toHaveText('00:00:0000');

    const countdownId = id(16);
    const countdownKey = id(32);
    await backend.mutation(fn('create'), {
        roomId: countdownId, key: countdownKey, mode: 'duration', name: '짧은 타이머', durationMs: 1000
    });
    await backend.mutation(fn('apply'), {
        roomId: countdownId, key: countdownKey, command: { type: 'start' }, expectedRevision: 0
    });
    await delay(1050);
    await page.goto(new URL(`#/live/${countdownId}`, baseURL).href);
    await expect(label(page)).toContainText('종료됨');
    await expect(display(page)).toHaveText('00:00:0000');
    expect((await backend.query(fn('get'), { roomId: countdownId })).revision).toBe(1);
});

test('sharing suggests a passcode once, and editing renames the timer everywhere', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const other = await browser.newContext();
    try {
        const creator = await context.newPage();
        await creator.goto(baseURL);
        await creator.locator('#timer-name-input').fill('이름 전');
        await creator.getByRole('button', { name: '타이머 생성하기' }).click();
        await expect(liveStatus(creator)).toHaveText('실시간 연결됨');

        // No passcode: sharing asks first; setting one goes straight on to the link.
        await creator.evaluate(() => navigator.clipboard.writeText(''));
        await creator.locator('#share-btn').click();
        await creator.locator('#share-link-btn').click();
        await expect(creator.locator('#share-pin-dialog')).toBeVisible();
        await creator.locator('#share-set-pin').click();
        await expect(creator.locator('#pin-dialog')).toBeVisible();
        await creator.locator('#new-pin').fill('2468');
        await creator.locator('#save-pin-btn').click();
        await expect.poll(() => creator.evaluate(() => navigator.clipboard.readText())).toMatch(/\/s\/[A-Za-z0-9_-]{22}\?t=[0-9a-z]+$/);
        const viewUrl = await creator.evaluate(() => navigator.clipboard.readText());
        // With a passcode set there is nothing to suggest.
        await creator.evaluate(() => navigator.clipboard.writeText(''));
        await creator.locator('#share-btn').click();
        await creator.locator('#share-link-btn').click();
        await expect(creator.locator('#share-pin-dialog')).toBeHidden();
        const sameTimer = text => text.replace(/\?t=[0-9a-z]+$/, '');
        await expect.poll(async () => sameTimer(await creator.evaluate(() => navigator.clipboard.readText()))).toBe(sameTimer(viewUrl));

        const viewer = await other.newPage();
        await viewer.goto(viewUrl);
        await expect(viewer.locator('#timer-name-display')).toHaveText('이름 전');
        await expect(viewer.locator('#edit-timer-btn')).toBeHidden();

        await creator.getByRole('button', { name: '타이머 수정하기' }).click();
        await expect(creator.locator('#edit-target-fields')).toBeHidden();
        await creator.locator('#edit-name').fill('이름 후');
        await creator.getByRole('button', { name: '저장' }).click();
        await expect(creator.locator('#edit-dialog')).toBeHidden();
        await expect(viewer.locator('#timer-name-display')).toHaveText('이름 후');

        // The end time shows the year too.
        await creator.locator('#toggle-btn').click();
        await expect(viewer.locator('#timer-info')).toContainText(String(new Date().getFullYear()));

        await creator.locator('#back-to-home').click();
        await expect(creator.locator('.timer-list-item', { hasText: '이름 후' })).toHaveCount(1);
    } finally {
        await other.close();
        await context.close();
    }
});

test('without the server the timer keeps showing from its last known state', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const viewerContext = await browser.newContext();
    try {
        const creator = await context.newPage();
        await creator.goto(baseURL);
        await creator.locator('#timer-name-input').fill('오프라인');
        await creator.getByRole('button', { name: '타이머 생성하기' }).click();
        await expect(liveStatus(creator)).toHaveText('실시간 연결됨');
        await creator.locator('#toggle-btn').click();
        await expect(label(creator)).toContainText('진행 중');
        const viewUrl = await copiedShortLink(creator, '#share-btn', viewLink(await privateLink(creator, baseURL)));

        const viewer = await viewerContext.newPage();
        await viewer.addInitScript(() => (localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })), localStorage.setItem('guide.clock', JSON.stringify({ shown: 0, learned: true }))));
        await viewer.goto(viewUrl);
        await expect(label(viewer)).toContainText('진행 중');

        // The connection drops while watching: the clock goes on.
        await viewerContext.setOffline(true);
        await expect(liveStatus(viewer)).toContainText('서버 연결 끊김', { timeout: 15000 });
        const before = await display(viewer).innerText();
        await expect.poll(() => display(viewer).innerText()).not.toBe(before);
        await viewerContext.setOffline(false);
        await expect(liveStatus(viewer)).toHaveText(/실시간 연결됨/, { timeout: 15000 });

        const server = /127\.0\.0\.1:3210|localhost:3210/;
        await viewer.routeWebSocket(server, ws => ws.close());
        await viewer.route(server, route => route.abort());
        // Reload with the server unreachable: the short link and the clock come from the last visit.
        await viewer.reload();
        await expect(viewer.locator('#timer-name-display')).toHaveText('오프라인');
        await expect(liveStatus(viewer)).toContainText('마지막 상태', { timeout: 15000 });
        const first = await display(viewer).innerText();
        await expect.poll(() => display(viewer).innerText()).not.toBe(first);
        await expect(viewer.locator('#toggle-btn')).toBeHidden();
    } finally {
        await viewerContext.close();
        await context.close();
    }
});
