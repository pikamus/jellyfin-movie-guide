// Installed next to Jellyfin Web's index.html. Keep the host's player, session and router.
(() => {
    'use strict';
    // LG hosts Web in contentFrame. Exclude the standalone guide's player.
    const lg = /web[o0]s/i.test(navigator.userAgent);
    if (window !== window.top && (!lg || /\/MovieGuide\/(?:index\.html)?$/i.test(
        document.referrer.split(/[?#]/)[0]))) return;
    if (document.getElementById('movieGuideHost')) return;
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
    style.textContent = '#movieGuideButton{display:inline-flex;align-items:center;gap:.45em;white-space:nowrap;cursor:pointer;color:inherit;background:none;border:0;border-radius:.5em;font:inherit;font-weight:500;padding:.55em .7em;line-height:1.5;-webkit-app-region:no-drag}#movieGuideButton.tvGuide{margin:0 .35em;font-size:.88em}#movieGuideButton.tvGuide svg{margin-right:.35em}#movieGuideButton:hover,#movieGuideButton:focus{background:#ffffff20;color:#61d7ff}#movieGuideButton.compact span{display:none}';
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

    function isTV() {
        return lg || document.documentElement.classList.contains('layout-tv');
    }
    function mount() {
        const sheet = document.createElement('style');
        sheet.textContent = /* GUIDE_CSS */ + '\n:host{font:16px system-ui,sans-serif} dialog{background:#0a101c;color:#f7fbff;border:none;padding:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0} dialog::backdrop{background:#0a101c} .ident{z-index:2147483646} aside{position:fixed;right:4vw;bottom:15vh;pointer-events:none;z-index:2147483645;background:#101927f5;color:white;padding:12px;border-radius:12px;box-shadow:0 4px 24px #0008;max-width:380px;max-width:min(380px,80vw)} aside:not([hidden]){display:flex;gap:14px;align-items:center} aside img{width:64px;border-radius:5px} aside small{color:#70dcff;letter-spacing:.1em} aside strong{display:block;font-size:20px;margin-top:6px}';
        dialog.innerHTML = '' /* GUIDE_HTML */;
        root.append(sheet, dialog);
        if (isTV()) dialog.classList.add('tv');
        const close = document.createElement('button');
        close.id = 'close';
        close.textContent = 'Close';
        close.onclick = () => dialog.close();
        dialog.querySelector('header').append(close);
        // Events from a guide control must not also trigger Jellyfin's playback shortcuts.
        dialog.onkeydown = e => e.stopPropagation();
        const integration = {root, dialog, preview, tv: isTV()};
        /* GUIDE_JS */
        return integration;
    }

    // Keep the same point in time when moving between different-length films.
    let cursor, lastSlot;
    function move(key) {
        const active = root.activeElement;
        const grid = root.querySelector('#schedule');
        const live = grid.querySelector('.chosen') || grid.querySelector('.live');
        const groups = ['header', '#details', 'nav'].map(selector =>
            Array.from(root.querySelectorAll(selector + ' button')).filter(b => b.offsetWidth && !b.disabled)
        ).filter(group => group.length);
        const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
        const step = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
        function focus(target) {
            if (!target) return;
            target.focus({preventScroll: true});
            if (!target.classList.contains('slot')) return;
            const label = grid.querySelector('.axis .label').offsetWidth;
            const left = target.offsetLeft;
            const width = grid.clientWidth - label;
            if (left < grid.scrollLeft) grid.scrollLeft = left;
            else if (left + target.offsetWidth > grid.scrollLeft + width)
                grid.scrollLeft = Math.min(left, left + target.offsetWidth - width);
            const bounds = grid.getBoundingClientRect(), box = target.getBoundingClientRect();
            const top = bounds.top + grid.querySelector('.axis').offsetHeight;
            if (box.top < top) grid.scrollTop += box.top - top;
            else if (box.bottom > bounds.top + grid.clientHeight)
                grid.scrollTop += box.bottom - bounds.top - grid.clientHeight;
        }
        if (!active || !active.classList.contains('slot')) {
            const i = groups.findIndex(group => group.includes(active));
            if (i < 0) return focus(live || groups[0][0]);
            if (horizontal) return focus(groups[i][groups[i].indexOf(active) + step]);
            const group = groups[i + step];
            return focus(group ? group[Math.floor(group.length / 2)] : step > 0 && live);
        }
        if (horizontal) {
            lastSlot = null;
            const sibling = step < 0 ? active.previousElementSibling : active.nextElementSibling;
            if (sibling && !sibling.disabled) focus(sibling);
            return;
        }
        const row = active.closest('.row');
        const adjacent = step < 0 ? row.previousElementSibling : row.nextElementSibling;
        if (!adjacent) return;
        if (adjacent.classList.contains('axis')) return focus(root.querySelector('#now'));
        const slots = Array.from(adjacent.querySelectorAll('.slot:not(:disabled)'));
        if (active !== lastSlot) cursor = active.classList.contains('live') ? 0 :
            active.offsetLeft + active.offsetWidth / 2;
        const distance = b => Math.max(0, b.offsetLeft - cursor, cursor - b.offsetLeft - b.offsetWidth);
        lastSlot = slots.sort((a, b) => distance(a) - distance(b))[0];
        focus(lastSlot);
    }
    let consumed;
    addEventListener('keydown', e => {
        if (!dialog.open) {
            // The TV spatial navigator can jump over a wide text button.
            const active = document.activeElement;
            if (!isTV() || !active || !active.parentElement || active.parentElement !== button.parentElement ||
                !button.closest('.headerRight') || !button.offsetWidth) return;
            const buttons = Array.from(button.parentElement.querySelectorAll('button')).filter(b => b.offsetWidth && !b.disabled);
            const index = buttons.indexOf(button);
            const left = buttons[index - 1], right = buttons[index + 1];
            let target;
            if (e.key === 'ArrowRight' || e.keyCode === 39)
                target = active === left ? button : active === button ? right : null;
            if (e.key === 'ArrowLeft' || e.keyCode === 37)
                target = active === right ? button : active === button ? left : null;
            if (target && target.offsetWidth) {
                e.preventDefault();
                e.stopImmediatePropagation();
                target.focus();
            }
            return;
        }
        if (!mounted || !mounted.tv) return;
        const key = ({13:'Enter', 37:'ArrowLeft', 38:'ArrowUp', 39:'ArrowRight', 40:'ArrowDown',
            461:'Back', 27:'Back', 8:'Back'})[e.keyCode] || e.key;
        if (!['Enter','Back','GoBack','BrowserBack','Escape','Backspace','ArrowLeft','ArrowRight',
            'ArrowUp','ArrowDown'].includes(key)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        consumed = e.keyCode;
        if (key.startsWith('Arrow')) move(key);
        else if (!e.repeat && key === 'Enter') {
            const target = root.activeElement;
            if (target && target.tagName === 'BUTTON') target.click();
        } else if (!e.repeat) dialog.close();
    }, true);
    addEventListener('keyup', e => {
        if (consumed !== e.keyCode) return;
        consumed = undefined;
        e.preventDefault();
        e.stopImmediatePropagation();
    }, true);
    dialog.addEventListener('close', () => {
        lastSlot = null;
        if (isTV() && button.isConnected && !location.hash.startsWith('#/video')) button.focus();
    });
    button.onclick = () => {
        if (!user || window.ApiClient !== client || client.getCurrentUserId() !== user) return;
        if (!mounted) mounted = mount();
        dialog.showModal();
        mounted.open();
    };
    function place() {
        pending = false;
        if (!user) return;
        const toolbar = document.querySelector('header .MuiToolbar-root');
        const tab = toolbar && toolbar.querySelector('a[href^="#/home?tab="]');
        const tabs = tab && tab.parentElement;
        const search = toolbar && toolbar.querySelector('a[href="#/search"]') || document.querySelector('.headerRight .headerSearchButton');
        const wide = tabs && tabs.offsetWidth && innerWidth >= 900;
        const target = wide ? tabs : search && search.parentElement;
        if (!target) { button.remove(); return; }
        if (button.parentElement !== target) {
            button.className = wide ? tabs.querySelector('a[href^="#/home?tab="]').className : '';
            if (wide) tabs.querySelector('a[href^="#/home?tab="]').after(button);
            else target.insertBefore(button, search);
        }
        button.classList.toggle('compact', !wide && !isTV());
        button.classList.toggle('tvGuide', isTV());
    }
    function schedule() {
        if (!pending && user) { pending = true; setTimeout(place, 50); }
    }
    function session() {
        const next = window.ApiClient;
        let id;
        try {
            if (next && next.accessToken() && new URL(next.getUrl('MovieGuide/Status'), location.href).origin === location.origin)
                id = next.getCurrentUserId();
        } catch { /* The server is being changed. */ }
        if (user === id && client === next) return;
        if (dialog.open) dialog.close();
        if (mounted) mounted.clear();
        button.remove();
        user = id;
        client = next;
        schedule();
    }
    const observer = new MutationObserver(records => {
        if (!button.isConnected || records.some(r => r.target.closest && r.target.closest('header'))) schedule();
    });
    observer.observe(document.body, {childList: true, subtree: true});
    addEventListener('resize', schedule);
    // Jellyfin owns Back during playback, including closing player menus.
    // Return only when its router actually leaves video for the launch page.
    addEventListener('hashchange', event => {
        if (dialog.open) dialog.close();
        session();
        schedule();
        if (!mounted || !mounted.tv || location.hash.startsWith('#/video')) return;
        if (new URL(event.oldURL).hash.startsWith('#/video')) mounted.returnFromVideo();
        else mounted.returnURL = null;
    });
    addEventListener('pageshow', session);
    setInterval(session, 1500);
    session();
})();
