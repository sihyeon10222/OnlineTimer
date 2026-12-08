// Sharing: the view link (copied or sent to the share sheet) and a screenshot of the timer.
import { encodeSnapshot, settingsFromLegacy } from '../../../shared/legacy.js';
import { ACCESS_KEY, randomHex } from '../../../shared/timer-model.js';
import { showShortAddress } from '../../app/router.js';
import { state } from '../../app/state.js';
import { el, setText, touchDevice } from '../../lib/dom.js';
import { liveHash, parseShareHash, shareHash } from '../../services/links.js';
import { createShareLink } from '../../services/live.js';
import { create } from '../create/create-timer.js';
import { focusOpener } from './timer-view.js';

function shareUrl(hash) {
    // Short links use a path (/s/CODE) so link previews can read which timer is shared. Chat apps
    // keep a link's preview for days by its exact address, so each share gets its own stamp
    // (?t=, the second it was made): every share is a new address and gets a fresh preview.
    // The app ignores it (currentRoute reads only the path).
    const code = parseShareHash(hash);
    if (code) {
        const url = new URL(`/s/${code}`, window.location.origin);
        url.searchParams.set('t', Math.floor(Date.now() / 1000).toString(36));
        // The preview shows the time in the unit on screen now (일반 · 분 · 초).
        const unit = { minutes: 'm', seconds: 's' }[state.displayMode];
        if (unit) url.searchParams.set('u', unit);
        return url.href;
    }
    const url = new URL('/', window.location.origin);
    url.hash = hash;
    return url.href;
}

// Fetch the view link ahead of time so the share sheet can open within the tap.
export function prepareShare(current) {
    if (!current?.isLive || !current.roomId || current.viewShare || current.viewSharePending) return;
    current.viewSharePending = createShareLink({ roomId: current.roomId })
        .then(code => {
            current.viewShare ??= code;
            showShortAddress(current);
            if (shareAfterCreate === current.roomId && state.session === current) {
                shareAfterCreate = null;
                void copyLink();
            }
        })
        .catch(() => {})
        .finally(() => { current.viewSharePending = undefined; });
}

async function linkForCopy(current) {
    const direct = current.isLive ? liveHash(current.roomId) : encodeSnapshot(current.timer);
    try {
        if (current.isLive) {
            current.viewShare ??= await createShareLink({ roomId: current.roomId });
            return { url: shareUrl(shareHash(current.viewShare)) };
        }

        if (direct.length <= shareHash('').length + 22) return { url: shareUrl(direct) };
        const snapshot = direct.slice(2);
        if (current.snapshotShare?.snapshot !== snapshot) current.snapshotShare = { snapshot, nonce: randomHex(16) };
        const saved = current.snapshotShare;
        saved.code ??= await createShareLink({ snapshot, nonce: saved.nonce });
        return { url: shareUrl(shareHash(saved.code)) };
    } catch {
        return { url: shareUrl(direct), fallback: true };
    }
}

// Sharing is always live: a timer kept only on this device (older versions, snapshot links)
// is first created on the server, then its view link is shared.
let shareAfterCreate = null;

// Copy/share confirmation: on screen the share icon turns into a check (markShared); screen
// readers hear the words through a hidden live region.
let toastTimer;
function showToast(text) {
    setText(el('toast-text'), text);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setText(el('toast-text'), ''), 2200);
}

let shareDoneTimer;
function markShared() {
    const button = el('share-btn');
    el('share-icon').setAttribute('href', '#icon-check');
    delete button.dataset.done;
    void button.offsetWidth; // replay the pop when shared twice in a row
    button.dataset.done = '';
    clearTimeout(shareDoneTimer);
    shareDoneTimer = setTimeout(() => {
        delete button.dataset.done;
        el('share-icon').setAttribute('href', '#icon-share');
    }, 1600);
}

export async function shareTimer() {
    const current = state.session;
    if (!current?.timer) return;
    if (!current.isLive) {
        const settings = settingsFromLegacy(current.timer, Date.now());
        const status = el('timer-feedback');
        // Settings the server cannot hold (e.g. under one second) are shared as a snapshot.
        if (!settings) return copyLink();
        shareAfterCreate = await create(settings, status, current) ?? null;
        return;
    }
    // Phones and tablets: the system share sheet, if the link is already prepared.
    if (navigator.share && touchDevice.matches && (!current.isLive || current.viewShare)) {
        const url = current.isLive ? shareUrl(shareHash(current.viewShare)) : null;
        if (url) {
            try {
                await navigator.share({ title: current.timer.name || 'Online Timer', url });
                showToast('공유했습니다');
                markShared();
                return;
            } catch (error) {
                if (error?.name === 'AbortError') return;
            }
        }
    }
    await copyLink();
}

