// Fullscreen: the menu item and the F key.
import { el, setText } from '../../lib/dom.js';
import { scheduleCorner } from '../../ui/corner-actions.js';
import { setActionLabel } from '../../ui/tooltip.js';
import { cancelClockHint, scheduleClockHint } from '../guide/guide-hint.js';
import { clockPreview } from './clock.js';


export function initFullscreen() {
    // F opens and closes fullscreen on a timer, like a video player (KeyF, so a Korean keyboard
    // layout's ㄹ works too). Not while typing, with a modifier held, or with a dialog open.
    document.addEventListener('keydown', event => {
        if (event.code !== 'KeyF' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
        if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
        if (el('timer-view').classList.contains('hidden') || el('fullscreen-btn').classList.contains('hidden')
            || document.querySelector('.dialog[open]')) return;
        event.preventDefault();
        el('fullscreen-btn').click();
    });
    el('fullscreen-btn').onclick = async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await el('app').requestFullscreen();
        } catch {
            setText(el('timer-feedback'), '이 화면에서 전체 화면을 열 수 없습니다.');
        }
    };
    document.addEventListener('fullscreenchange', () => {
        const fullscreen = document.fullscreenElement === el('app');
        el('fullscreen-icon').setAttribute('href', fullscreen ? '#icon-minimize' : '#icon-maximize');
        setActionLabel('fullscreen-btn', 'fullscreen-label', fullscreen ? '전체 화면 닫기' : '전체 화면');
        scheduleCorner(); // only the theme button stays, over a new layout
        // In fullscreen tapping the digits is the only way to change the unit: offer the hint there
        // too (it still plays at most once a visit). Leaving fullscreen stops one that is playing.
        cancelClockHint();
        if (fullscreen) scheduleClockHint(clockPreview);
    });
}
