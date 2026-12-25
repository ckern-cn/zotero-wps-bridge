'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const I = require(path.join(ROOT, 'src', 'shared', 'i18n.js'));
const PLUGIN_SRC = fs.readFileSync(
    path.join(ROOT, 'src', 'zotero-plugin', 'content', 'zotero-wps.js'), 'utf8');
const OFFICIAL_URL = 'https://zw.ckern.cn/updates.json';

function makeElement(tag) {
    return {
        tagName: tag,
        id: '',
        style: { cssText: '' },
        attributes: {},
        children: [],
        listeners: {},
        parentNode: null,
        textContent: '',
        setAttribute(name, value) {
            this.attributes[name] = String(value);
            if (name === 'id') {
                this.id = String(value);
            }
        },
        getAttribute(name) {
            return this.attributes[name];
        },
        removeAttribute(name) {
            delete this.attributes[name];
        },
        appendChild(child) {
            this.children.push(child);
            child.parentNode = this;
            return child;
        },
        removeChild(child) {
            const index = this.children.indexOf(child);
            if (index >= 0) {
                this.children.splice(index, 1);
            }
            child.parentNode = null;
            return child;
        },
        addEventListener(type, listener) {
            if (!this.listeners[type]) {
                this.listeners[type] = [];
            }
            this.listeners[type].push(listener);
        },
        dispatch(type) {
            for (const listener of this.listeners[type] || []) {
                listener({ preventDefault() {} });
            }
        }
    };
}

function makeDocument() {
    const doc = {
        children: [],
        documentElement: {
            children: [],
            appendChild(child) {
                this.children.push(child);
                child.parentNode = this;
                return child;
            },
            removeChild(child) {
                const index = this.children.indexOf(child);
                if (index >= 0) {
                    this.children.splice(index, 1);
                }
                child.parentNode = null;
                return child;
            }
        }
    };
    doc.createElementNS = (namespace, tag) => makeElement(tag);
    doc.getElementById = function (id) {
        const find = function (node) {
            if (!node || !node.children) {
                return null;
            }
            for (const child of node.children) {
                if (child.id === id) {
                    return child;
                }
                const nested = find(child);
                if (nested) {
                    return nested;
                }
            }
            return null;
        };
        return find(doc.documentElement);
    };
    return doc;
}

function allText(node) {
    let result = node.textContent || '';
    for (const child of node.children || []) {
        result += '\n' + allText(child);
    }
    return result;
}

function findButton(node, label) {
    if (node.tagName === 'button' && node.textContent === label) {
        return node;
    }
    for (const child of node.children || []) {
        const found = findButton(child, label);
        if (found) {
            return found;
        }
    }
    return null;
}

function makePrefs(initial) {
    const data = Object.assign({}, initial || {});
    return {
        data,
        get(key) {
            return data[key];
        },
        set(key, value) {
            data[key] = value;
        },
        clear(key) {
            delete data[key];
        }
    };
}

function manifest(version, link) {
    return {
        responseText: JSON.stringify({
            addons: {
                'zotero-wps@wps-zotero': {
                    updates: [{
                        version,
                        update_link: link
                            || 'https://zw.ckern.cn/downloads/zotero-wps-bridge-' + version + '.xpi'
                    }]
                }
            }
        })
    };
}

function loadPlugin(globals) {
    const context = vm.createContext(Object.assign({
        console,
        setTimeout,
        clearTimeout,
        URL
    }, globals || {}));
    vm.runInContext(PLUGIN_SRC, context, { filename: 'zotero-wps.js' });
    return context.ZoteroWPS;
}

function setup(initialPrefs, options = {}) {
    const prefs = makePrefs(initialPrefs);
    const requests = [];
    const launched = [];
    const doc = makeDocument();
    const win = { document: doc };
    const locale = options.locale || 'zh-CN';
    const zotero = {
        logError: () => {},
        locale,
        Prefs: prefs,
        HTTP: {
            request: async function (method, url, requestOptions) {
                requests.push({ method, url, options: requestOptions });
                if (options.request) {
                    return options.request(method, url, requestOptions);
                }
                throw new Error('offline');
            }
        },
        getMainWindow: options.getMainWindow || (() => win),
        launchURL: url => launched.push(url)
    };
    const globals = Object.assign({ Zotero: zotero }, options.globals || {});
    const plugin = loadPlugin(globals);
    plugin.i18n = I;
    plugin.localeOverride = locale;
    plugin.translator = I.createTranslator(locale, 'en-US');
    return { plugin, prefs, requests, launched, doc, win };
}

