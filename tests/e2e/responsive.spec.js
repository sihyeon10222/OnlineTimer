import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { encodeSnapshot, normalizeLegacy } from '../../shared/legacy.js';

// The first-visit scroll hint is covered by its own test; keep it out of these flows.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
});

const viewports = [
    [320, 568], [375, 667], [390, 844], [430, 932],
    [768, 1024], [820, 1180], [1024, 768],
    [1280, 800], [1440, 900], [1920, 1080]
];
const sampleWidths = [320, 390, 820, 1440];
const longName = 'W'.repeat(70);

async function capture(page, name) {
    const directory = process.env.E2E_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true, animations: 'disabled' });
}

async function expectLayout(page, state, scope = 'body') {
    // Measure once entry animations have landed: look a few frames on.
    await page.waitForFunction(() => new Promise(resolve => {
        let frames = 4;
        requestAnimationFrame(function next() {
            if ((frames -= 1) > 0) return requestAnimationFrame(next);
            resolve(document.getAnimations().every(animation => animation.playState !== 'running'
                || animation.effect?.getComputedTiming().iterations === Infinity));
        });
    }));
    const problems = await page.locator(scope).evaluate(root => {
        const viewport = document.documentElement;
        const issues = [];
        const tolerance = 2;
        if (viewport.scrollWidth > viewport.clientWidth + tolerance) {
            issues.push(`document width ${viewport.scrollWidth} exceeds ${viewport.clientWidth}`);
        }

        const controls = 'button, a[href], input, select';
        const text = 'h1, h2, h3, #timer-display, #timer-display span, #timer-name-display, .timer-list-name, .timer-list-time';
        const elements = [...root.querySelectorAll(`${controls}, ${text}`)].filter(element => element.checkVisibility({ visibilityProperty: true })
            && getComputedStyle(element).clipPath !== 'inset(50%)');
        const name = element => element.id || element.getAttribute('aria-label') || element.className || element.tagName;
        const interactive = [];
        for (const element of elements) {
            const rect = element.getBoundingClientRect();
            if (rect.left < -tolerance || rect.right > viewport.clientWidth + tolerance) {
                issues.push(`${name(element)} extends beyond the viewport`);
            }
            if (element.clientWidth && element.scrollWidth > element.clientWidth + tolerance && !element.matches('input, select')) {
                issues.push(`${name(element)} clips horizontally (${element.scrollWidth} > ${element.clientWidth})`);
            }
            // Layout size: a pressed button shrinks a little (:active scale), its touch area does not.
            const [width, height] = [element.offsetWidth, element.offsetHeight];
            if (element.matches('button, input[type="date"], select') && (width < 43.5 || height < 43.5)) {
                issues.push(`${name(element)} has a ${width}x${height}px touch area`);
            }
            if (element.matches(controls)) interactive.push({ element, rect });
        }
        for (const [index, first] of interactive.entries()) {
            for (const second of interactive.slice(index + 1)) {
                if (first.element.contains(second.element) || second.element.contains(first.element)) continue;
                // The help + theme pair is fixed in the corner: on a page that scrolls, content passes
                // under it (and its end has room to clear it). A page that fits must not put anything there.
                const corner = document.querySelector('#corner-actions');
                const scrolls = viewport.scrollHeight > viewport.clientHeight + tolerance;
                if (scrolls && (corner.contains(first.element) || corner.contains(second.element))) continue;
                const overlapX = Math.min(first.rect.right, second.rect.right) - Math.max(first.rect.left, second.rect.left);
                const overlapY = Math.min(first.rect.bottom, second.rect.bottom) - Math.max(first.rect.top, second.rect.top);
                if (overlapX > tolerance && overlapY > tolerance) {
                    issues.push(`${name(first.element)} overlaps ${name(second.element)}`);
                }
            }
        }
        return issues;
    });
    expect(problems, state).toEqual([]);
}

async function loadSavedTimers(page) {
    await page.evaluate(name => {
        const timers = [
            { id: 'long', name, type: 'stopwatch' },
            { id: 'deadline', name: '프로젝트 마감', type: 'countdown' }
        ];
        localStorage.setItem('timerList', JSON.stringify(timers));
        localStorage.setItem('timer_state_long', JSON.stringify({
            type: 'stopwatch', active: false, pauseTime: 8_640_000_000_000, timerName: name
        }));
        localStorage.setItem('timer_state_deadline', JSON.stringify({
            type: 'countdown', countdownMode: 'target', active: false, pauseTime: 0,
            targetAt: Date.now() + 10 * 86400_000, timerName: timers[1].name
        }));
    }, longName);
    await page.reload();
}

