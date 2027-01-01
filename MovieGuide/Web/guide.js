'use strict';
// Keep authentication and playback inside the server's own Jellyfin Web session.
// Never persist a token, put it in a URL, or issue a command to a different device.
const embedded = typeof integration !== 'undefined' ? integration : null;
const surface = embedded ? embedded.root : document;
const $ = selector => surface.querySelector(selector);
function endpoint(path) {
    if (!embedded) return path;
    const url = new URL(window.ApiClient.getUrl('MovieGuide/' + path), location.href);
    if (url.origin !== location.origin) throw Error('Unexpected Movie Guide origin');
    return url.href;
}
const frame = $('iframe');
const grid = $('#schedule');
// Load the complete lineup once. SVGs stay in image elements, outside the page DOM.
const artwork = fetch(endpoint('stations.json'), {redirect: 'error'}).then(r => r.json()).then(rows => new Map(
    rows.map(({name, svg}) => [name.toLowerCase(), 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)])
)).catch(() => new Map());
let marks = new Map();
const minute = 60000;
const clock = new Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit'});
const time = ms => clock.format(ms);
let owner, selected, offset, nextLoad = 0, loading = false, playing = false, joining = false;
const now = () => performance.now() + offset;
const live = slot => slot.StartMs <= now() && now() < slot.EndMs;

function localClient() {
    try {
        const client = embedded ? window.ApiClient : frame.contentWindow.ApiClient;
        if (client && client.getCurrentUserId() && client.accessToken() &&
            new URL(client.getUrl('MovieGuide/Status'), location.href).origin === location.origin)
            return client;
    } catch { /* Jellyfin Web is loading or has navigated to another origin. */ }
}

function el(tag, parent, cls, text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
}

function describe() {
    if (!selected) return;
    const {channel, slot} = selected;
    $('#station').textContent = channel.Number + '  /  ' + channel.Name;
    $('h2').textContent = slot.Name;
    $('#when').textContent = time(slot.StartMs) + ' – ' + time(slot.EndMs) + '   ·   ' +
        (live(slot) ? Math.ceil((slot.EndMs - now()) / minute) + ' min left' : 'Upcoming');
    $('#about').textContent = slot.Overview || '';
    $('#watch').disabled = joining || !live(slot);
    $('#watch').textContent = joining ? 'Joining…' : live(slot) ? '▶   Join live' : 'Starts ' + time(slot.StartMs);
}

function choose(channel, slot, button) {
    if (selected) selected.button.classList.remove('chosen');
    selected = {channel, slot, button};
    button.classList.add('chosen');
    describe();
}

function render(channels) {
    const previous = selected;
    const focused = grid.contains(surface.activeElement);
    const left = grid.scrollLeft, top = grid.scrollTop;
    grid.textContent = '';
    selected = null;
    $('#details').hidden = $('nav').hidden = !channels.length;
    $('#notice').textContent = channels.length ? '' : 'No matching movies. Check your library access and channel rules.';
    if (!channels.length) return;
    const unit = 5 / minute;
    const start = Math.floor(now() / (30 * minute)) * 30 * minute;
    const width = 12 * 60 * minute * unit;
    const axis = el('div', grid, 'row axis');
    el('div', axis, 'label', 'Local time');
    const ruler = el('div', axis, 'track');
    ruler.style.width = width + 'px';
    for (let i = 0; i < 24; ++i) {
        const tick = el('div', ruler, 'tick', time(start + i * 30 * minute));
        tick.style.left = i * 150 + 'px';
    }
    let pick;
    for (const channel of channels) {
        const row = el('div', grid, 'row');
        const label = el('div', row, 'label');
        const mark = marks.get(channel.Name.toLowerCase());
        if (mark) {
            const logo = el('img', label, 'station-logo');
            logo.alt = '';
            logo.src = mark;
        }
        const info = el('div', label, 'channel-info');
        el('b', info, 'channel-number', String(channel.Number));
        el('span', info, 'channel-name', channel.Name);
        const track = el('div', row, 'track');
        track.style.width = width + 'px';
        for (const slot of [...(channel.Previous || []), ...channel.Programs]) {
            if (slot.EndMs <= start || (slot.StartMs - start) * unit >= width) continue;
            const x = Math.max(0, (slot.StartMs - start) * unit);
            const button = el('button', track, live(slot) ? 'slot live' : 'slot', slot.Name);
            button.style.left = x + 'px';
            button.style.width = Math.max(2, Math.min(width, (slot.EndMs - start) * unit) - x - 4) + 'px';
            button.title = channel.Name + ' · ' + slot.Name + ' · ' + time(slot.StartMs) + ' – ' + time(slot.EndMs);
            button.setAttribute('aria-label', button.title);
            el('small', button, '', (live(slot) ? '● Now   ·   ' : '') + time(slot.StartMs));
            if (slot.EndMs <= now()) {
                button.disabled = true;
                button.style.opacity = '0.58';
                continue;
            }
            button.onfocus = () => choose(channel, slot, button);
            button.onclick = () => {
                choose(channel, slot, button);
                if (live(slot)) join();
            };
            if (!pick || (previous && channel.Number === previous.channel.Number &&
                (slot.StartMs === previous.slot.StartMs || live(slot)))) pick = [channel, slot, button];
            if (live(slot)) nextLoad = Math.min(nextLoad, slot.EndMs - offset);
        }
    }
    if (pick) {
        choose(...pick);
        if (focused || (embedded && embedded.tv && embedded.dialog.open && embedded.focusGrid)) {
            selected.button.focus({preventScroll: true});
            if (embedded) embedded.focusGrid = false;
        }
    }
    grid.scrollTo(left, top);
}