test('startup auto-check uses only the official manifest and prompts once', async () => {
    const { plugin, prefs, requests, doc } = setup({}, {
        request: async () => manifest('0.3.3')
    });

    const info = await plugin.autoCheckForUpdates();
    assert.equal(info.latest, '0.3.3');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].url, OFFICIAL_URL);
    assert.equal(requests[0].options.timeout, 8000);
    assert.equal(requests[0].options.headers['Cache-Control'], 'no-cache');
    assert.equal(prefs.data['zotero-wps.updateLatest'], '0.3.3');
    assert.match(prefs.data['zotero-wps.updateUrl'], /^https:\/\/zw\.ckern\.cn\//);
    assert.ok(prefs.data['zotero-wps.updateLastCheck'] > 0);
    assert.equal(prefs.data['zotero-wps.updateNotifiedVersion'], '0.3.3');

    const notice = doc.getElementById('zotero-wps-update-notification');
    assert.ok(notice, 'non-modal update notice should be inserted');
    assert.match(allText(notice), /Zotero WPS Bridge 有新版本/);
    assert.match(allText(notice), /发现 0\.3\.3（当前 0\.3\.2）/);
    assert.ok(findButton(notice, '查看更新'));
    assert.ok(findButton(notice, '稍后'));

    plugin.closeUpdateNotification();
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);
    const second = await plugin.autoCheckForUpdates();
    assert.equal(second.latest, '0.3.3');
    assert.equal(requests.length, 1, '24-hour throttle must skip the request');
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null,
        'the same version must not prompt twice');
});

test('automatic update failures stay silent and retry after six hours', async () => {
    let mode = 'fail';
    const { plugin, prefs, requests, doc } = setup({}, {
        request: async () => {
            if (mode === 'fail') {
                throw new Error('network unavailable');
            }
            return manifest('0.3.3');
        }
    });

    assert.equal(await plugin.autoCheckForUpdates(), null);
    assert.equal(prefs.data['zotero-wps.updateLastCheck'], undefined,
        'a failed check must not count as a successful 24-hour check');
    const retryAfter = prefs.data['zotero-wps.updateRetryAfter'];
    assert.ok(retryAfter > Math.floor(Date.now() / 1000) + 5 * 60 * 60);
    assert.equal(prefs.data['zotero-wps.updateLatest'], undefined);
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);
    assert.equal(requests.length, 1);

    assert.equal(await plugin.autoCheckForUpdates(), null);
    assert.equal(requests.length, 1, 'failed attempts are retried after six hours, not immediately');

    mode = 'success';
    prefs.data['zotero-wps.updateRetryAfter'] = Math.floor(Date.now() / 1000) - 1;
    const info = await plugin.autoCheckForUpdates();
    assert.equal(info.latest, '0.3.3');
    assert.equal(requests.length, 2);
    assert.ok(prefs.data['zotero-wps.updateLastCheck'] > 0);
    assert.equal(prefs.data['zotero-wps.updateRetryAfter'], 0);
    assert.ok(doc.getElementById('zotero-wps-update-notification'));

    plugin.closeUpdateNotification();
    const throttled = await plugin.autoCheckForUpdates();
    assert.equal(throttled.latest, '0.3.3');
    assert.equal(requests.length, 2, 'successful checks keep the 24-hour limit');
});

test('manual and automatic checks share one in-flight request', async () => {
    let release = null;
    const { plugin, requests } = setup({}, {
        request: async () => new Promise(resolve => {
            release = () => resolve(manifest('0.3.3'));
        })
    });

    const autoPromise = plugin.autoCheckForUpdates();
    const manualPromise = plugin.checkForUpdates();
    assert.equal(requests.length, 1, 'only one network request should be in flight');
    release();
    const [autoInfo, manualInfo] = await Promise.all([autoPromise, manualPromise]);
    assert.equal(autoInfo.latest, '0.3.3');
    assert.equal(manualInfo.latest, '0.3.3');
    assert.equal(requests.length, 1);
    assert.equal(plugin._updateCheckPromise, null);
    plugin.closeUpdateNotification();
});

