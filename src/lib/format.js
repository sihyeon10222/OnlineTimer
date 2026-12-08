// Number and time formatting shared by the clock, the list and the status line.
export const clockNumber = new Intl.NumberFormat('ko-KR');

export function pad(value) {
    return String(value).padStart(2, '0');
}

export function formatDate(timestamp) {
    return new Intl.DateTimeFormat('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short'
    }).format(new Date(timestamp));
}

export function clockTime(total) {
    return [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map(pad).join(':');
}

export function wholeTime(total) {
    const days = Math.floor(total / 86400);
    return `${days ? `${clockNumber.format(days)}일 ` : ''}${clockTime(total)}`;
}