// Jellyfin Web resolves each command's IDs as a set. Enqueue a repeated
// airing in the next command so the player's queue matches the schedule.
function batch(programs, limit) {
    const ids = [];
    for (const {Id} of programs) {
        if (ids.length === limit || ids.includes(Id)) break;
        ids.push(Id);
    }
    return ids;
}

// Jellyfin Web 12.4 includes the actual queue in its playback-start and
// playlist-change reports. Observe those calls only for the tuned frame,
// forwarding them unchanged. Missing reports disable refill, never playback.
function observeQueue(client, signal, report) {
    for (const key of ['reportPlaybackStart', 'reportPlaybackProgress', 'reportPlaybackStopped']) {
        const original = client[key];
        if (typeof original !== 'function') return false;
        const own = Object.prototype.hasOwnProperty.call(client, key);
        function observed(data, ...args) {
            if (!signal.aborted) {
                try { report(key, data); } catch { leaveChannel(); }
            }
            return original.call(this, data, ...args);
        }
        try { client[key] = observed; } catch { return false; }
        signal.addEventListener('abort', () => {
            if (client[key] !== observed) return;
            if (own) client[key] = original;
            else delete client[key];
        });
    }
    return true;
}

function trackQueue(initial, lost, ready, allowDirect = false) {
    let queue = [], index = 0, active, expected, stopped, drained;
    const matches = (actual, ids) => actual.length === ids.length &&
        actual.every((q, i) => q.Id === ids[i] && q.PlaylistItemId &&
            (!queue[i] || q.PlaylistItemId === queue[i].PlaylistItemId)) &&
        new Set(actual.map(q => q.PlaylistItemId)).size === actual.length;

    function report(kind, data) {
        if (!data) return lost();
        const incoming = data.NowPlayingQueue;
        if (kind === 'reportPlaybackStart') {
            // Jellyfin 12.4 can report DirectPlay with an empty play ID. Only the
            // integrated tab can use this mode. Its live session and every queue
            // entry still have to match, and a drained queue can never restart.
            const direct = allowDirect && data.PlayMethod === 'DirectPlay' && data.PlaySessionId === '';
            if (active || drained || expected || (!data.PlaySessionId && !direct) || !Array.isArray(incoming) ||
                !matches(incoming, queue.length ? queue.map(q => q.Id) : initial)) return lost();
            // Web Next stops one player and starts another without firing
            // ended. Match the exact later entry in the acknowledged queue.
            const at = incoming.findIndex(q => q.PlaylistItemId === data.PlaylistItemId);
            if (at < 0 || incoming[at].Id !== data.ItemId ||
                (stopped ? at <= index || (!!stopped.play && stopped.play === data.PlaySessionId) : at !== index)) return lost();
            index = at;
            queue = incoming.map(({Id, PlaylistItemId}) => ({Id, PlaylistItemId}));
            active = {play: data.PlaySessionId, entry: data.PlaylistItemId, id: data.ItemId};
            stopped = undefined;
            ready();
            return;
        }
        if (!active) return;
        if (data.PlaySessionId !== active.play || data.PlaylistItemId !== active.entry ||
            data.ItemId !== active.id) return lost();
        if (kind === 'reportPlaybackStopped') {
            stopped = active;
            active = undefined;
            if (expected) lost();
            return;
        }
        if (!incoming) return;
        if (!Array.isArray(incoming)) return lost();
        if (matches(incoming, queue.map(q => q.Id))) return;
        // An HTTP success only means a command was submitted. Adopt a refill
        // only after Web reports the same prefix and exactly the requested tail.
        if (!expected || !matches(incoming, expected)) return lost();
        queue = incoming.map(({Id, PlaylistItemId}) => ({Id, PlaylistItemId}));
        expected = undefined;
    }
    return {
        report,
        ended() {
            if ((!active && !stopped) || expected) return lost();
            // Only a real media ended event, never a Stop report by itself,
            // permits a pending request to bridge an empty queue.
            if (++index === queue.length) {
                if (!(active || stopped).play) return lost();
                drained = active || stopped;
            }
            active = undefined;
            stopped = undefined;
            return true;
        },
        exhausted() { return !!drained; },
        upcoming() { return active && queue[index + 1] && queue[index + 1].Id; },
        candidate() { return !expected && queue.length - index <= 3 ? active || drained : undefined; },
        tail() { return queue.length ? queue[queue.length - 1].Id : undefined; },
        expect(next) { expected = queue.map(q => q.Id).concat(next); },
        awaiting() { return !!expected; }
    };
}