async function expectDialogFits(page, selector) {
    const dialog = page.locator(selector);
    await expect(dialog).toBeVisible();
    await expectLayout(page, selector, selector);
    const { left, right, top, bottom, viewportWidth, viewportHeight } = await dialog.evaluate(element => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return { left, right, top, bottom, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    expect(left).toBeGreaterThanOrEqual(-1);
    expect(top).toBeGreaterThanOrEqual(-1);
    expect(right).toBeLessThanOrEqual(viewportWidth + 1);
    expect(bottom).toBeLessThanOrEqual(viewportHeight + 1);
}

async function activateWithKeyboard(page, selector) {
    const button = page.locator(selector);
    await expect(button).toBeVisible();
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
}

async function openMenu(page) {
    const menu = page.locator('#timer-menu');
    if (!(await menu.evaluate(element => element.matches(':popover-open')))) {
        await page.locator('#timer-menu-btn').click();
    }
    await expect(menu).toBeVisible();
}

async function expectDialog(page, selector, closeDialog, trigger) {
    await expectDialogFits(page, selector);
    await expect(page.locator(`${selector} :focus`)).toBeVisible();
    await closeDialog();
    await expect(page.locator(selector)).toBeHidden();
    await expect(page.locator(trigger)).toBeFocused();
}

for (const [width, height] of viewports) {
    test.describe(`${width}x${height}`, () => {
        test.use({ viewport: { width, height }, isMobile: width <= 1024, hasTouch: width <= 1024, reducedMotion: 'reduce' });

        test('creation, history, timer modes and dialogs fit the viewport', async ({ page }) => {
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.addInitScript(() => {
                Object.defineProperty(navigator, 'clipboard', { value: undefined });
            });
            await page.goto('/');
            await page.evaluate(() => document.fonts.ready);
            await expect(page.locator('#create-form')).toBeVisible();
            await expectLayout(page, 'initial create form');
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('새 타이머 만들기');
            const form = await page.locator('#create-form').boundingBox();
            const list = await page.locator('#timer-list-section').boundingBox();
            // 68rem and wider: the list stands to the right of the form; narrower: below it.
            if (width >= 68 * 16) {
                expect(list.x).toBeGreaterThanOrEqual(form.x + form.width);
                expect(Math.abs(list.y - form.y)).toBeLessThan(2);
            } else {
                expect(list.y).toBeGreaterThan(form.y + form.height);
            }
            if (sampleWidths.includes(width)) await capture(page, `${width}-create`);

            await page.locator('#mode-target').click();
            await expect(page.locator('#target-date')).toBeVisible();
            await expectLayout(page, 'deadline form');
            await page.locator('#type-stopwatch').click();
            await expectLayout(page, 'stopwatch form');
            await page.locator('#sw-mode-target').click();
            await expect(page.locator('#sw-target-date')).toBeVisible();
            await expectLayout(page, 'scheduled stopwatch form');
            if (sampleWidths.includes(width)) await capture(page, `${width}-scheduled`);

            await loadSavedTimers(page);
            const longTimer = page.getByRole('link', { name: new RegExp(longName) });
            await expect(longTimer).toBeVisible();
            await expectLayout(page, 'saved timers');
            if (sampleWidths.includes(width)) await capture(page, `${width}-history`);
            await longTimer.click();
            await expect(page.locator('#timer-name-display')).toHaveText(longName);
            // The unit switch sits under the name, outside the menu.
            for (const mode of ['normal', 'minutes', 'seconds']) {
                await page.locator(`#mode-${mode}-btn`).click();
                await expect(page.locator(`#mode-${mode}-btn`)).toHaveAttribute('aria-pressed', 'true');
                await expectLayout(page, `long stopwatch in ${mode} mode`);
            }
            if (sampleWidths.includes(width)) await capture(page, `${width}-long-timer`);

            await page.keyboard.press('Escape');
            await activateWithKeyboard(page, '#share-btn');
            // Two choices: the link, or a picture of the timer.
            await expect(page.locator('#share-menu')).toBeVisible();
            await expectLayout(page, 'share choices', '#share-menu');
            await activateWithKeyboard(page, '#share-link-btn');
            // No passcode yet: sharing first suggests one.
            await expect(page.locator('#share-pin-dialog')).toBeVisible();
            await expectDialogFits(page, '#share-pin-dialog');
            await page.locator('#share-without-pin').click();
            await expect(page.locator('#copy-value')).toHaveValue(/#\*|\/s\//);
            if (sampleWidths.includes(width)) await capture(page, `${width}-copy-dialog`);
            await expect(page.locator('#timer-menu')).toBeHidden();
            await expectDialog(page, '#copy-dialog', () => page.keyboard.press('Escape'), '#share-btn');

            await page.locator('#back-to-home').click();
            await expect(page.locator('#create-title')).toBeFocused();
            await page.getByRole('link', { name: /프로젝트 마감/ }).click();
            await page.locator('#mode-normal-btn').click();
            await expectLayout(page, 'deadline timer');
            if (sampleWidths.includes(width)) await capture(page, `${width}-deadline-timer`);
            await activateWithKeyboard(page, '#edit-timer-btn');
            if (sampleWidths.includes(width)) await capture(page, `${width}-deadline-dialog`);
            await expectDialog(page, '#edit-dialog', () => page.locator('#cancel-edit-btn').click(), '#edit-timer-btn');
            expect(errors).toEqual([]);
        });
    });
}

test('rotating and resizing keep the open dialog and its controls reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await loadSavedTimers(page);
    await page.getByRole('link', { name: /프로젝트 마감/ }).click();
    await activateWithKeyboard(page, '#edit-timer-btn');
    for (const [width, height] of [[844, 390], [568, 320], [820, 1180], [1180, 820], [1440, 900], [320, 568]]) {
        await page.setViewportSize({ width, height });
        expect(await page.evaluate(() => matchMedia('(orientation: portrait)').matches)).toBe(height >= width);
        await expectDialogFits(page, '#edit-dialog');
        const apply = page.locator('#confirm-edit-btn');
        await apply.scrollIntoViewIfNeeded();
        await expect(apply).toBeInViewport();
    }
    await expectDialog(page, '#edit-dialog', () => page.keyboard.press('Escape'), '#edit-timer-btn');
    await expectLayout(page, 'timer after resizing');
});

test('with room to spare, nothing below the options moves when another kind is picked', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // positions only: no entrance, no tilt
    await page.addInitScript(() => localStorage.setItem('guide.dial', JSON.stringify({ shown: 0, learned: true })));
    await page.goto('/');
    const places = () => page.evaluate(() => ['.timer-type-selector', '.name-field', '#create-btn', '#timer-list-section']
        .map(selector => { const box = document.querySelector(selector).getBoundingClientRect(); return [Math.round(box.left), Math.round(box.top)]; }));
    const before = await places();
    for (const button of ['#mode-target', '#type-stopwatch', '#sw-mode-target', '#sw-mode-immediate', '#type-countdown', '#mode-duration']) {
        await page.locator(button).click();
        expect(await places(), button).toEqual(before);
    }
    // Only the chosen options can be reached.
    await expect(page.locator('#countdown-minutes')).toBeVisible();
    await expect(page.locator('#target-date')).toBeHidden();
    await expect(page.locator('#sw-target-date')).toBeHidden();
    // A message appears under the button instead of pushing it down.
    await page.locator('#countdown-minutes').fill('0');
    await page.locator('#create-btn').click();
    await expect(page.locator('#create-status')).not.toBeEmpty();
    expect(await places()).toEqual(before);
});

// A short window keeps only the chosen options, and the area changes height as before.
test('motion follows form changes, list updates, dialogs and keyboard interaction', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 680 });
    await page.goto('/');
    await loadSavedTimers(page);

    await page.locator('#mode-target').click();
    const ampm = page.locator('#target-ampm');
    const period = await ampm.getAttribute('value');
    await ampm.click();
    await expect(ampm).toHaveAttribute('value', period === 'PM' ? 'AM' : 'PM');
    await ampm.click();
    await expect(ampm).toHaveAttribute('value', period);
    await page.locator('#mode-duration').click();
    await expect(page.locator('#create-options')).not.toHaveAttribute('data-resizing');
    const options = page.locator('#create-options');
    const selector = page.locator('.timer-type-selector');
    const selection = () => selector.evaluate(element => getComputedStyle(element, '::before').transform);
    const initialSelection = await selection();
    const expansion = await options.evaluate(element => {
        document.querySelector('#type-stopwatch').click();
        const resize = element.getAnimations().find(animation => animation.effect.getKeyframes().some(frame => frame.height));
        return resize?.effect.getTiming().duration;
    });
    expect(expansion).toBe(220);
    await expect.poll(selection).not.toBe(initialSelection);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(options).not.toHaveAttribute('data-resizing');
    await page.locator('#sw-mode-target').click();
    await expect(page.locator('#sw-target-date')).toBeVisible();
    await expect(options).not.toHaveAttribute('data-resizing');
    await expectLayout(page, 'scheduled form after expansion and resize');

    const toggle = page.locator('#saved-toggle');
    const panel = page.locator('#saved-panel');
    const expandedHeight = (await panel.boundingBox()).height;
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('link', { name: /프로젝트 마감/ })).toHaveCount(0);
    await expect.poll(async () => (await panel.boundingBox())?.height || 0).toBe(0);
    await toggle.press('Enter');
    await expect.poll(async () => (await panel.boundingBox()).height).toBeCloseTo(expandedHeight);

    const rowChanges = await panel.evaluate(element => {
        const timers = JSON.parse(localStorage.getItem('timerList'));
        localStorage.setItem('timerList', JSON.stringify([{ id: 'new', name: '새 항목', type: 'stopwatch' }, ...timers.reverse()]));
        window.dispatchEvent(new StorageEvent('storage', { key: 'timerList' }));
        return [...element.querySelectorAll('li')].map(row => row.getAnimations().flatMap(animation => animation.effect.getKeyframes()));
    });
    expect(rowChanges[0][0].opacity).toBe('0');
    expect(rowChanges[1][0].transform).toMatch(/translateY/);
    await expect(page.getByRole('link', { name: /새 항목/ })).toBeVisible();
    const exit = await page.locator('[data-key="local:new"] button').evaluate(button => {
        button.click();
        button.click();
        return document.querySelector('.timer-list-item[aria-hidden]')?.getAnimations()[0]?.effect.getTiming().duration;
    });
    expect(exit).toBe(180);
    await expect(page.locator('.timer-list-item[aria-hidden]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /새 항목/ })).toHaveCount(0);

    await page.getByRole('link', { name: /프로젝트 마감/ }).click();
    await expect(page.locator('#timer-name-display')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#timer-menu-btn')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#share-btn')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#back-to-home')).toBeFocused();
    const tooltip = page.locator('#action-tooltip');
    await expect(tooltip).toHaveAttribute('data-visible', 'focus');
    await expect(tooltip).toHaveText('홈');
    await page.keyboard.press('Escape');
    await expect(tooltip).not.toHaveAttribute('data-visible');

    await activateWithKeyboard(page, '#edit-timer-btn');
    const dialog = page.locator('#edit-dialog');
    await expect(dialog).toHaveCSS('opacity', '1');
    await expectDialogFits(page, '#edit-dialog');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#edit-timer-btn')).toBeFocused();

    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await expect(page.locator('body')).toHaveClass('dark-mode');
    await capture(page, '390-dark-timer');
    await page.locator('#back-to-home').click();
    await page.locator('#type-countdown').click();
    await expect(options).not.toHaveAttribute('data-resizing');
    await expect(page.locator('#landing-view')).toHaveCSS('animation-name', 'none');
    expect(await selection()).toBe(initialSelection);
    await expectLayout(page, 'dark home with reduced motion');
    await capture(page, '390-dark-home');
});

test('a shared timer uses a skeleton until its clock is ready', async ({ page }) => {
    const timer = normalizeLegacy({ type: 'stopwatch', active: false, pauseTime: 90, timerName: '공유 스톱워치' }, Date.now());
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/query', async route => {
        await gate;
        await route.fulfill({
            headers: { 'access-control-allow-origin': '*' },
            json: { status: 'success', value: { target: { role: 'snapshot', snapshot: encodeSnapshot(timer).slice(2) }, timer: null } }
        });
    });
    try {
        await page.goto('/#s/ABCDEFGHIJKLMNOPQRSTUV');
        const display = page.locator('#timer-display');
        await expect(display).toHaveClass(/loading/);
        await expect(display).toHaveAttribute('aria-busy', 'true');
        await expect(display).toHaveAccessibleName('시간 불러오는 중');
        expect(await display.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('clock-skeleton');
        release();
        await expect(page.locator('#timer-name-display')).toHaveText('공유 스톱워치');
        await expect(display).not.toHaveAttribute('aria-busy');
        await expect(display.locator('.timer-clock')).toHaveText('00:01:3000');
    } finally {
        release();
    }
});

