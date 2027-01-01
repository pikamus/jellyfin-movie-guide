// Installed next to Jellyfin Web's index.html. Keep the host's player, session and router.
(() => {
    'use strict';
    if (window !== window.top || document.getElementById('movieGuideHost')) return;
    const host = document.createElement('div');
    host.id = 'movieGuideHost';
    document.body.append(host);
    const root = host.attachShadow({mode: 'open'});
    const button = document.createElement('button');
    button.id = 'movieGuideButton';
    button.type = 'button';
    button.title = 'Movie Guide';
    button.setAttribute('aria-label', 'Movie Guide');
    button.setAttribute('aria-haspopup', 'dialog');
    button.innerHTML = '<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="4" width="20" height="15" rx="2"/><path d="M2 9h20M2 14h20M8 4v15m7-10v5m2 0v5"/></svg><span>Movie Guide</span>';
    const style = document.createElement('style');
    style.textContent = '#movieGuideButton{display:inline-flex;align-items:center;gap:.45em;white-space:nowrap;cursor:pointer;color:inherit;background:none;border:0;border-radius:.5em;font:inherit;font-weight:500;padding:.55em .7em;line-height:1.5;-webkit-app-region:no-drag}#movieGuideButton:is(:hover,:focus-visible){background:#ffffff20;color:#61d7ff}#movieGuideButton.compact span{display:none}';
    document.head.append(style);
    let user, client, mounted, pending;
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'Movie Guide');
    // MPV has no HTML video clock. Between Jellyfin progress events use its
    // last reported position and rate, never the channel's wall clock.
    function preview(api, channel, signal) {
        const programs = new Map();
        function add(rows) {
            for (const row of rows) programs.set(row.Id, row);
        }
        add(channel.Programs);
        const card = document.createElement('aside');
        card.hidden = true;
        card.innerHTML = '<img alt=""><div><small></small><strong></strong></div>';
        const poster = card.querySelector('img');
        poster.onerror = () => { poster.hidden = true; };
        root.append(card);
        let current, next, position, rate, stamp, outro, timer;
        function tick() {
            const video = document.querySelector('video');
            const seconds = video && Number.isFinite(video.duration) ? video.currentTime :
                position + rate * (performance.now() - stamp) / 1000;
            const duration = (current.EndMs - current.StartMs) / 1000;
            const left = Math.ceil(duration - seconds);
            card.hidden = !next || dialog.open || document.hidden || !location.hash.startsWith('#/video') ||
                !(left > 0 && (left <= 30 || seconds >= outro));
            if (card.hidden) return;
            if (poster.dataset.id !== next.Id) {
                poster.dataset.id = next.Id;
                poster.hidden = false;
                poster.src = api.getUrl('Items/' + encodeURIComponent(next.Id) + '/Images/Primary', {maxWidth: 144});
                card.querySelector('strong').textContent = next.Name;
            }
            card.querySelector('small').textContent = 'UP NEXT  ·  ' + Math.floor(left / 60) + ':' +
                String(left % 60).padStart(2, '0');
        }
        async function credits(item) {
            try {
                const url = new URL(api.getUrl('MediaSegments/' + encodeURIComponent(item.Id)), location.href);
                if (url.origin !== location.origin) return;
                const result = await fetch(url, {signal, redirect: 'error',
                    headers: {Authorization: 'MediaBrowser Token="' + api.accessToken() + '"'}});
                if (!result.ok) return;
                const duration = (item.EndMs - item.StartMs) * 10000;
                const marker = (await result.json()).Items.find(m => m.Type === 'Outro' &&
                    m.StartTicks > 0 && m.StartTicks < m.EndTicks && m.EndTicks >= duration * .98);
                if (marker && item === current) outro = marker.StartTicks / 1e7;
            } catch { /* No credits provider. Use the last 30 seconds. */ }
        }
        function stop() {
            clearInterval(timer);
            current = undefined;
            card.hidden = true;
        }
        signal.addEventListener('abort', () => { stop(); card.remove(); });
        function report(kind, data, nextId) {
            if (kind === 'reportPlaybackStopped') return stop();
            if (kind === 'reportPlaybackStart') {
                stop();
                current = programs.get(data.ItemId);
                if (!current) return;
                outro = Infinity;
                position = rate = 0;
                credits(current);
                timer = setInterval(tick, 1000);
            }
            if (!current) return;
            next = programs.get(nextId);
            if (Number.isFinite(data.PositionTicks)) {
                position = data.PositionTicks / 1e7;
                rate = data.IsPaused ? 0 : data.PlaybackRate || 1;
                stamp = performance.now();
            }
            tick();
        }
        return {add, report};
    }

    function mount() {
        const sheet = document.createElement('style');
        sheet.textContent = /* GUIDE_CSS */ + '\n:host{font:16px system-ui,sans-serif} dialog{background:#0a101c;color:#f7fbff;border:none;padding:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0} dialog::backdrop{background:#0a101c} #close{margin-left:1em} header{justify-content:flex-start} header time{margin-left:auto} .ident{z-index:2147483646} aside{position:fixed;right:4vw;bottom:15vh;pointer-events:none;z-index:2147483645;background:#101927f5;color:white;padding:12px;border-radius:12px;box-shadow:0 4px 24px #0008;max-width:min(380px,80vw)} aside:not([hidden]){display:flex;gap:14px;align-items:center} aside img{width:64px;border-radius:5px} aside small{color:#70dcff;letter-spacing:.1em} aside strong{display:block;font-size:20px;margin-top:6px}';
        dialog.innerHTML = '' /* GUIDE_HTML */;
        root.append(sheet, dialog);
        const close = document.createElement('button');
        close.id = 'close';
        close.textContent = 'Close';
        close.onclick = () => dialog.close();
        dialog.querySelector('header').append(close);
        // Events from a guide control must not also trigger Jellyfin's playback shortcuts.
        dialog.onkeydown = e => e.stopPropagation();
        const integration = {root, dialog, preview};
        /* GUIDE_JS */
        return integration;
    }

    button.onclick = () => {
        if (!user || window.ApiClient !== client || client.getCurrentUserId() !== user) return;
        mounted ??= mount();
        dialog.showModal();
        mounted.open();
    };
    function place() {
        pending = false;
        if (!user) return;
        const toolbar = document.querySelector('header .MuiToolbar-root');
        const tabs = toolbar?.querySelector('a[href^="#/home?tab="]')?.parentElement;
        const search = toolbar?.querySelector('a[href="#/search"]') || document.querySelector('.headerRight .headerSearchButton');
        const wide = tabs && tabs.offsetWidth && innerWidth >= 900;
        const target = wide ? tabs : search?.parentElement;
        if (!target) { button.remove(); return; }
        if (button.parentElement !== target) {
            button.className = wide ? tabs.querySelector('a[href^="#/home?tab="]').className : '';
            if (wide) tabs.querySelector('a[href^="#/home?tab="]').after(button);
            else target.insertBefore(button, search);
        }
        button.classList.toggle('compact', !wide);
    }
    function schedule() {
        if (!pending && user) { pending = true; setTimeout(place, 50); }
    }
    function session() {
        const next = window.ApiClient;
        let id;
        try {
            if (next?.accessToken() && new URL(next.getUrl('MovieGuide/Status'), location.href).origin === location.origin)
                id = next.getCurrentUserId();
        } catch { /* The server is being changed. */ }
        if (user === id && client === next) return;
        if (dialog.open) dialog.close();
        mounted?.clear();
        button.remove();
        user = id;
        client = next;
        schedule();
    }
    const observer = new MutationObserver(records => {
        if (!button.isConnected || records.some(r => r.target.closest?.('header'))) schedule();
    });
    observer.observe(document.body, {childList: true, subtree: true});
    addEventListener('resize', schedule);
    addEventListener('hashchange', () => { if (dialog.open) dialog.close(); session(); schedule(); });
    addEventListener('pageshow', session);
    setInterval(session, 1500);
    session();
})();