let tuned;
function leaveChannel() {
    if (tuned) tuned.abort();
    tuned = undefined;
}

// Listen to this tab's player only. Repeated playing events after a seek
// must never enqueue the same batch twice, or restart a stopped player.
function follow(client, session, channel, ids, launchURL) {
    leaveChannel();
    tuned = new AbortController();
    const {signal} = tuned;
    const current = () => !signal.aborted && client === localClient() && client.getCurrentUserId() === owner;
    const doc = embedded ? document : frame.contentDocument;
    const ident = el('div', embedded ? surface : document.body, 'ident', channel.Name);
    const mark = marks.get(channel.Name.toLowerCase());
    if (mark) {
        const image = new Image();
        image.src = mark;
        image.alt = channel.Name;
        ident.textContent = '';
        ident.appendChild(image);
    }
    const maskControls = embedded && (embedded.tv || !!window.NativeShell);
    let timer, poll;
    function reveal() {
        clearTimeout(timer);
        clearInterval(poll);
        ident.hidden = true;
    }
    // MPV reports Start before Jellyfin Desktop mounts the video page. Its
    // bottom bar then fades out for several frames after the hidden class
    // appears. Wait for that transition to finish, including on queue changes.
    function coverControls() {
        tune();
        const started = performance.now();
        let seen = false;
        poll = setInterval(() => {
            const elapsed = performance.now() - started;
            const bar = doc.querySelector('.videoOsdBottom-maincontrols');
            const visible = bar && bar.offsetHeight && getComputedStyle(bar).opacity !== '0';
            if (bar && location.hash.startsWith('#/video')) seen = true;
            if (!visible && elapsed >= (seen ? 1200 : 5000)) reveal();
        }, 100);
    }
    function tune() {
        reveal();
        ident.hidden = false;
        timer = setTimeout(reveal, 8000);
    }
    signal.addEventListener('abort', () => { reveal(); ident.remove(); });
    tune();
    const lost = () => { if (!signal.aborted) leaveChannel(); };
    let video, lastRequest, acknowledgement;
    const state = trackQueue(ids, lost, () => {
        clearTimeout(acknowledgement);
        // Desktop MPV reports playback to Jellyfin without an HTML video element.
        if (maskControls) coverControls();
        else if (embedded) reveal();
        if (embedded || (video && !video.paused)) refill();
    }, !!embedded);
    const preview = embedded && embedded.preview(client, channel, signal);
    if (!observeQueue(client, signal, (kind, data) => {
        // A successful command alone does not mean the movie started.
        if (launchURL && embedded && embedded.tv && kind === 'reportPlaybackStart') {
            if (data && data.ItemId === ids[0] && current()) embedded.returnURL = launchURL;
            launchURL = null;
        }
        state.report(kind, data);
        if (signal.aborted || !embedded) return;
        if (kind === 'reportPlaybackStopped') {
            if (maskControls) reveal();
            // Permit a normal MPV handoff, then detach on a manual stop.
            clearTimeout(acknowledgement);
            acknowledgement = setTimeout(lost, 30000);
        }
        preview.report(kind, data, state.upcoming());
    })) return lost();
    signal.addEventListener('abort', () => clearTimeout(acknowledgement));
    acknowledgement = setTimeout(lost, 30000);
    // A user action while the final film is over cancels any delayed restart.
    // Chromium 68 ignores the signal option on DOM event listeners.
    function listen(type, handler) {
        doc.addEventListener(type, handler, true);
        signal.addEventListener('abort', () => doc.removeEventListener(type, handler, true));
    }
    const cancelDelayed = () => { if (state.exhausted()) lost(); };
    for (const event of ['pointerdown', 'keydown']) {
        if (maskControls) listen(event, reveal);
        listen(event, cancelDelayed);
    }
    listen('ended', e => {
        if (e.target !== video) return;
        video = undefined;
        if (!state.ended()) return;
        tune();
        if (state.exhausted()) {
            clearTimeout(acknowledgement);
            acknowledgement = setTimeout(lost, 15000);
            refill();
        }
    });
    listen('playing', e => {
        if (e.target.tagName !== 'VIDEO') return;
        if (state.exhausted() || (video && video !== e.target && !video.paused)) return lost();
        video = e.target;
        if (!maskControls) reveal();
        refill();
    });

    async function refill() {
        const ticket = state.candidate();
        if (!ticket || ticket === lastRequest || !current()) return;
        lastRequest = ticket;
        const valid = () => current() && state.candidate() === ticket;
        try {
            const response = await fetch(endpoint('Next?number=' + channel.Number + '&after=' + encodeURIComponent(state.tail())), {
                headers: {Authorization: 'MediaBrowser Token="' + client.accessToken() + '"'},
                signal, redirect: 'error'
            });
            if (!response.ok || !valid()) return;
            const row = (await response.json()).Channels[0];
            if (row.Number !== channel.Number || row.Name !== channel.Name || !valid()) return;
            const next = batch(row.Programs, 8);
            if (!next.length) return;
            for (const delay of [650, 1500, 3000]) {
                await new Promise(resolve => setTimeout(resolve, delay));
                if (!valid()) return;
                const sessions = await client.getSessions({deviceId: client.deviceId()});
                const mine = sessions.find(s => s.Id === session.Id && s.DeviceId === session.DeviceId && s.UserId === owner);
                if (!valid() || !mine) return;
                if (state.exhausted()) {
                    // PlayLast cannot wake an empty Web queue. Only hand off
                    // after this exact session has acknowledged it is idle.
                    if (mine.NowPlayingItem) {
                        if (mine.PlaylistItemId !== ticket.entry || mine.NowPlayingItem.Id !== ticket.id) return lost();
                        continue;
                    }
                    follow(client, mine, channel, next);
                    await client.sendPlayCommand(session.Id, {
                        ItemIds: next.join(','), PlayCommand: 'PlayNow', StartPositionTicks: 0
                    });
                    return;
                }
                if (!embedded && (!video || video.paused)) return;
                if (!mine.NowPlayingItem || mine.NowPlayingItem.Id !== ticket.id || mine.PlaylistItemId !== ticket.entry) continue;
                if (preview) preview.add(row.Programs);
                state.expect(next);
                acknowledgement = setTimeout(() => { if (state.awaiting()) lost(); }, 10000);
                await client.sendPlayCommand(session.Id, {ItemIds: next.join(','), PlayCommand: 'PlayLast'});
                break;
            }
        } catch { if (state.awaiting()) lost(); }
    }
}