test('a pending Zotero AddonManager update suppresses the duplicate toast', async () => {
    const pending = { version: '0.3.3' };
    const { plugin, prefs, doc } = setup({}, {
        globals: {
            ChromeUtils: {
                importESModule: () => ({
                    AddonManager: {
                        getAddonByID: async () => ({ pendingUpgrade: pending })
                    }
                })
            }
        },
        request: async () => manifest('0.3.3')
    });

    const info = await plugin.autoCheckForUpdates();
    assert.equal(info.latest, '0.3.3');
    assert.equal(plugin.getUpdateState().nativePending, true);
    assert.equal(plugin.getUpdateState().nativePendingVersion, '0.3.3');
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);
    assert.equal(prefs.data['zotero-wps.updateNotifiedVersion'], '0.3.3');

    const older = setup({}, {
        globals: {
            ChromeUtils: {
                importESModule: () => ({
                    AddonManager: {
                        getAddonByID: async () => ({ pendingUpgrade: { version: '0.3.2' } })
                    }
                })
            }
        },
        request: async () => manifest('0.3.3')
    });
    await older.plugin.autoCheckForUpdates();
    assert.equal(older.plugin.getUpdateState().nativePending, false);
    assert.ok(older.doc.getElementById('zotero-wps-update-notification'));
    older.plugin.closeUpdateNotification();
});

test('update notice waits for a main window and appears on window load', () => {
    const prefs = makePrefs({});
    const doc = makeDocument();
    const win = { document: doc };
    let currentWindow = null;
    const plugin = loadPlugin({
        Zotero: {
            logError: () => {},
            Prefs: prefs,
            HTTP: { request: async () => manifest('0.3.3') },
            getMainWindow: () => currentWindow,
            launchURL: () => {}
        }
    });
    plugin.i18n = I;
    plugin.localeOverride = 'zh-CN';
    plugin.translator = I.createTranslator('zh-CN', 'en-US');
    const info = {
        current: '0.3.2',
        latest: '0.3.3',
        url: 'https://zw.ckern.cn/#download',
        newer: true
    };
    plugin.recordUpdateInfo(info);
    assert.equal(plugin.showUpdateNotification(plugin._updateInfo), false);
    assert.equal(plugin._pendingUpdateNotification, '0.3.3');
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);
    assert.equal(prefs.data['zotero-wps.updateNotifiedVersion'], undefined,
        'do not mark notified before the notice is actually shown');

    currentWindow = win;
    plugin.onMainWindowLoad(win);
    assert.ok(doc.getElementById('zotero-wps-update-notification'));
    assert.equal(plugin._pendingUpdateNotification, null);
    assert.equal(prefs.data['zotero-wps.updateNotifiedVersion'], '0.3.3');
    plugin.closeUpdateNotification();
});

test('update notice follows dark mode and exposes accessible status semantics', () => {
    const { plugin, doc } = setup({});
    const info = {
        current: '0.3.2',
        latest: '0.3.3',
        url: 'https://zw.ckern.cn/#download',
        newer: true
    };
    plugin.recordUpdateInfo(info);
    assert.equal(plugin.showUpdateNotification(info), true);
    const notice = doc.getElementById('zotero-wps-update-notification');
    assert.equal(notice.getAttribute('role'), 'status');
    assert.equal(notice.getAttribute('aria-live'), 'polite');
    assert.equal(notice.getAttribute('aria-atomic'), 'true');
    assert.match(allText(notice), /不会自动安装/);
    assert.match(notice.children[0].style.cssText + notice.children[0].getAttribute('class'),
        /zwps-toast-title/);

    const style = doc.getElementById('zotero-wps-update-style');
    assert.ok(style, 'local style block should be inserted with the notice');
    assert.match(style.textContent, /prefers-color-scheme: dark/);
    assert.match(style.textContent, /data-color-scheme="dark"/);
    assert.match(style.textContent, /:focus-visible/);
    assert.match(style.textContent, /--material-background/);
    assert.match(style.textContent, /--text-primary/);

    plugin.closeUpdateNotification();
    assert.equal(doc.getElementById('zotero-wps-update-style'), null,
        'style block should be removed with the notice');
});

