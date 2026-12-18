// Tooltips for icon buttons: on mouse or pencil hover, and on keyboard focus.
import { el, setText } from '../lib/dom.js';

export function setActionLabel(buttonId, labelId, label) {
    setText(el(labelId), label);
    const button = el(buttonId);
    if (button.dataset.tooltip !== label) {
        button.dataset.tooltip = label;
        if (tooltipTrigger === button) showTooltip(button, el('action-tooltip').dataset.visible);
    }
}

let tooltipTrigger;

function showTooltip(button, source) {
    const tooltip = el('action-tooltip');
    tooltipTrigger = button;
    setText(tooltip, button.dataset.tooltip);
    const bounds = button.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    let left = Math.max(8, Math.min(bounds.right - width, document.documentElement.clientWidth - width - 8));
    let top = Math.max(8, bounds.bottom + height + 8 <= innerHeight ? bounds.bottom + 6 : bounds.top - height - 6);
    // Stacked buttons (the help/theme pair): above or below would land on the neighbour.
    if (button.dataset.tooltipSide === 'start' && bounds.left - width - 8 >= 8) {
        left = bounds.left - width - 8;
        top = bounds.top + (bounds.height - height) / 2;
    }
    Object.assign(tooltip.style, { left: `${left}px`, top: `${top}px` });
    tooltip.dataset.visible = source;
}

export function hideTooltip() {
    tooltipTrigger = undefined;
    delete el('action-tooltip').dataset.visible;
}

export function initTooltips() {
    for (const button of document.querySelectorAll('[data-tooltip]')) {
        button.addEventListener('pointerenter', event => {
            // A mouse, or a pencil hovering over an iPad (not one touching it).
            if (event.pointerType === 'mouse' || (event.pointerType === 'pen' && event.buttons === 0)) showTooltip(button, 'hover');
        });
        button.addEventListener('pointerleave', () => {
            if (tooltipTrigger === button && !button.matches(':focus-visible')) hideTooltip();
        });
        button.addEventListener('focus', () => {
            if (button.matches(':focus-visible')) showTooltip(button, 'focus');
        });
        button.addEventListener('blur', () => {
            if (tooltipTrigger === button) hideTooltip();
        });
    }
    window.addEventListener('resize', hideTooltip);
    // Scrolling moves the button away from its tooltip: a keyboard-focus tooltip follows it (focus
    // itself can scroll the page), a hover tooltip goes.
    document.addEventListener('scroll', () => {
        const trigger = tooltipTrigger;
        if (trigger && el('action-tooltip').dataset.visible === 'focus' && trigger.matches(':focus-visible')) showTooltip(trigger, 'focus');
        else hideTooltip();
    }, { capture: true, passive: true });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && tooltipTrigger) hideTooltip();
    });
}