async function copyLink() {
    const current = state.session;
    if (!current?.timer || current.copying) return;
    current.copying = true;
    const feedback = el('timer-feedback');
    const link = linkForCopy(current);
    try {
        let copied = false;
        try {
            if (navigator.clipboard?.write && window.ClipboardItem) {
                // Reserve clipboard access during the click while the short link is generated.
                const data = link.then(({ url }) => new Blob([url], { type: 'text/plain' }));
                await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
            } else {
                await navigator.clipboard.writeText((await link).url);
            }
            copied = true;
        } catch {
            // The dialog still allows copying if the browser denies clipboard access.
        }

        const { url, fallback } = await link;
        if (state.session !== current) return;
        const access = current.isLive && current.timer?.hasPin ? '조작하려면 암호가 필요합니다.' : '';
        if (!copied) {
            setText(el('copy-title'), el('share-label').textContent);
            setText(el('copy-description'), access ? `아래 링크를 선택해 복사하세요. ${access}` : '아래 링크를 선택해 복사하세요.');
            el('copy-value').value = url;
            focusOpener('share-btn');
            el('copy-dialog').showModal();
            el('copy-value').select();
        }
        if (copied) {
            showToast(access ? '링크를 복사했습니다 · 조작은 암호로' : '링크를 복사했습니다');
            markShared();
        }
        setText(feedback, fallback ? '짧은 링크를 만들 수 없어 원래 주소를 사용합니다.' : '');
    } catch {
        if (state.session === current) setText(feedback, '공유 링크를 만들 수 없습니다. 다시 시도하세요.');
    } finally {
        current.copying = false;
    }
}

// What the clock shows right now, as pieces for the picture (timer-image.js): digits, the
// small hundredths, unit words, and the gaps between parts.
function clockPieces() {
    const pieces = [];
    for (const part of el('timer-display').querySelectorAll('.timer-clock-part')) {
        if (pieces.length) pieces.push({ kind: 'gap' });
        for (const node of part.children) {
            const kind = node.classList.contains('timer-unit') ? 'unit' : node.classList.contains('timer-ms') ? 'fraction' : 'digits';
            pieces.push({ kind, text: kind === 'fraction' ? `.${node.textContent}` : node.textContent });
        }
    }
    return pieces;
}

// Copies a picture of the timer as it stands to the clipboard (not a file: it is pasted
// straight into a chat or a document).
async function copyScreenshot() {
    const current = state.session;
    const feedback = el('timer-feedback');
    if (!current?.timer || current.copyingImage) return;
    if (!navigator.clipboard?.write || !window.ClipboardItem) {
        setText(feedback, '이 브라우저에서는 이미지를 클립보드에 복사할 수 없습니다.');
        return;
    }
    current.copyingImage = true;
    try {
        const page = getComputedStyle(document.body);
        const info = el('timer-info');
        const picture = {
            name: el('timer-name-display').textContent,
            meta: el('timer-type-label').textContent,
            pieces: clockPieces(),
            info: info.classList.contains('hidden') ? '' : info.textContent,
            site: window.location.host,
            colors: {
                bg: page.getPropertyValue('--bg').trim(),
                text: page.getPropertyValue('--text').trim(),
                muted: page.getPropertyValue('--muted').trim(),
                faint: page.getPropertyValue('--faint').trim(),
                digits: getComputedStyle(el('timer-display')).color
            },
            fonts: { ui: page.fontFamily, digits: page.getPropertyValue('--font-digits').trim() }
        };
        // The drawing code loads on first use. Its promise goes to the clipboard during the click
        // itself (Safari allows nothing later).
        const image = import('./timer-image.js').then(({ timerImage }) => timerImage(picture));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
        if (state.session !== current) return;
        setText(feedback, '');
        showToast('스크린샷을 복사했습니다');
        markShared();
    } catch {
        if (state.session === current) setText(feedback, '스크린샷을 복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하세요.');
    } finally {
        current.copyingImage = false;
    }
}

// Before sharing a timer without a passcode, suggest setting one (once per timer per visit).
function canSetPin(current) {
    const timer = current?.timer;
    if (!timer || timer.hasPin) return false;
    const owner = current.isLive && current.allowed && ACCESS_KEY.test(current.key ?? '');
    return owner || Boolean(!current.isLive && settingsFromLegacy(timer, Date.now()));
}

export function initShare() {
    el('share-shot-btn').onclick = () => void copyScreenshot();
    el('share-link-btn').onclick = () => {
        const current = state.session;
        if (!canSetPin(current) || current.pinSuggested) return shareTimer();
        current.pinSuggested = true;
        focusOpener('share-btn');
        el('share-pin-dialog').returnValue = '';
        el('share-pin-dialog').showModal();
    };
    el('share-without-pin').onclick = event => {
        event.preventDefault();
        el('share-pin-dialog').close('skip');
        void shareTimer();
    };
    el('share-set-pin').onclick = event => {
        event.preventDefault();
        el('share-pin-dialog').close('pin');
        state.shareAfterPin = true;
        el('pin-btn').click();
    };

    el('share-menu').addEventListener('click', event => {
        if (event.target.closest('.menu-item')) el('share-menu').hidePopover();
    });
}
