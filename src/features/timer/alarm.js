// The end alarm: a short tone and a notification when a countdown finishes.
import { state } from '../../app/state.js';
import { el, setText } from '../../lib/dom.js';
import { setActionLabel } from '../../ui/tooltip.js';

let audio;

export function updateAlarmButton() {
    const enabled = Boolean(audio && audio.state === 'running');
    el('alarm-btn').setAttribute('aria-pressed', enabled);
    el('alarm-icon').setAttribute('href', enabled ? '#icon-bell-off' : '#icon-bell');
    setActionLabel('alarm-btn', 'alarm-label', enabled ? '종료 알림 끄기' : '종료 알림 켜기');
}

async function toggleAlarm() {
    const current = state.session;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (audio?.state === 'running') {
        try { await audio.close(); } catch { /* The context may already be closed. */ }
        audio = null;
        updateAlarmButton();
        return;
    }
    try {
        if (!Audio) throw new Error();
        audio ??= new Audio();
        const resume = audio.resume();
        if ('Notification' in window && Notification.permission === 'default') {
            void Notification.requestPermission().catch(() => {});
        }
        await resume;
        updateAlarmButton();
    } catch {
        if (state.session === current) setText(el('timer-feedback'), '이 브라우저에서 종료 알림 소리를 켤 수 없습니다.');
    }
}

export function handleAlarm(current, reading) {
    if (current.isLive && !current.online) return;
    if (reading.status === 'running') {
        current.observedEnd = reading.endAt;
        return;
    }
    const alarmDue = reading.status === 'finished' && current.observedEnd && current.observedEnd === reading.endAt;
    current.observedEnd = undefined;
    if (!alarmDue || audio?.state !== 'running') return;
    const start = audio.currentTime;
    for (const delay of [0, 0.35, 0.7]) {
        const tone = audio.createOscillator();
        const gain = audio.createGain();
        const at = start + delay;
        tone.frequency.value = 800;
        tone.connect(gain).connect(audio.destination);
        gain.gain.setValueAtTime(0.25, at);
        gain.gain.exponentialRampToValueAtTime(0.01, at + 0.25);
        tone.start(at);
        tone.stop(at + 0.25);
    }
    if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification('타이머 종료', { body: current.timer.name || '카운트다운이 끝났습니다.' }); } catch { /* Sound remains available. */ }
    }
}

export function initAlarm() {
    el('alarm-btn').onclick = toggleAlarm;
}