test('startup schedules the update check after five seconds and shutdown clears it', async () => {
    const scheduled = [];
    const cleared = [];
    let nextId = 1;
    const fakeSetTimeout = (fn, ms) => {
        const id = nextId++;
        scheduled.push({ id, fn, ms });
        return id;
    };
    const fakeClearTimeout = id => { cleared.push(id); };
    const prefs = makePrefs({ 'zotero-wps.token': 'x'.repeat(64) });
    const requests = [];
    const endpoints = {};
    const zotero = {
        version: '11.0',
        locale: 'zh-CN',
        logError: () => {},
        Prefs: prefs,
        Utilities: { Internal: {} },
        Server: {
            Endpoints: endpoints,
            RequestHandler: function () {},
            port: 23119
        },
        HTTPIntegrationClient: {
            inProgress: false,
            deferredResponse: null,
            sendCommandPromise: Promise.resolve()
        },
        PreferencePanes: {
            register: async () => 'zotero-prefpane-zotero-wps',
            unregister: () => {}
        },
        HTTP: {
            request: async (method, url) => {
                requests.push(url);
                return manifest('0.3.3');
            }
        },
        getMainWindows: () => [],
        getMainWindow: () => null,
        launchURL: () => {}
    };
    const context = vm.createContext({
        console,
        URL,
        setTimeout: fakeSetTimeout,
        clearTimeout: fakeClearTimeout,
        Services: {
            scriptloader: {
                loadSubScript: () => { throw new Error('no i18n'); },
                loadSubScriptWithOptions: () => { throw new Error('no i18n'); }
            }
        }
    });
    context.Zotero = zotero;
    vm.runInContext(PLUGIN_SRC, context, { filename: 'zotero-wps.js' });
    const plugin = context.ZoteroWPS;
    plugin.i18n = I;
    plugin.localeOverride = 'zh-CN';
    plugin.translator = I.createTranslator('zh-CN', 'en-US');

    plugin.startup({
        id: 'zotero-wps@wps-zotero',
        version: '0.3.2',
        rootURI: 'resource://zotero-wps/'
    });
    const updateTimer = scheduled.find(item => item.ms === 5000);
    assert.ok(updateTimer, 'startup should schedule the five-second update check');
    assert.ok(scheduled.some(item => item.ms === 2500), 'install timer is scheduled');
    assert.ok(scheduled.some(item => item.ms === 1000), 'menu timer is scheduled');

    updateTimer.fn();
    assert.equal(plugin._updateTimer, null);
    await plugin.waitForInflight(1000);
    assert.deepEqual(requests, [OFFICIAL_URL]);
    assert.equal(plugin._pendingUpdateNotification, '0.3.3',
        'without a main window the notice stays pending');
    const pendingAfterFire = scheduled.find(item => item.ms === 2500);
    assert.ok(pendingAfterFire);

    await plugin.shutdown();
    assert.ok(cleared.includes(pendingAfterFire.id),
        'shutdown must clear remaining startup timers');
    assert.equal(plugin._updateTimer, null);
    assert.equal(plugin._pendingUpdateNotification, null);
});

test('shutdown before the update timer fires prevents the network request', async () => {
    const scheduled = [];
    const cleared = [];
    let nextId = 1;
    const fakeSetTimeout = (fn, ms) => {
        const id = nextId++;
        scheduled.push({ id, fn, ms });
        return id;
    };
    const fakeClearTimeout = id => { cleared.push(id); };
    const prefs = makePrefs({ 'zotero-wps.token': 'y'.repeat(64) });
    const requests = [];
    const zotero = {
        version: '11.0',
        locale: 'zh-CN',
        logError: () => {},
        Prefs: prefs,
        Utilities: { Internal: {} },
        Server: { Endpoints: {}, RequestHandler: function () {}, port: 23119 },
        HTTPIntegrationClient: {
            inProgress: false,
            deferredResponse: null,
            sendCommandPromise: Promise.resolve()
        },
        PreferencePanes: {
            register: async () => 'zotero-prefpane-zotero-wps',
            unregister: () => {}
        },
        HTTP: {
            request: async (method, url) => {
                requests.push(url);
                return manifest('0.3.3');
            }
        },
        getMainWindows: () => [],
        getMainWindow: () => null,
        launchURL: () => {}
    };
    const context = vm.createContext({
        console,
        URL,
        setTimeout: fakeSetTimeout,
        clearTimeout: fakeClearTimeout,
        Services: {
            scriptloader: {
                loadSubScript: () => { throw new Error('no i18n'); },
                loadSubScriptWithOptions: () => { throw new Error('no i18n'); }
            }
        }
    });
    context.Zotero = zotero;
    vm.runInContext(PLUGIN_SRC, context, { filename: 'zotero-wps.js' });
    const plugin = context.ZoteroWPS;
    plugin.startup({
        id: 'zotero-wps@wps-zotero',
        version: '0.3.2',
        rootURI: 'resource://zotero-wps/'
    });
    const updateTimer = scheduled.find(item => item.ms === 5000);
    assert.ok(updateTimer);
    await plugin.shutdown();
    assert.ok(cleared.includes(updateTimer.id),
        'shutdown must clear the pending five-second update timer');
    assert.equal(requests.length, 0);
});