test.describe('saved timers on touch', () => {
    test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

    test('the second tap confirms removal and restores focus to the list', async ({ page }) => {
        await page.goto('/');
        await loadSavedTimers(page);
        const rows = page.locator('#timer-list-container').getByRole('listitem');
        await expect(rows).toHaveCount(2);
        await rows.first().getByRole('button', { name: '목록에서 삭제' }).tap();
        const confirmation = page.getByRole('button', { name: '삭제 확인' });
        await expect(confirmation).toBeVisible();
        await expectLayout(page, 'saved timer removal confirmation');
        await confirmation.tap();
        await expect(rows).toHaveCount(1);
        await expect(page.getByRole('link', { name: /프로젝트 마감/ })).toBeFocused();
    });
});

test('the clock fits wide glyphs and scaled layouts in both timer views', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 620 });
    await page.goto('/');
    await loadSavedTimers(page);
    await expect(page.getByText('100,000,000일 00:00:00 · 일시정지')).toBeVisible();
    await page.getByRole('link', { name: new RegExp(longName) }).click();
    await page.addStyleTag({ content: '.timer-clock { font-family: monospace; letter-spacing: .16em; }' });

    const groupedValues = {
        normal: ['[data-days]', '100,000,000'],
        minutes: ['[data-minutes]', '144,000,000,000'],
        seconds: ['[data-time]', '8,640,000,000,000']
    };
    const clockOverflow = () => page.locator('#timer-display').evaluate(display => {
        const bounds = display.getBoundingClientRect();
        const clock = display.querySelector('.timer-clock');
        const text = document.createRange();
        text.selectNodeContents(clock);
        return [...text.getClientRects(), ...[...clock.children].map(part => part.getBoundingClientRect())].some(rect =>
            rect.left < bounds.left + 4 || rect.right > bounds.right - 4
        );
    });

    for (const [mode, [selector, value]] of Object.entries(groupedValues)) {
        await page.locator(`#mode-${mode}-btn`).click();
        await expect(page.locator(`#timer-display ${selector}`)).toHaveText(value);
        await expect.poll(clockOverflow, `regular layout, ${mode}`).toBe(false);
    }
    if (!(await page.evaluate(() => document.fullscreenEnabled))) return;

    await openMenu(page);
    await page.locator('#fullscreen-btn').click();
    await expect(page.locator('#app:fullscreen')).toBeVisible();
    await expect(page.locator('#timer-menu')).toBeHidden();

    for (const [width, height, scale = 1] of [
        [1920, 1080], [320, 568], [844, 390, .8], [844, 180], [620, 140], [1180, 820, 1.25]
    ]) {
        await page.setViewportSize({ width, height });
        await page.locator('#timer-display').evaluate((display, scale) => { display.style.zoom = scale; }, scale);
        for (const [mode, [selector, value]] of Object.entries(groupedValues)) {
            await page.locator(`#mode-${mode}-btn`).evaluate(button => button.click());
            await expect(page.locator(`#timer-display ${selector}`)).toHaveText(value);
            await expect.poll(clockOverflow, `fullscreen ${width}x${height} scale ${scale}, ${mode}`).toBe(false);
            await expect.poll(() => page.locator('#app').evaluate(app => {
                const bounds = app.getBoundingClientRect();
                const overflow = [];
                if (app.scrollWidth > app.clientWidth + 1) overflow.push('horizontal scrolling');
                if (app.scrollHeight > app.clientHeight + 1) overflow.push('vertical scrolling');
                const right = bounds.left + app.clientWidth;
                const bottom = bounds.top + app.clientHeight;
                return [...app.querySelectorAll('#timer-view button')]
                    .filter(element => element.checkVisibility())
                    .filter(element => {
                        const rect = element.getBoundingClientRect();
                        return rect.left < bounds.left - 1 || rect.right > right + 1
                            || rect.top < bounds.top - 1 || rect.bottom > bottom + 1;
                    }).map(element => element.id).concat(overflow);
            }), `${width}x${height}, ${mode}`).toEqual([]);
        }
    }
    await openMenu(page);
    await page.locator('#fullscreen-btn').click();
    await expect(page.locator('#app:fullscreen')).toHaveCount(0);
});

