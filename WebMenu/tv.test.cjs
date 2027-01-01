// Optional browser test. With playwright-core and Chrome installed:
// python WebMenu/install.py --build menu.js && node WebMenu/tv.test.cjs menu.js
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {test} = require('node:test');

test('LG frame supports remote navigation and restores header focus', async t => {
    const browser = await chromium.launch({channel: 'chrome'});
    t.after(() => browser.close());
    const page = await browser.newPage({
        viewport: {width: 1920, height: 1080},
        userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68.0.3440.106 Safari/537.36 WebAppManager'
    });
    page.setDefaultTimeout(3000);
    await page.route('http://fixture/**', route => route.fulfill({
        contentType: 'text/html',
        body: route.request().url().endsWith('/app') ?
            '<iframe id="contentFrame" width="1900" height="1060" src="/web/index.html"></iframe>' :
            '<html class="layout-tv"><div class="headerRight"><button id="sync">SyncPlay</button>' +
            '<button hidden>Cast</button><button class="headerSearchButton">Search</button></div></html>'
    }));
    await page.goto('http://fixture/app');
    const frame = page.frames()[1];
    await frame.evaluate(() => {
        // The CX engine lacks replaceChildren. Changing the UA alone leaves
        // modern Chromium DOM methods available and hides this regression.
        delete Element.prototype.replaceChildren;
        window.ApiClient = {getUrl: path => '/' + path, getCurrentUserId: () => 1, accessToken: () => 'fixture'};
        const session = {Id: 'session', UserId: 1, DeviceId: 'TV'};
        Object.assign(window.ApiClient, {
            deviceId: () => 'TV',
            getSessions: async () => [session],
            reportPlaybackStart() {}, reportPlaybackProgress() {}, reportPlaybackStopped() {},
            async sendPlayCommand(_, command) {
                const queue = command.ItemIds.split(',').map((Id, i) => ({Id, PlaylistItemId: String(i)}));
                this.reportPlaybackStart({ItemId: queue[0].Id, PlaylistItemId: '0',
                    PlaySessionId: 'guide', NowPlayingQueue: queue});
                history.pushState({}, '', '#/video');
            }
        });
        const now = Date.now();
        const channels = Array.from({length: 22}, (_, i) => ({
            Name: 'Channel ' + i, Number: i + 1,
            Programs: [
                {Id: 'film' + i, Name: 'Film', StartMs: now - 600000, EndMs: now + 3600000},
                {Id: 'later' + i, Name: 'Later', StartMs: now + 3600000, EndMs: now + 28800000}
            ]
        }));
        window.fetch = async path => ({ok: true, json: async () =>
            path.includes('stations') ? [] : {NowMs: now, Channels: channels}});
    });
    await frame.addScriptTag({path: process.argv[2]});
    await frame.locator('#movieGuideButton').waitFor();
    await frame.locator('#sync').focus();
    const press = key => page.keyboard.press(key);
    await press('ArrowRight');
    await press('Enter');
    await frame.locator('.slot.live').first().waitFor();
    assert.equal(await frame.locator('.slot.live').count(), 22);
    await frame.locator('#details h2').waitFor();
    // Check the schedule from a 1080p TV viewing distance.
    const size = selector => frame.locator(selector).first().evaluate(el =>
        parseFloat(getComputedStyle(el).fontSize));
    assert.ok(await size('.slot.live') >= 27);
    assert.ok(await size('.slot.live small') >= 20);
    assert.ok(await size('.channel-name') >= 21);
    assert.ok(await size('.tick') >= 20);
    assert.ok(await frame.locator('.slot.live').first().evaluate(el => el.scrollHeight <= el.clientHeight));
    await page.locator('#contentFrame').evaluate(el => {
        el.width = 1280;
        el.height = 720;
    });
    assert.equal(await size('.slot.live'), 23);
    assert.ok(await frame.locator('.slot.live').first().evaluate(el => el.scrollHeight <= el.clientHeight));
    const position = () => frame.evaluate(() => {
        const root = document.querySelector('#movieGuideHost').shadowRoot;
        return [...root.querySelectorAll('.slot')].indexOf(root.activeElement);
    });
    assert.equal(await position(), 0);
    await press('ArrowRight');
    assert.equal(await position(), 1);
    await press('ArrowDown');
    assert.equal(await position(), 3);
    await press('ArrowLeft');
    await press('ArrowUp');
    assert.equal(await position(), 0);
    const schedule = frame.locator('#schedule');
    await press('ArrowRight');
    for (let i = 0; i < 21; i++) await press('ArrowDown');
    assert.equal(await position(), 43);
    assert.ok(await schedule.evaluate(el => el.scrollTop > 0 && el.scrollLeft > 0));
    assert.equal(await schedule.evaluate(el => getComputedStyle(el, '::-webkit-scrollbar').display), 'none');
    await press('ArrowLeft');
    await press('Enter');
    await frame.waitForURL('**#/video');
    await frame.locator('dialog').waitFor({state: 'hidden'});
    await frame.evaluate(() => history.back());
    await frame.locator('dialog').waitFor();
    await frame.locator('.slot.live:focus').waitFor();
    assert.equal(await position(), 42);
    assert.ok(await schedule.evaluate(el => el.scrollTop > 0));
    await frame.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', {keyCode: 461})));
    await frame.locator('dialog').waitFor({state: 'hidden'});
    await frame.locator('#movieGuideButton:focus').waitFor();
    // Back from a subsequent ordinary movie must not reopen the guide.
    await frame.evaluate(() => history.pushState({}, '', '#/video'));
    await frame.evaluate(() => new Promise(resolve => {
        addEventListener('hashchange', () => setTimeout(resolve, 100), {once: true});
        history.back();
    }));
    assert.ok(await frame.locator('dialog').isHidden());
});
