// Timer commands (start, pause, reset, restart, edit), applied here or on the server.
import { toLegacy } from '../../../shared/legacy.js';
import { MAX_NAME, transitionTimer } from '../../../shared/timer-model.js';
import { acceptSnapshot, nowFor, refreshConnection } from '../../app/session.js';
import { state } from '../../app/state.js';
import { dateFromFields, fillDate, nextWholeHour } from '../../lib/date-fields.js';
import { el, setText } from '../../lib/dom.js';
import { errors, message } from '../../lib/messages.js';
import { write } from '../../lib/storage.js';
import { changeLiveTimer } from '../../services/live.js';
import { syncSavedName } from '../list/saved-store.js';
import { render } from './timer-view.js';

function invalidReason(command, timer) {
    if (command.type === 'edit' && command.name.trim().length > MAX_NAME) return 'tooLongName';
    const newEnd = command.type === 'setDeadline' || (command.type === 'edit' && command.targetAt !== undefined);
    return newEnd && timer.mode === 'deadline' ? 'futureRequired' : 'invalidAction';
}

async function performCommand(command, status = el('timer-feedback'), expectedRevision = state.session?.timer?.revision) {
    const current = state.session;
    if (!current?.timer || current.busy || (current.isLive && (!current.online || !current.allowed || !navigator.onLine))) return false;
    setText(status, '');
    if (!current.isLive) {
        const next = transitionTimer(current.timer, command, Date.now());
        if (!next) {
            setText(status, errors[invalidReason(command, current.timer)]);
            return false;
        }
        current.timer = next;
        if (current.legacyId) write(`timer_state_${current.legacyId}`, toLegacy(next));
        syncSavedName(current);
        render();
        return true;
    }

    current.busy = true;
    render();
    try {
        const result = await changeLiveTimer({
            roomId: current.roomId, key: current.key, expectedRevision, command
        });
        if (state.session !== current) return false;
        acceptSnapshot(current, result.timer);
        if (!result.applied) {
            if ((command.type === 'setDeadline' || command.type === 'edit') && result.reason === 'conflict') {
                current.editRevision = current.timer.revision;
            }
            setText(status, errors[result.reason]);
        }
        return result.applied;
    } catch (error) {
        if (state.session === current) {
            setText(status, message(error, '조작 결과를 확인하지 못했습니다. 최신 상태를 다시 불러옵니다.'));
            if (error.data === 'forbidden') current.allowed = false;
            // Too many commands is not a lost connection: the timer is still live.
            if (error.data !== 'rateLimited') {
                current.online = false;
                if (current.socket) void refreshConnection(current);
            }
        }
        return false;
    } finally {
        current.busy = false;
        if (state.session === current) render();
    }
}

export function initCommands() {
    el('reset-btn').onclick = () => performCommand({ type: 'reset' });
    el('restart-btn').onclick = () => performCommand({ type: 'restart' });
    el('toggle-btn').onclick = event => performCommand({ type: event.currentTarget.dataset.command });

    // Edit: the name of any timer, and the end time of an end-time countdown.
    el('edit-timer-btn').onclick = () => {
        const current = state.session;
        if (!current?.timer) return;
        const deadline = current.timer.mode === 'deadline';
        current.editRevision = current.timer.revision;
        current.editTarget = deadline ? current.timer.targetAt : undefined;
        setText(el('edit-title'), el('edit-label').textContent);
        el('edit-name').value = current.timer.name ?? '';
        el('edit-target-fields').hidden = !deadline;
        el('edit-target-fields').disabled = !deadline;
        if (deadline) fillDate('new-target', current.timer.targetAt > 0 ? current.timer.targetAt : nextWholeHour(nowFor(current)));
        setText(el('edit-feedback'), '');
        el('edit-timer-btn').focus({ preventScroll: true });
        el('edit-dialog').showModal();
    };
    el('cancel-edit-btn').onclick = () => el('edit-dialog').close();
    el('edit-form').onsubmit = async event => {
        event.preventDefault();
        const current = state.session;
        const dialog = el('edit-dialog');
        const status = el('edit-feedback');
        const button = el('confirm-edit-btn');
        if (button.disabled || !current?.timer) return;
        button.disabled = true;
        try {
            const name = el('edit-name').value.trim();
            const command = { type: 'edit', name };
            if (current.timer.mode === 'deadline') {
                const targetAt = dateFromFields('new-target');
                // Only send a new end time when it changed: a finished timer can still be renamed.
                if (Math.floor(targetAt / 1000) !== Math.floor((current.editTarget ?? 0) / 1000)) command.targetAt = targetAt;
            }
            if (name === (current.timer.name ?? '') && command.targetAt === undefined) {
                dialog.close();
                return;
            }
            const applied = await performCommand(command, status, current.editRevision);
            if (state.session !== current || !dialog.open) return;
            if (applied) dialog.close();
            else if (current.isLive && !current.online) setText(status, '연결이 복구된 뒤 다시 저장하세요.');
        } catch (error) {
            setText(status, message(error, errors.invalidDate));
        } finally {
            button.disabled = false;
        }
    };
}