async function join() {
    if (joining || !selected || !live(selected.slot) || (embedded && !embedded.dialog.open)) return;
    const {channel, slot} = selected;
    const client = localClient();
    if (!client || owner !== client.getCurrentUserId()) return;
    const account = owner;
    joining = true;
    describe();
    try {
        const device = client.deviceId();
        const sessions = await client.getSessions({deviceId: device});
        const mine = sessions.find(s => s.DeviceId === device && s.UserId === owner);
        if (!mine || owner !== account || !selected || selected.slot !== slot || client !== localClient() || client.getCurrentUserId() !== owner || !live(slot) ||
            (embedded && !embedded.dialog.open)) throw Error();
        // Jellyfin Web owns the queue and naturally cancels it on Stop. The offset
        // applies only to the current movie, never to the following features.
        const ids = batch(channel.Programs.slice(channel.Programs.indexOf(slot)), 3);
        follow(client, mine, channel, ids, location.href);
        await client.sendPlayCommand(mine.Id, {ItemIds: ids.join(','), PlayCommand: 'PlayNow',
            StartPositionTicks: Math.floor((now() - slot.StartMs) * 10000)});
        if (embedded) {
            embedded.dialog.close();
            return;
        }
        collapse();
        playing = true;
        $('main').hidden = true;
        $('#back').hidden = false;
        if (frame) frame.inert = false;
        frame.focus();
    } catch {
        leaveChannel();
        $('#notice').textContent = 'Could not join this movie. Check playback permissions and your Jellyfin Web connection.';
    } finally {
        joining = false;
        describe();
    }
}

