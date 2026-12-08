// DOM helpers and the media queries several modules read.
export const el = id => document.getElementById(id);

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
}

export function show(id, visible) {
    el(id).classList.toggle('hidden', !visible);
}

export function motionTiming(element, duration, easing = '--ease-out') {
    const styles = getComputedStyle(element);
    const time = styles.getPropertyValue(duration).trim();
    return { duration: parseFloat(time) * (time.endsWith('ms') ? 1 : 1000), easing: styles.getPropertyValue(easing).trim() };
}

export const touchDevice = matchMedia('(pointer: coarse)');

// The easing curves are fixed tokens on :root (style.css): each is read once, when first used.
const easings = new Map();
export function easing(name) {
    if (!easings.has(name)) easings.set(name, getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'ease-out');
    return easings.get(name);
}
