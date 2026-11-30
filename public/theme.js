// Pick the theme before the first paint so a dark device never sees a white flash.
// Kept as a file (not inline) so the Content-Security-Policy can forbid inline scripts.
(function () {
    var picked;
    try { picked = sessionStorage.getItem('theme'); } catch (error) { /* storage blocked */ }
    var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark-mode', dark);
})();