test('automatic update check can be disabled in preferences', async () => {
    const { plugin, requests, doc } = setup({
        'zotero-wps.autoUpdateCheck': false,
        'zotero-wps.updateLastCheck': 0
    }, {
        request: async () => manifest('0.3.3')
    });

    assert.equal(await plugin.autoCheckForUpdates(), null);
    assert.equal(requests.length, 0);
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);
    assert.equal(plugin.getUpdateState().enabled, false);
});

test('ignored versions remain hidden even after the daily check', async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { plugin, prefs, requests, doc } = setup({
        'zotero-wps.updateLastCheck': nowSeconds - 25 * 60 * 60,
        'zotero-wps.updateIgnoredVersion': '0.3.3'
    }, {
        request: async () => manifest('0.3.3')
    });

    const info = await plugin.autoCheckForUpdates();
    assert.equal(info.latest, '0.3.3');
    assert.equal(requests.length, 1);
    assert.equal(prefs.data['zotero-wps.updateLatest'], '0.3.3');
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);

    const state = plugin.getUpdateState();
    assert.equal(state.newer, true);
    assert.equal(state.ignored, true);
    assert.equal(state.available, false);
});

test('manual update check falls back and rejects untrusted update links', async () => {
    const { plugin } = setup({});
    let calls = 0;
    const info = await (async () => {
        const zotero = {
            logError: () => {},
            Prefs: makePrefs({}),
            locale: 'zh-CN',
            HTTP: {
                request: async function (method, url) {
                    calls++;
                    if (url === OFFICIAL_URL) {
                        throw new Error('official source unavailable');
                    }
                    return manifest('0.3.3', 'https://evil.example/zotero.xpi');
                }
            },
            launchURL: url => launched.push(url)
        };
        const candidate = loadPlugin({ Zotero: zotero });
        candidate.i18n = I;
        candidate.localeOverride = 'zh-CN';
        candidate.translator = I.createTranslator('zh-CN', 'en-US');
        return candidate.checkForUpdates();
    })();

    assert.equal(calls, 2, 'manual check keeps Gitee as a fallback');
    assert.equal(info.latest, '0.3.3');
    assert.equal(info.url, 'https://zw.ckern.cn/#download');
    assert.doesNotMatch(info.url, /evil\.example/);

    assert.equal(plugin.sanitizeUpdateUrl('https://zw.ckern.cn/downloads/zotero-wps-bridge-0.3.3.xpi'),
        'https://zw.ckern.cn/downloads/zotero-wps-bridge-0.3.3.xpi');
    assert.equal(plugin.sanitizeUpdateUrl('https://gitee.com/ckern/zotero-wps-bridge/releases'),
        'https://gitee.com/ckern/zotero-wps-bridge/releases');
    assert.equal(plugin.sanitizeUpdateUrl('https://github.com/ckern-cn/zotero-wps-bridge/releases'),
        'https://github.com/ckern-cn/zotero-wps-bridge/releases');
    assert.equal(plugin.sanitizeUpdateUrl('http://zw.ckern.cn/downloads/x.xpi'), '');
    assert.equal(plugin.sanitizeUpdateUrl('https://zw.ckern.cn.evil.example/x.xpi'), '');
    assert.equal(plugin.sanitizeUpdateUrl('https://gitee.com/other/zotero-wps-bridge/x.xpi'), '');
    assert.equal(plugin.sanitizeUpdateUrl('javascript:alert(1)'), '');
});

test('notification opens the localized official download page and can be dismissed', () => {
    const opened = setup({}, { locale: 'en-US' });
    const info = {
        current: '0.3.2',
        latest: '0.3.3',
        url: 'https://zw.ckern.cn/downloads/zotero-wps-bridge-0.3.3.xpi',
        newer: true
    };

    opened.plugin.recordUpdateInfo(info);
    assert.equal(opened.plugin.showUpdateNotification(info), true);
    const notice = opened.doc.getElementById('zotero-wps-update-notification');
    assert.match(allText(notice), /Version 0\.3\.3 is available \(current 0\.3\.2\)/);
    findButton(notice, 'View update').dispatch('click');
    assert.deepEqual(opened.launched, ['https://zw.ckern.cn/en/#download']);
    assert.equal(opened.plugin._updateNotification, null);
    assert.equal(opened.doc.getElementById('zotero-wps-update-notification'), null);
    assert.equal(opened.plugin.showUpdateNotification(info), false,
        'the same version is not shown again');

    const later = setup({});
    later.plugin.recordUpdateInfo(info);
    assert.equal(later.plugin.showUpdateNotification(info), true);
    const laterNotice = later.doc.getElementById('zotero-wps-update-notification');
    findButton(laterNotice, '稍后').dispatch('click');
    assert.deepEqual(later.launched, []);
    assert.equal(later.plugin._updateNotification, null);

    const ignored = setup({
        'zotero-wps.updateIgnoredVersion': '0.3.3'
    });
    ignored.plugin.recordUpdateInfo(info);
    assert.equal(ignored.plugin.showUpdateNotification(info), false);
});

