import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTROL_PIN, MAX_DURATION_MS, MAX_HOURS, createTimerState, timerReading, transitionTimer } from '../../shared/timer-model.js';
import { decodeSnapshot, encodeSnapshot, normalizeLegacy, settingsFromLegacy, toLegacy } from '../../shared/legacy.js';

const now = 1760000000000;
const command = (timer, type, at) => transitionTimer(timer, { type }, at);

test('countdown computes pause/resume, expiration, reset and restart from timestamps', () => {
    const initial = createTimerState({ mode: 'duration', name: '', durationMs: 10000 }, now);
    assert.deepEqual(timerReading(initial, now + 5000), { valueMs: 10000, status: 'ready' });
    const running = command(initial, 'start', now);
    const paused = command(running, 'pause', now + 1500);
    assert.deepEqual(timerReading(paused, now + 99000), { valueMs: 8500, status: 'paused' });
    const resumed = command(paused, 'start', now + 10000);
    assert.equal(timerReading(resumed, now + 18499).valueMs, 1);
    assert.equal(timerReading(resumed, now + 18500).status, 'finished');
    assert.equal(command(resumed, 'pause', now + 18500), null);
    assert.equal(command(resumed, 'start', now + 18500), null);
    assert.equal(timerReading(command(resumed, 'reset', now + 20000), now + 20500).valueMs, 10000);
    assert.equal(timerReading(command(resumed, 'restart', now + 20000), now + 20500).valueMs, 9500);
});

test('deadline only supports moving to a valid future instant', () => {
    const original = createTimerState({ mode: 'deadline', name: '', targetAt: now + 10000 }, now);
    assert.equal(timerReading(original, now + 10000).status, 'finished');
    for (const type of ['pause', 'reset', 'restart', 'start']) assert.equal(command(original, type, now), null);
    assert.equal(transitionTimer(original, { type: 'setDeadline', targetAt: now }, now), null);
    const changed = transitionTimer(original, { type: 'setDeadline', targetAt: now + 30000 }, now);
    assert.equal(timerReading(changed, now + 20000).valueMs, 10000);
});

test('scheduled stopwatch waits, starts at an absolute time, and retains elapsed time through pause', () => {
    const initial = createTimerState({ mode: 'scheduled', name: '', targetAt: now + 10000 }, now);
    assert.equal(timerReading(initial, now + 9999).status, 'waiting');
    assert.equal(command(initial, 'pause', now + 9999), null);
    assert.equal(timerReading(initial, now + 10000).status, 'running');
    const paused = command(initial, 'pause', now + 12000);
    const resumed = command(paused, 'start', now + 20000);
    assert.equal(timerReading(resumed, now + 20500).valueMs, 2500);
    assert.equal(timerReading(command(initial, 'restart', now + 3000), now + 3500).valueMs, 500);
    assert.equal(timerReading(command(initial, 'reset', now + 3000), now + 12000).status, 'ready');
});

test('legacy saved state and compact snapshots retain elapsed time, name and absolute deadline', () => {
    const raw = { type: 'countdown', countdownMode: 'target', active: true, startTime: now, pauseTime: 80, duration: 100, timerName: '회,의' };
    const restored = normalizeLegacy(raw, now + 100);
    assert.equal(restored.targetAt, now + 80000);
    assert.equal(timerReading(restored, now + 300).valueMs, 79700);
    const snapshot = encodeSnapshot(restored);
    assert.equal(decodeSnapshot(snapshot.slice(2), now).name, '회,의');
    assert.equal(decodeSnapshot(snapshot.slice(2), now).targetAt, now + 80000);
    assert.equal(normalizeLegacy(toLegacy(restored), now).targetAt, now + 80000);
    assert.equal(settingsFromLegacy(restored, now + 300).targetAt, now + 80000);
    assert.equal(decodeSnapshot('B', now).mode, 'immediate');
    assert.equal(decodeSnapshot('??,%', now), null);
    assert.equal(normalizeLegacy({ type: 'countdown', pauseTime: 'NaN' }, now), null);
});

test('control passcodes are 4 to 12 digits', () => {
    for (const pin of ['0000', '1234', '123456789012']) assert.ok(CONTROL_PIN.test(pin), pin);
    for (const pin of ['', '123', '1234567890123', '12a4', ' 1234', '１２３４']) assert.ok(!CONTROL_PIN.test(pin), pin);
});

test('countdowns go up to 9,999,999:59:59 and still end at a valid time', () => {
    assert.equal(MAX_HOURS, 9_999_999);
    assert.equal(MAX_DURATION_MS, ((9_999_999 * 3600) + 59 * 60 + 59) * 1000);
    const longest = createTimerState({ mode: 'duration', name: '', durationMs: MAX_DURATION_MS }, now);
    const running = command(longest, 'start', now);
    const reading = timerReading(running, now + 1000);
    assert.equal(reading.status, 'running');
    assert.equal(reading.valueMs, MAX_DURATION_MS - 1000);
    assert.ok(Number.isSafeInteger(reading.endAt) && !Number.isNaN(new Date(reading.endAt).getTime()));
});

