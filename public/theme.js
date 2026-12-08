// Runs before the first paint. Kept as a file (not inline) so the Content-Security-Policy can
// forbid inline scripts.
(function () {
    // Pick the theme now so a dark device never sees a white flash.
    var picked;
    try { picked = sessionStorage.getItem('theme'); } catch (error) { /* storage blocked */ }
    var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark-mode', dark);

    // A server timer's address needs the Convex client, which the page otherwise loads later:
    // fetch it now, alongside the page's own script. The build names the file (vite.config.js).
    var client = document.querySelector('meta[name="convex-client"]');
    var route = location.hash.indexOf('#/live/') === 0 || location.hash.indexOf('#s/') === 0 || /^\/s\//.test(location.pathname);
    if (client && route) {
        var link = document.createElement('link');
        link.rel = 'modulepreload';
        link.href = client.content;
        document.head.appendChild(link);
    }
})();
