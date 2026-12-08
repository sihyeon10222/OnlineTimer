// Date and time fields (date, AM/PM, hour, minute, second) read and filled as one value.
import { isDateTime } from '../../shared/timer-model.js';
import { el } from './dom.js';
import { pad } from './format.js';

export function dateFromFields(prefix) {
    const date = el(`${prefix}-date`).value;
    const hour = el(`${prefix}-hour`).valueAsNumber;
    const minute = el(`${prefix}-minute`).value === '' ? 0 : el(`${prefix}-minute`).valueAsNumber;
    const second = el(`${prefix}-second`).value === '' ? 0 : el(`${prefix}-second`).valueAsNumber;
    if (!date || !Number.isInteger(hour) || hour < 1 || hour > 12
        || !Number.isInteger(minute) || minute < 0 || minute > 59
        || !Number.isInteger(second) || second < 0 || second > 59) {
        throw new Error('invalidDate');
    }
    const hours = hour % 12 + (el(`${prefix}-ampm`).value === 'PM' ? 12 : 0);
    const input = `${date}T${pad(hours)}:${pad(minute)}:${pad(second)}`;
    const parsed = new Date(input);
    if (!isDateTime(parsed.getTime()) || parsed.getHours() !== hours || parsed.getMinutes() !== minute) {
        throw new Error('invalidDate');
    }
    return parsed.getTime();
}

export function nextWholeHour(timestamp) {
    const date = new Date(timestamp);
    date.setHours(date.getHours() + 1, 0, 0, 0);
    if (date.getMinutes() !== 0) {
        // A daylight-saving transition can skip the beginning of a local hour.
        date.setHours(date.getHours() + 1, 0, 0, 0);
    }
    return date.getTime();
}

export function fillDate(prefix, timestamp) {
    const date = new Date(timestamp);
    const hours = date.getHours();
    el(`${prefix}-date`).value = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    el(`${prefix}-ampm`).value = hours >= 12 ? 'PM' : 'AM';
    el(`${prefix}-hour`).value = hours % 12 || 12;
    el(`${prefix}-minute`).value = pad(date.getMinutes());
    el(`${prefix}-second`).value = pad(date.getSeconds());
}
