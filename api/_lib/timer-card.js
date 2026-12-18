// What a shared link shows in previews: the timer's name, state and time at the moment
// the preview is fetched. Shared by /api/share (meta tags) and /api/og (image).
import { ConvexHttpClient } from 'convex/browser';
import { SHARE_CODE, isCountdown, timerReading } from '../../shared/timer-model.js';
import { decodeSnapshot } from '../../shared/legacy.js';

const modeNames = { duration: '타이머', deadline: '종료 시점 타이머', immediate: '스톱워치', scheduled: '예약 스톱워치' };
const statusNames = { ready: '시작 전', running: '진행 중', paused: '일시정지', waiting: '시작 대기 중', finished: '종료됨' };
const pad = value => String(value).padStart(2, '0');
const group = new Intl.NumberFormat('ko-KR');

export const DEFAULT_CARD = {
    title: 'Online Timer',
    kind: '웹 타이머',
    status: '여러 기기에서 함께 보는 타이머',
    time: '00:10:00',
    tone: 'ink',
    description: '카운트다운과 스톱워치를 링크 하나로 여러 기기에서 실시간으로 함께 봅니다.'
};

// The display units the app offers (일반 · 분 · 초), as the share link names them: ?u=m or ?u=s.
export const UNITS = new Set(['m', 's']);

export function clockText(valueMs, unit = '') {
    const total = Math.floor(valueMs / 1000);
    if (unit === 's') return `${group.format(total)}초`;
    if (unit === 'm') return `${group.format(Math.floor(total / 60))}분 ${pad(total % 60)}초`;
    const days = Math.floor(total / 86400);
    const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map(pad).join(':');
    return days ? `${group.format(days)}일 ${time}` : time;
}

// Previews must answer quickly even when the backend is slow, so one function call can never be
// held open for long (each second it runs is billed).
const BACKEND_TIMEOUT_MS = 2500;

function withTimeout(promise) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), BACKEND_TIMEOUT_MS); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

let cachedUrl;
export async function convexUrl(origin) {
    const fromEnv = process.env.VITE_CONVEX_URL || process.env.CONVEX_URL;
    if (fromEnv) return fromEnv;
    // Production deploy keys name the deployment: "prod:happy-otter-123|…".
    const deployment = /^prod:([a-z0-9-]+)\|/.exec(process.env.CONVEX_DEPLOY_KEY ?? '')?.[1];
    if (deployment) return `https://${deployment}.convex.cloud`;
    // The build writes the URL it used next to the site (see config/vite.config.js). It does not change
    // while this instance runs, so read it once.
    if (cachedUrl) return cachedUrl;
    const response = await fetch(new URL('/convex.json', origin), { signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) });
    const { url } = await response.json();
    if (typeof url === 'string' && /^https:\/\/[a-z0-9-]+\.convex\.cloud\/?$/.test(url)) cachedUrl = url;
    return url;
}

const clients = new Map();
function backend(url) {
    if (!clients.has(url)) clients.set(url, new ConvexHttpClient(url, { logger: false }));
    return clients.get(url);
}

export async function loadCard(code, origin, unit = '') {
    if (!SHARE_CODE.test(code ?? '')) return null;
    // Where the link leads and the timer there, in one round trip (timers:card).
    const found = await withTimeout(backend(await convexUrl(origin)).query('timers:card', { code }));
    if (!found) return null;
    const { target } = found;
    const now = Date.now();
    const timer = target.role === 'snapshot' ? decodeSnapshot(target.snapshot, now) : found.timer;
    if (!timer) return null;

    const reading = timerReading(timer, now);
    const kind = modeNames[timer.mode] ?? '타이머';
    const status = statusNames[reading.status] ?? '';
    const time = clockText(reading.valueMs, unit);
    const countdown = isCountdown(timer);
    const measure = reading.status === 'finished' ? '종료' : countdown ? '남은 시간' : '경과 시간';
    const live = target.role !== 'snapshot';
    const lock = live && timer.hasPin ? ' 조작하려면 암호가 필요합니다.' : '';
    return {
        title: timer.name || kind,
        kind,
        status,
        time,
        tone: reading.status === 'finished' ? 'danger' : ['paused', 'waiting', 'ready'].includes(reading.status) ? 'muted' : 'ink',
        description: `${kind} · ${status} · ${measure} ${time}. ${live ? '링크를 열면 실시간으로 함께 봅니다.' : '공유 시점의 상태입니다.'}${lock}`
    };
}

// The site's own address. The host comes from the request URL (the domain Vercel routed), never
// from x-forwarded-host: these functions fetch index.html and convex.json from this origin and
// serve what they get, so a forged host would let a caller choose that content.
export function requestOrigin(request) {
    const url = new URL(request.url);
    const forwarded = request.headers.get('x-forwarded-proto');
    const protocol = forwarded === 'https' || forwarded === 'http' ? forwarded : url.protocol.replace(':', '');
    return `${protocol}://${url.host}`;
}
