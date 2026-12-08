// The human check (Cloudflare Turnstile), shown only when the server asks for it: when this
// address is making many timers, when the whole site is under unusual load, or when the request
// does not look like it came from a browser. Cloudflare's script loads only then.
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading;

function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    loading ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SCRIPT;
        script.async = true;
        script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('unavailable')));
        script.onerror = () => {
            loading = undefined;
            script.remove();
            reject(new Error('unavailable'));
        };
        document.head.append(script);
    });
    return loading;
}

// Resolves with a one-time answer, or rejects with 'cancelled' / 'unavailable'.
export async function askHuman(siteKey, action, failed = false) {
    const dialog = document.getElementById('captcha-dialog');
    const box = document.getElementById('captcha-widget');
    const feedback = document.getElementById('captcha-feedback');
    const cancel = document.getElementById('cancel-captcha-btn');
    feedback.textContent = failed ? '확인하지 못했습니다. 다시 시도해 주세요.' : '';
    box.replaceChildren();
    const opener = document.activeElement;
    dialog.showModal();

    let widget;
    try {
        const turnstile = await loadTurnstile();
        return await new Promise((resolve, reject) => {
            const finish = (fn, value) => {
                dialog.removeEventListener('close', onClose);
                cancel.onclick = null;
                fn(value);
            };
            const onClose = () => finish(reject, new Error('cancelled'));
            dialog.addEventListener('close', onClose);
            cancel.onclick = () => dialog.close();
            widget = turnstile.render(box, {
                sitekey: siteKey,
                action,
                language: 'ko',
                theme: document.body.classList.contains('dark-mode') ? 'dark' : 'light',
                callback: token => finish(resolve, token),
                'error-callback': () => {
                    feedback.textContent = '확인 도구를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
                    return true;
                },
                'expired-callback': () => {
                    feedback.textContent = '시간이 지났습니다. 다시 확인해 주세요.';
                    turnstile.reset(widget);
                }
            });
        });
    } catch (error) {
        throw error.message === 'cancelled' ? error : new Error('unavailable');
    } finally {
        if (widget !== undefined) window.turnstile?.remove(widget);
        if (dialog.open) dialog.close();
        if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    }
}