async function update() {
    if (playing || joining || loading || document.hidden || (embedded && !embedded.dialog.open)) return;
    const client = localClient();
    const user = client && client.getCurrentUserId();
    if (owner !== user) {
        owner = user;
        if (frame) frame.inert = false;
        $('main').hidden = true;
        render([]);
        nextLoad = 0;
    }
    if (!user) return;
    if (performance.now() >= nextLoad) {
        loading = true;
        try {
            const response = await fetch(endpoint('Schedule'), {headers: {
                Authorization: 'MediaBrowser Token="' + client.accessToken() + '"'
            }, redirect: 'error'});
            if (!response.ok) throw Error();
            const data = await response.json();
            marks = await artwork;
            if (localClient() !== client || client.getCurrentUserId() !== user || owner !== user) return;
            offset = data.NowMs - performance.now();
            nextLoad = performance.now() + 5 * minute;
            $('main').hidden = false;
            render(data.Channels);
        } catch {
            if (owner !== user) return;
            render([]);
            $('#notice').textContent = 'Guide unavailable. Retrying in 15 seconds…';
            nextLoad = performance.now() + 15000;
        } finally {
            loading = false;
        }
        if (frame) frame.inert = true;
        $('main').hidden = false;
    }
    if (offset !== undefined) $('#clock').textContent = time(now());
    describe();
}

// Keep the schedule usable on phones that cannot fullscreen a web page.
// Never exit a fullscreen session that was already active before the guide.
const expand = $('#expand');
let expanded = false, ownsScreen = false;
function setExpanded(value) {
    expanded = value;
    $('main').classList.toggle('expanded', value);
    expand.title = value ? 'Exit fullscreen guide' : 'Fullscreen guide';
    expand.setAttribute('aria-label', expand.title);
    expand.setAttribute('aria-pressed', String(value));
}
function collapse() {
    if (!expanded) return;
    setExpanded(false);
    if (ownsScreen && document.fullscreenElement === document.documentElement)
        document.exitFullscreen().catch(() => {});
    ownsScreen = false;
}
expand.onclick = async () => {
    if (expanded) return collapse();
    setExpanded(true);
    if ((embedded && embedded.tv) || !document.fullscreenEnabled || document.fullscreenElement) return;
    try {
        await document.documentElement.requestFullscreen();
        ownsScreen = document.fullscreenElement === document.documentElement;
        if (!expanded && ownsScreen) {
            ownsScreen = false;
            await document.exitFullscreen();
        }
    } catch { /* The expanded grid also works in a normal window. */ }
};
document.addEventListener('fullscreenchange', () => {
    if (ownsScreen && document.fullscreenElement !== document.documentElement) collapse();
});
if (embedded) embedded.dialog.addEventListener('close', collapse);
$('#watch').onclick = join;
$('#now').onclick = () => {
    grid.scrollLeft = 0;
    const target = (selected && selected.button.parentNode.querySelector('.live')) || grid.querySelector('.live');
    if (target) target.focus();
};
$('#earlier').onclick = () => grid.scrollBy(-300, 0);
$('#later').onclick = () => grid.scrollBy(300, 0);
if (embedded) {
    embedded.open = () => {
        embedded.returnURL = null;
        embedded.focusGrid = true;
        nextLoad = 0;
        update();
    };
    embedded.returnFromVideo = () => {
        const destination = embedded.returnURL;
        embedded.returnURL = null;
        const client = localClient();
        if (!destination || destination !== location.href || !client || client.getCurrentUserId() !== owner) return;
        leaveChannel();
        embedded.dialog.showModal();
        embedded.open();
    };
    embedded.clear = () => {
        embedded.returnURL = null;
        leaveChannel();
        owner = undefined;
        selected = undefined;
        grid.textContent = '';
        $('main').hidden = true;
        $('#details').hidden = true;
        nextLoad = 0;
    };
} else $('#back').onclick = () => {
    leaveChannel();
    $('#back').hidden = true;
    frame.onload = () => {
        frame.onload = null;
        playing = false;
        nextLoad = 0;
        update();
    };
    // Unload the player so returning to the guide never leaves a hidden stream.
    frame.src = '../web/index.html';
};
document.addEventListener('visibilitychange', () => { nextLoad = 0; update(); });
if (embedded) {
    let refresh;
    embedded.dialog.addEventListener('close', () => clearInterval(refresh));
    const open = embedded.open;
    embedded.open = () => {
        clearInterval(refresh);
        refresh = setInterval(update, 1000);
        open();
    };
} else setInterval(update, 1000);
