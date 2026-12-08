// The control passcode: viewers unlock control with it, the creator sets or changes it.
import { settingsFromLegacy } from '../../../shared/legacy.js';
import { CONTROL_PIN } from '../../../shared/timer-model.js';
import { state } from '../../app/state.js';
import { el, setText, show } from '../../lib/dom.js';
import { errors, message } from '../../lib/messages.js';
import { shareHash } from '../../services/links.js';
import { setLivePin, unlockLiveTimer } from '../../services/live.js';
import { create } from '../create/create-timer.js';
import { saveLiveBookmark } from '../list/saved-store.js';
import { shareTimer } from './share.js';
import { focusOpener } from './timer-view.js';

// Passcode: viewers unlock control, the creator sets or changes it.
function pinValue(id) {
    const pin = el(id).value.trim();
    if (!CONTROL_PIN.test(pin)) throw new Error('invalidPin');
    return pin;
}

function lockMessage(retryAt) {
    const time = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' }).format(retryAt);
    return `시도가 많아 잠겼습니다. ${time} 이후에 다시 시도하세요.`;
}

export function openPinDialog() {
    el('new-pin').value = '';
    setText(el('pin-feedback'), '');
    setText(el('pin-title'), state.session?.timer?.hasPin ? '조작 암호 변경' : '조작 암호 설정');
    show('clear-pin-btn', Boolean(state.session?.timer?.hasPin));
    focusOpener('pin-btn');
    el('pin-dialog').showModal();
}

async function savePin(pin) {
    const current = state.session;
    const status = el('pin-feedback');
    if (!current?.roomId) return;
    for (const id of ['save-pin-btn', 'clear-pin-btn']) el(id).disabled = true;
    try {
        await setLivePin(current.roomId, current.key, pin);
        if (state.session !== current) return;
        const share = state.shareAfterPin && pin !== null;
        el('pin-dialog').close();
        setText(el('timer-feedback'), pin === null ? '조작 암호를 해제했습니다.' : '조작 암호를 저장했습니다. 보기 링크와 함께 알려 주세요.');
        if (share) void shareTimer();
    } catch (error) {
        setText(status, message(error, '저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
    } finally {
        for (const id of ['save-pin-btn', 'clear-pin-btn']) el(id).disabled = false;
    }
}

export function initPin() {
    el('unlock-btn').onclick = () => {
        el('unlock-pin').value = '';
        setText(el('unlock-feedback'), '');
        focusOpener('unlock-btn');
        el('unlock-dialog').showModal();
    };
    el('cancel-unlock-btn').onclick = () => el('unlock-dialog').close();
    el('unlock-form').onsubmit = async event => {
        event.preventDefault();
        const current = state.session;
        const status = el('unlock-feedback');
        const button = el('confirm-unlock-btn');
        if (button.disabled || !current?.roomId) return;
        button.disabled = true;
        try {
            const result = await unlockLiveTimer(current.roomId, pinValue('unlock-pin'));
            if (state.session !== current) return;
            if (result.ok) {
                const hash = shareHash(result.code);
                saveLiveBookmark({ id: current.roomId, hash, name: current.timer?.name ?? '', mode: current.timer?.mode });
                el('unlock-dialog').close();
                window.location.replace(hash);
                return;
            }
            el('unlock-pin').value = '';
            setText(status, result.reason === 'locked' ? lockMessage(result.retryAt)
                : result.reason === 'wrong' ? `암호가 맞지 않습니다. 남은 시도 ${result.remaining}회`
                : '이 타이머에는 조작 암호가 설정되어 있지 않습니다.');
        } catch (error) {
            setText(status, message(error, '확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.'));
        } finally {
            button.disabled = false;
        }
    };

    // For a timer kept only on this device: create it on the server, then ask for the passcode.
    el('pin-btn').onclick = async () => {
        const current = state.session;
        if (!current?.timer) return;
        if (current.isLive) return openPinDialog();
        const settings = settingsFromLegacy(current.timer, Date.now());
        if (settings) state.pinAfterCreate = await create(settings, el('timer-feedback'), current) ?? null;
    };
    el('cancel-pin-btn').onclick = () => el('pin-dialog').close();
    // Closing the passcode dialog any way ends a pending "set a passcode, then share".
    el('pin-dialog').addEventListener('close', () => { state.shareAfterPin = false; });

    el('pin-form').onsubmit = event => {
        event.preventDefault();
        try {
            void savePin(pinValue('new-pin'));
        } catch (error) {
            setText(el('pin-feedback'), message(error, errors.invalidPin));
        }
    };
    el('clear-pin-btn').onclick = () => savePin(null);

    // Passcode fields take digits only.
    for (const id of ['control-pin-input', 'unlock-pin', 'new-pin']) {
        el(id).addEventListener('input', event => {
            const digits = event.target.value.replace(/\D/g, '').slice(0, 12);
            if (digits !== event.target.value) event.target.value = digits;
        });
    }
}