test('token bucket allows a burst, refuses beyond it and refills over time', async () => {
    const { takeToken } = await import('../../convex/rateLimit.js');
    const limit = { rate: 5, periodMs: 1000, burst: 3 };
    let bucket = null;
    for (let i = 0; i < 3; i += 1) {
        const result = takeToken(bucket, limit, now);
        assert.equal(result.ok, true);
        bucket = { tokens: result.tokens, updatedAt: now };
    }
    const refused = takeToken(bucket, limit, now);
    assert.equal(refused.ok, false);
    assert.equal(refused.retryAt, now + 200);
    assert.equal(takeToken(bucket, limit, now + 199).ok, false);
    assert.equal(takeToken(bucket, limit, now + 200).ok, true);
    // A long idle period refills only up to the burst size.
    assert.equal(takeToken(bucket, limit, now + 60_000).tokens, 2);
    // A clock that moves backwards never adds tokens.
    assert.equal(takeToken(bucket, limit, now - 5000).ok, false);
});

test('a caller may add 60 new rows an hour, counted from its first request', async () => {
    const { admitCaller, CALLER_WINDOW_MS } = await import('../../convex/rateLimit.js');
    let bucket = null;
    for (let i = 0; i < 60; i += 1) {
        const result = admitCaller(bucket, now + i * 1000);
        assert.equal(result.ok, true);
        bucket = result.bucket;
    }
    assert.equal(bucket.updatedAt, now);
    const refused = admitCaller(bucket, now + 30 * 60 * 1000);
    assert.equal(refused.ok, false);
    assert.equal(refused.retryAt, now + CALLER_WINDOW_MS);
    assert.equal(refused.bucket, null);
    assert.equal(admitCaller(bucket, now + CALLER_WINDOW_MS - 1).ok, false);
    // When the hour is over a new one starts with this request.
    const after = admitCaller(bucket, now + CALLER_WINDOW_MS);
    assert.deepEqual(after, { ok: true, bucket: { tokens: 1, updatedAt: now + CALLER_WINDOW_MS } });
});

test('a human check is asked for when a caller or the whole site creates unusually fast', async () => {
    const { LIMITS, needsHumanCheck, tokensLeft } = await import('../../convex/rateLimit.js');
    const base = { callerCount: 0, minuteLeft: 30, dayLeft: 500, minuteLimit: LIMITS.create, dayLimit: LIMITS.createDaily, oddClient: false };
    assert.equal(needsHumanCheck(base), false);
    assert.equal(needsHumanCheck({ ...base, callerCount: 9 }), false);
    assert.equal(needsHumanCheck({ ...base, callerCount: 10 }), true);
    // Many addresses (VPNs, proxies) together: half the minute or the day used, so everyone is checked.
    assert.equal(needsHumanCheck({ ...base, minuteLeft: 14.9 }), true);
    assert.equal(needsHumanCheck({ ...base, dayLeft: 249 }), true);
    assert.equal(needsHumanCheck({ ...base, oddClient: true }), true);
    assert.equal(tokensLeft(null, LIMITS.create, now), 30);
    assert.equal(tokensLeft({ tokens: 0, updatedAt: now }, LIMITS.create, now + 30_000), 15);
});