test('ignoring an update hides the banner state and closes the notice', () => {
    const { plugin, prefs, doc } = setup({});
    const info = {
        current: '0.3.2',
        latest: '0.3.3',
        url: 'https://zw.ckern.cn/downloads/zotero-wps-bridge-0.3.3.xpi',
        newer: true
    };
    plugin.recordUpdateInfo(info);
    assert.equal(plugin.showUpdateNotification(info), true);
    assert.ok(doc.getElementById('zotero-wps-update-notification'));
    assert.equal(plugin.getUpdateState().available, true);

    assert.equal(plugin.ignoreUpdateVersion(), true);
    assert.equal(prefs.data['zotero-wps.updateIgnoredVersion'], '0.3.3');
    assert.equal(plugin.getUpdateState().available, false);
    assert.equal(plugin.getUpdateState().ignored, true);
    assert.equal(doc.getElementById('zotero-wps-update-notification'), null);

    plugin._updateInfo = null;
    assert.equal(plugin.ignoreUpdateVersion(), false);
});

test('update check timing constants and preference pane controls are wired', () => {
    const xhtml = fs.readFileSync(
        path.join(ROOT, 'src', 'zotero-plugin', 'content', 'preferences.xhtml'), 'utf8');
    const js = fs.readFileSync(
        path.join(ROOT, 'src', 'zotero-plugin', 'content', 'preferences.js'), 'utf8');
    const css = fs.readFileSync(
        path.join(ROOT, 'src', 'zotero-plugin', 'content', 'preferences.css'), 'utf8');

    assert.match(PLUGIN_SRC, /ZOTERO_WPS_UPDATE_CHECK_DELAY = 5000/);
    assert.match(PLUGIN_SRC, /ZOTERO_WPS_UPDATE_CHECK_INTERVAL = 24 \* 60 \* 60 \* 1000/);
    assert.match(PLUGIN_SRC, /ZOTERO_WPS_UPDATE_NOTIFICATION_TIMEOUT = 10000/);

    for (const id of ['zwps-update-banner', 'zwps-update-banner-title',
        'zwps-update-banner-message', 'zwps-update-banner-hint',
        'zwps-update-view', 'zwps-update-ignore',
        'zwps-update-result', 'zwps-update-result-text',
        'zwps-update-open', 'zwps-update-copy',
        'zwps-auto-update-check', 'zwps-auto-update-check-text']) {
        assert.match(xhtml, new RegExp('id="' + id + '"'));
    }
    assert.match(js, /renderUpdateBanner\(status\.update \|\| null\)/);
    assert.match(js, /zotero-wps\.autoUpdateCheck/);
    assert.match(js, /p\.openUpdatePage\(\)/);
    assert.match(js, /p\.ignoreUpdateVersion\(\)/);
    assert.match(js, /showUpdateResult\(info\.newer \? 'available' : 'uptodate', info\)/);
    assert.match(js, /'zotero\.prefs\.linkCopied'/);
    assert.doesNotMatch(js, /T\('zotero\.prefs\.updateAvailable'/);
    assert.match(css, /\.zwps-update-banner\[hidden\]/);
    assert.match(css, /\.zwps-update-result\[hidden\]/);
    assert.match(PLUGIN_SRC, /ZOTERO_WPS_UPDATE_RETRY_DELAY = 6 \* 60 \* 60 \* 1000/);
    assert.match(PLUGIN_SRC, /_updateCheckPromise/);
    assert.match(PLUGIN_SRC, /detectNativePendingUpdate/);
    assert.match(PLUGIN_SRC, /aria-live/);
    assert.match(PLUGIN_SRC, /prefers-color-scheme: dark/);
});
