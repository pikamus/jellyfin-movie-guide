const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({
    document: {querySelector: () => ({}), addEventListener() {}},
    fetch: async () => ({json: async () => []}), setInterval() {}
});
vm.runInContext(readFileSync(require.resolve('../MovieGuide/Web/guide.js'), 'utf8'), context);
const start = 'reportPlaybackStart', progress = 'reportPlaybackProgress', stop = 'reportPlaybackStopped';
const first = {Id: 'film', PlaylistItemId: 'one'};
const second = {Id: 'next', PlaylistItemId: 'two'};
const initial = {ItemId: 'film', PlaylistItemId: 'one', PlaySessionId: 'initial', NowPlayingQueue: [first, second]};

function setup() {
    const lost = new AbortController();
    const state = context.trackQueue(['film', 'next'], () => lost.abort(), () => {});
    state.report(start, initial);
    assert.ok(!lost.signal.aborted && state.candidate());
    return {state, signal: lost.signal};
}

test('same film in a replacement queue cannot receive a pending refill', () => {
    const {state, signal} = setup();
    state.report(stop, initial);
    assert.equal(state.candidate(), undefined);
    state.report(start, {...initial, PlaySessionId: 'replacement'});
    assert.ok(signal.aborted);
});

test('replacing a queue entry or losing playback identity revokes ownership', () => {
    for (const change of [{NowPlayingQueue: [first, {...second, PlaylistItemId: 'other'}]},
        {PlaySessionId: 'new'}, {PlaylistItemId: undefined}, {NowPlayingQueue: [first]}]) {
        const {state, signal} = setup();
        state.report(progress, {...initial, ...change});
        assert.ok(signal.aborted);
    }
});

test('only an acknowledged append advances the tail; repeats need distinct entries', () => {
    const {state, signal} = setup();
    state.expect(['film']);
    assert.equal(state.tail(), 'next');
    assert.equal(state.candidate(), undefined);
    const queue = [first, second, {...first, PlaylistItemId: 'three'}];
    state.report(progress, {...initial, NowPlayingQueue: queue});
    assert.equal(state.tail(), 'film');
    state.ended();
    state.report(start, {ItemId: 'next', PlaylistItemId: 'two', PlaySessionId: 'new', NowPlayingQueue: queue});
    assert.equal(state.candidate().entry, 'two');
    assert.equal(signal.aborted, false);
});

test('an unconfirmed command cannot authorize another refill', () => {
    const {state, signal} = setup();
    state.expect(['film']);
    state.ended();
    assert.ok(signal.aborted);
});

test('Web Next can advance without DOM ended, including repeated titles', () => {
    const {state, signal} = setup();
    state.expect(['film']);
    const queue = [first, second, {...first, PlaylistItemId: 'three'}];
    state.report(progress, {...initial, NowPlayingQueue: queue});
    state.report(stop, initial);
    state.report(start, {...initial, PlaylistItemId: 'three', PlaySessionId: 'later', NowPlayingQueue: queue});
    assert.equal(signal.aborted, false);
    assert.equal(state.candidate().entry, 'three');
});

test('only the naturally exhausted tail keeps a pending continuation', () => {
    const single = {...initial, NowPlayingQueue: [first]};
    const state = context.trackQueue(['film'], () => assert.fail('unexpected loss'), () => {});
    state.report(start, single);
    const ticket = state.candidate();
    state.report(stop, single);
    assert.equal(state.candidate(), undefined);
    state.ended();
    assert.equal(state.candidate(), ticket);
    assert.ok(state.exhausted());
});

test('starting a replacement while the old queue is drained cancels continuation', () => {
    const single = {...initial, NowPlayingQueue: [first]};
    const lost = new AbortController();
    const state = context.trackQueue(['film'], () => lost.abort(), () => {});
    state.report(start, single);
    state.ended();
    state.report(start, {...single, PlaySessionId: 'replacement'});
    assert.ok(lost.signal.aborted);
});

test('direct play with an empty session ID requires a matching entry and may never restart a drained queue', () => {
    const lost = new AbortController();
    const direct = {...initial, PlayMethod: 'DirectPlay', PlaySessionId: '', NowPlayingQueue: [first]};
    const state = context.trackQueue(['film'], () => lost.abort(), () => {}, true);
    state.report(start, direct);
    assert.equal(state.candidate()?.entry, 'one');
    state.report(stop, direct);
    state.ended();
    assert.equal(state.candidate(), undefined);
    assert.ok(lost.signal.aborted);
});

test('a replacement direct-play queue revokes the refill even at the same index', () => {
    const lost = new AbortController();
    const state = context.trackQueue(['film','next'], () => lost.abort(), () => {}, true);
    const direct = {...initial, PlayMethod: 'DirectPlay', PlaySessionId: ''};
    state.report(start, direct);
    assert.equal(state.candidate()?.entry, 'one');
    state.report(stop, direct);
    state.report(start, direct);
    assert.ok(lost.signal.aborted);
});