test('time fields take 24-hour entry, the wheel, arrow keys and vertical drags', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.locator('#mode-target').click();
    const hour = page.locator('#target-hour');
    const ampm = page.locator('#target-ampm');

    await hour.fill('15');
    await expect(hour).toHaveValue('3');
    await expect(ampm).toHaveAttribute('value', 'PM');
    await expect(ampm).toHaveAttribute('aria-label', /오후/);
    await hour.fill('0');
    await page.keyboard.press('Tab');
    await expect(hour).toHaveValue('12');
    await expect(ampm).toHaveAttribute('value', 'AM');

    // Stepping across noon and midnight flips the period like a clock.
    await hour.fill('11');
    await page.keyboard.press('Tab');
    await hour.focus();
    await page.keyboard.press('ArrowUp');
    await expect(hour).toHaveValue('12');
    await expect(ampm).toHaveAttribute('value', 'PM');
    await page.keyboard.press('ArrowDown');
    await expect(hour).toHaveValue('11');
    await expect(ampm).toHaveAttribute('value', 'AM');

    const minute = page.locator('#target-minute');
    await minute.fill('59');
    await minute.hover();
    await page.mouse.wheel(0, -40);
    await expect(minute).toHaveValue('00');
    // One notch is one step, however large the browser reports it.
    for (const [notch, expected] of [[80, '59'], [53, '58'], [120, '57'], [-100, '58'], [-64, '59']]) {
        await page.mouse.wheel(0, notch);
        await expect(minute).toHaveValue(expected);
    }
    // A trackpad's small deltas add up: eight of 10 pixels are two steps.
    await page.waitForTimeout(250);
    for (let index = 0; index < 8; index += 1) await page.mouse.wheel(0, 10);
    await expect(minute).toHaveValue('57');

    await page.locator('#mode-duration').click();
    const minutes = page.locator('#countdown-minutes');
    await expect(minutes).toHaveValue('10');
    const box = await minutes.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 50, { steps: 5 });
    await page.mouse.up();
    await expect(minutes).toHaveValue('12');

    // Presets add on top of what is there; 초기화 clears to zero.
    const hours = page.locator('#countdown-hours');
    const seconds = page.locator('#countdown-seconds');
    await page.locator('.preset-btn[data-minutes="5"]').click();
    await expect(minutes).toHaveValue('17');
    await page.locator('#duration-reset').click();
    await expect(hours).toHaveValue('00');
    await expect(minutes).toHaveValue('00');
    await expect(seconds).toHaveValue('00');
    await expect(page.locator('.preset-btn[data-minutes="30"]')).toHaveText('+30분');
    await page.locator('.preset-btn[data-minutes="60"]').click();
    await page.locator('.preset-btn[data-minutes="30"]').click();
    await expect(hours).toHaveValue('01');
    await expect(minutes).toHaveValue('30');
});

