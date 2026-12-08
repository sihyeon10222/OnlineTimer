// Date fields: a readable trigger ("내일 · 12월 1일 (월)") that opens a month calendar.
// The real <input type="date"> stays in the DOM (visually hidden) and keeps the value,
// so existing code that reads or writes `.value` is unchanged.

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const dayLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
const fullLabel = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const pad = value => String(value).padStart(2, '0');
const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parse = value => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
const startOfToday = () => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

function relative(date) {
    const days = Math.round((date - startOfToday()) / 86400000);
    return days === 0 ? '오늘' : days === 1 ? '내일' : days === 2 ? '모레' : '';
}

function triggerText(value) {
    const date = parse(value);
    if (!date) return '날짜 선택';
    const near = relative(date);
    // "12. 1. (월)" style from Intl, tidied to "12월 1일 (월)".
    const text = dayLabel.format(date).replace(/\s*\((.)\)/, ' ($1)');
    return near ? `${near} · ${text}` : text;
}

function setupCalendar(input) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'date-trigger';
    trigger.id = `${input.id}-trigger`;
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-calendar"/></svg><span></span>';
    const triggerLabel = trigger.querySelector('span');

    const popover = document.createElement('div');
    popover.className = 'calendar';
    popover.id = `${input.id}-calendar`;
    popover.popover = 'auto';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '날짜 선택');
    popover.innerHTML = `
        <div class="calendar-head">
            <button type="button" class="icon-btn calendar-nav" data-step="-1" aria-label="이전 달">
                <svg class="icon" aria-hidden="true"><use href="#icon-back"/></svg>
            </button>
            <p class="calendar-title" aria-live="polite"></p>
            <button type="button" class="icon-btn calendar-nav" data-step="1" aria-label="다음 달">
                <svg class="icon calendar-next" aria-hidden="true"><use href="#icon-back"/></svg>
            </button>
        </div>
        <div class="calendar-weekdays" aria-hidden="true">${WEEKDAYS.map(day => `<span>${day}</span>`).join('')}</div>
        <div class="calendar-viewport"><div class="calendar-grid" role="grid"></div></div>
        <div class="calendar-quick">
            <button type="button" class="calendar-chip" data-offset="0">오늘</button>
            <button type="button" class="calendar-chip" data-offset="1">내일</button>
            <button type="button" class="calendar-chip" data-offset="7">일주일 뒤</button>
        </div>`;
    trigger.setAttribute('aria-controls', popover.id);

    input.classList.add('date-native');
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.after(trigger, popover);

    const title = popover.querySelector('.calendar-title');
    const grid = popover.querySelector('.calendar-grid');
    let month = startOfToday();
    let focusDate = startOfToday();

    function sync() {
        triggerLabel.textContent = triggerText(input.value);
        const date = parse(input.value);
        trigger.setAttribute('aria-label', `날짜: ${date ? fullLabel.format(date) : '선택 안 함'}. 바꾸려면 누르세요.`);
    }

    // lib/date-fields.js writes `.value` directly; keep the trigger label in step with it.
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(input, 'value', {
        configurable: true,
        get() { return native.get.call(this); },
        set(value) { native.set.call(this, value); sync(); }
    });
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);

    function render(direction = 0) {
        const today = startOfToday();
        const selected = parse(input.value);
        const first = new Date(month.getFullYear(), month.getMonth(), 1);
        const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        title.textContent = `${month.getFullYear()}년 ${month.getMonth() + 1}월`;
        popover.querySelector('[data-step="-1"]').disabled =
            month.getFullYear() === today.getFullYear() && month.getMonth() <= today.getMonth();

        const cells = [];
        for (let blank = 0; blank < first.getDay(); blank += 1) cells.push('<span class="calendar-blank"></span>');
        for (let day = 1; day <= days; day += 1) {
            const date = new Date(month.getFullYear(), month.getMonth(), day);
            const value = iso(date);
            const classes = ['calendar-day'];
            if (+date === +today) classes.push('is-today');
            if (date.getDay() === 0) classes.push('is-sunday');
            const isSelected = selected && +date === +selected;
            const focus = +date === +focusDate;
            cells.push(`<button type="button" role="gridcell" class="${classes.join(' ')}" data-value="${value}"
                aria-selected="${Boolean(isSelected)}" aria-label="${fullLabel.format(date)}${+date === +today ? ', 오늘' : ''}"
                tabindex="${focus ? 0 : -1}" ${date < today ? 'disabled' : ''}>${day}</button>`);
        }
        grid.innerHTML = cells.join('');
        if (direction && !reducedMotion.matches) {
            grid.animate([
                { transform: `translateX(${direction * 2.5}rem)`, opacity: 0 },
                { transform: 'none', opacity: 1 }
            ], { duration: 420, easing: getComputedStyle(popover).getPropertyValue('--ease-spring').trim() || 'ease-out' });
        }
    }

    function focusDay(date, direction = 0) {
        const today = startOfToday();
        focusDate = date < today ? today : date;
        if (focusDate.getMonth() !== month.getMonth() || focusDate.getFullYear() !== month.getFullYear()) {
            const step = Math.sign(focusDate - month) || direction;
            month = new Date(focusDate.getFullYear(), focusDate.getMonth(), 1);
            render(step);
        } else {
            render();
        }
        grid.querySelector(`[data-value="${iso(focusDate)}"]`)?.focus();
    }

    function choose(value) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        popover.hidePopover();
        trigger.focus({ preventScroll: true });
        if (!reducedMotion.matches) {
            triggerLabel.animate([{ transform: 'translateY(.35em)', opacity: 0 }, { transform: 'none', opacity: 1 }],
                { duration: 360, easing: getComputedStyle(trigger).getPropertyValue('--ease-bounce').trim() || 'ease-out' });
        }
    }

    function place() {
        const rect = trigger.getBoundingClientRect();
        const width = popover.offsetWidth;
        const height = popover.offsetHeight;
        const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), innerWidth - width - 8);
        const below = rect.bottom + 8;
        const top = below + height > innerHeight - 8 && rect.top - height - 8 > 8 ? rect.top - height - 8 : below;
        popover.style.left = `${left}px`;
        popover.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
        popover.style.transformOrigin = top < rect.top ? 'bottom center' : 'top center';
    }

    trigger.addEventListener('click', () => {
        const selected = parse(input.value) ?? startOfToday();
        focusDate = selected;
        month = new Date(selected.getFullYear(), selected.getMonth(), 1);
        render();
        popover.showPopover();
        place();
        grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    });

    popover.addEventListener('click', event => {
        const day = event.target.closest('.calendar-day');
        if (day && !day.disabled) return choose(day.dataset.value);
        const nav = event.target.closest('.calendar-nav');
        if (nav) {
            const step = Number(nav.dataset.step);
            month = new Date(month.getFullYear(), month.getMonth() + step, 1);
            focusDate = new Date(month.getFullYear(), month.getMonth(), Math.min(focusDate.getDate(), 28));
            if (focusDate < startOfToday()) focusDate = startOfToday();
            return render(step);
        }
        const chip = event.target.closest('.calendar-chip');
        if (chip) choose(iso(addDays(startOfToday(), Number(chip.dataset.offset))));
    });

    grid.addEventListener('keydown', event => {
        const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (event.key in moves) {
            event.preventDefault();
            focusDay(addDays(focusDate, moves[event.key]), Math.sign(moves[event.key]));
        } else if (event.key === 'PageUp' || event.key === 'PageDown') {
            event.preventDefault();
            const step = event.key === 'PageUp' ? -1 : 1;
            focusDay(new Date(focusDate.getFullYear(), focusDate.getMonth() + step, focusDate.getDate()), step);
        }
    });

    popover.addEventListener('toggle', event => {
        trigger.setAttribute('aria-expanded', event.newState === 'open');
    });
    addEventListener('resize', () => { if (popover.matches(':popover-open')) place(); });

    sync();
}

for (const input of document.querySelectorAll('input[type="date"][data-calendar]')) setupCalendar(input);
