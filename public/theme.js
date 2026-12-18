// Runs before the first paint. Kept as a file (not inline) so the Content-Security-Policy can
// forbid inline scripts.
(function () {
    // Pick the theme now so a dark device never sees a white flash.
    var picked;
    try { picked = sessionStorage.getItem('theme'); } catch (error) { /* storage blocked */ }
    var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark-mode', dark);

    // A server timer's address, or a saved list with server timers in it, needs the Convex client
    // (which the page otherwise loads later) and its backend at once: fetch the client alongside
    // the page's own script and open the connection now. The build names both (config/vite.config.js).
    var client = document.querySelector('meta[name="convex-client"]');
    var origin = document.querySelector('meta[name="convex-origin"]');
    var needed = location.hash.indexOf('#/live/') === 0 || location.hash.indexOf('#s/') === 0 || /^\/s\//.test(location.pathname);
    try {
        needed = needed || /"id"/.test(localStorage.getItem('liveTimers') || '') || /"id"/.test(localStorage.getItem('viewedTimers') || '');
    } catch (error) { /* storage blocked: nothing saved to refresh */ }
    function hint(rel, href, crossOrigin) {
        var link = document.createElement('link');
        link.rel = rel;
        link.href = href;
        if (crossOrigin) link.crossOrigin = '';
        document.head.appendChild(link);
    }
    if (needed && origin) hint('preconnect', origin.content, true);
    if (needed && client) hint('modulepreload', client.content, false);
})();