test('the site opens in the device theme and follows device changes', async ({ page }) => {
    const body = page.locator('body');
    const picked = () => page.evaluate(() => sessionStorage.getItem('theme'));

    // A value saved by an older version must not override the device on a new visit.
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('theme', '"light"'); sessionStorage.setItem('seeded', '1'); } });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(body).toHaveClass(/dark-mode/);
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();

    // A hand pick lasts for this tab, reloads included…
    await page.locator('#theme-toggle').click();
    await expect(body).not.toHaveClass(/dark-mode/);
    expect(await picked()).toBe('light');
    await page.reload();
    await expect(body).not.toHaveClass(/dark-mode/);

    // …until the device changes, which always wins.
    // (A real device change takes a moment; let the browser report each one separately.)
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.emulateMedia({ colorScheme: 'light' });
    await settle();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(body).toHaveClass(/dark-mode/);
    expect(await picked()).toBeNull();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(body).not.toHaveClass(/dark-mode/);

    // Picking the device's own theme stores nothing.
    await page.locator('#theme-toggle').click();
    await expect(body).toHaveClass(/dark-mode/);
    await page.locator('#theme-toggle').click();
    await expect(body).not.toHaveClass(/dark-mode/);
    expect(await picked()).toBeNull();
});

test('the help and theme tooltips sit beside the pair, covering neither button', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    const tooltip = page.locator('#action-tooltip');
    const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const [id, label] of [['#theme-toggle', '테마 전환'], ['#help-btn', '사용 가이드']]) {
        await page.locator(id).hover();
        await expect(tooltip).toHaveText(label);
        await expect(tooltip).toHaveCSS('opacity', '1');
        const tip = await tooltip.boundingBox();
        for (const other of ['#theme-toggle', '#help-btn']) {
            expect(overlaps(tip, await page.locator(other).boundingBox()), `${label} over ${other}`).toBe(false);
        }
        await page.mouse.move(0, 0);
    }
});