test('callers are one IPv4 address or one IPv6 /64 network', async () => {
    const { callerNetwork } = await import('../../api/_lib/backend.js');
    assert.equal(callerNetwork('203.0.113.7'), '203.0.113.7');
    assert.equal(callerNetwork('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(callerNetwork('2001:db8:abcd:12:1::5'), callerNetwork('2001:db8:abcd:12:ffff:1:2:3'));
    assert.notEqual(callerNetwork('2001:db8:abcd:12::1'), callerNetwork('2001:db8:abcd:13::1'));
    assert.equal(callerNetwork('2001:db8::1'), callerNetwork('2001:0db8:0000:0000:9::1'));
});

test('edit renames any timer and moves only an end-time countdown', () => {
    const now = Date.UTC(2026, 0, 1);
    const duration = createTimerState({ mode: 'duration', name: 'a', durationMs: 60000 }, now);
    assert.equal(transitionTimer(duration, { type: 'edit', name: '  발표  ' }, now).name, '발표');
    assert.equal(transitionTimer(duration, { type: 'edit', name: 'x'.repeat(31) }, now), null);
    assert.equal(transitionTimer(duration, { type: 'edit', name: 'a', targetAt: now + 1000 }, now), null);
    const deadline = createTimerState({ mode: 'deadline', name: 'a', targetAt: now + 1000 }, now);
    const moved = transitionTimer(deadline, { type: 'edit', name: 'b', targetAt: now + 5000 }, now);
    assert.deepEqual([moved.name, moved.targetAt], ['b', now + 5000]);
    assert.equal(transitionTimer(deadline, { type: 'edit', name: 'b', targetAt: now - 1 }, now), null);
    // A finished end-time countdown can still be renamed.
    assert.equal(transitionTimer(deadline, { type: 'edit', name: 'c' }, now + 2000).name, 'c');
});

test('a share call is a snapshot request only when its destination is an object naming one', async () => {
    const { wantsSnapshot } = await import('../../api/_lib/backend.js');
    assert.equal(wantsSnapshot({ destination: { snapshot: 'E,1', nonce: 'a' } }), true);
    assert.equal(wantsSnapshot({ destination: { roomId: 'a' } }), false);
    // Anything a caller may send instead of an object is refused, not a crash.
    for (const destination of ['snapshot', 5, null, undefined, true, []]) assert.equal(wantsSnapshot({ destination }), false);
});

test('the write functions refuse a malformed destination before reaching the database', async () => {
    const call = body => new Request('https://timer.test/api', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const gate = await import('../../api/gate.js');
    const write = await import('../../api/write.js');
    for (const destination of ['snapshot', 7, null, { roomId: 'a' }]) {
        const response = await gate.POST(call({ fn: 'snapshot', args: { destination } }));
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'invalid' });
    }
    // A snapshot link adds a row, so it may not come in through the plain write path.
    const response = await write.POST(call({ fn: 'share', args: { destination: { snapshot: 'E,1', nonce: 'a' } } }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid' });
});

test('a shared link keeps its stamp in the preview address, so each share is a new preview', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline'); };
    try {
        const { GET } = await import('../../api/share.js');
        const code = 'A'.repeat(22);
        const page = async query => (await GET(new Request(`https://timer.test/api/share?${query}`))).text();
        assert.match(await page(`code=${code}&t=mhq3k2`), new RegExp(`og:url" content="https://timer.test/s/${code}\\?t=mhq3k2"`));
        // No stamp, or one that is not a stamp: the plain address.
        assert.match(await page(`code=${code}`), new RegExp(`og:url" content="https://timer.test/s/${code}"`));
        assert.match(await page(`code=${code}&t=%22%3E%3Cx`), new RegExp(`og:url" content="https://timer.test/s/${code}"`));
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('the preview image is drawn for the current second, and a stale address is sent there', async () => {
    const { GET } = await import('../../api/og.js');
    const code = 'A'.repeat(22);
    const before = Math.floor(Date.now() / 1000);
    const response = await GET(new Request(`https://timer.test/api/og?code=${code}&v=${before - 3600}`));
    assert.equal(response.status, 302);
    const v = Number(new URL(response.headers.get('location'), 'https://timer.test').searchParams.get('v'));
    assert.ok(v >= before && v <= Math.floor(Date.now() / 1000));
    assert.match(response.headers.get('cache-control'), /s-maxage=1\b/);

    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline'); };
    try {
        const { GET: page } = await import('../../api/share.js');
        const html = await (await page(new Request(`https://timer.test/api/share?code=${code}`))).text();
        const image = Number(html.match(/og:image" content="[^"]*v=(\d+)/)[1]);
        assert.ok(Math.abs(image - Math.floor(Date.now() / 1000)) <= 1);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('the preview shows the time in the unit the sharer had on screen', async () => {
    const { clockText } = await import('../../api/_lib/timer-card.js');
    const ms = (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000;
    assert.equal(clockText(ms), '2일 03:04:05');
    assert.equal(clockText(ms, 'm'), '3,064분 05초');
    assert.equal(clockText(ms, 's'), '183,845초');

    const code = 'A'.repeat(22);
    const { GET } = await import('../../api/og.js');
    const stale = await GET(new Request(`https://timer.test/api/og?code=${code}&u=s&v=1`));
    assert.equal(new URL(stale.headers.get('location'), 'https://timer.test').searchParams.get('u'), 's');
    for (const query of ['u=x', 'u=s&u=m']) {
        const response = await GET(new Request(`https://timer.test/api/og?code=${code}&${query}&v=${Math.floor(Date.now() / 1000)}`));
        assert.equal(response.status, 302);
        assert.equal(new URL(response.headers.get('location'), 'https://timer.test').searchParams.get('u'), null);
    }

    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline'); };
    try {
        const { GET: page } = await import('../../api/share.js');
        const html = await (await page(new Request(`https://timer.test/api/share?code=${code}&t=abc&u=m`))).text();
        assert.match(html, /og:url" content="[^"]*\?t=abc&#38;u=m"/);
        assert.match(html, /og:image" content="[^"]*u=m&#38;v=\d+"/);
        const odd = await (await page(new Request(`https://timer.test/api/share?code=${code}&u=x`))).text();
        assert.doesNotMatch(odd, /u=x/);
    } finally {
        globalThis.fetch = realFetch;
    }
});
