'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const I = require(path.join(ROOT, 'src', 'shared', 'i18n.js'));
const UTIL_SOURCE = fs.readFileSync(
    path.join(ROOT, 'src', 'wps-addon', 'js', 'util.js'), 'utf8');
const CLIENT_SOURCE = fs.readFileSync(
    path.join(ROOT, 'src', 'wps-addon', 'js', 'zotero.js'), 'utf8');

function loadUtil(behavior, config) {
    const requests = [];
    let attempts = 0;
    class FakeXHR {
        constructor() {
            this.status = 0;
            this.responseText = '';
            this.headers = {};
            this.listeners = {};
        }
        open(method, url, async) {
            this.method = method;
            this.url = url;
            this.async = async;
        }
        setRequestHeader(name, value) {
            this.headers[name] = value;
        }
        addEventListener(name, fn) {
            this.listeners[name] = fn;
        }
        send(body) {
            attempts++;
            requests.push({ url: this.url, method: this.method, body });
            behavior(this, attempts);
        }
    }
    const window = {
        ZoteroWPSI18n: I,
        ZOTERO_WPS_CONFIG: Object.assign({
            port: 23119,
            token: 'test-token',
            locale: 'en-US'
        }, config || {})
    };
    const context = vm.createContext({
        window,
        console,
        XMLHttpRequest: FakeXHR,
        setTimeout,
        clearTimeout
    });
    vm.runInContext(UTIL_SOURCE, context, { filename: 'util.js' });
    return {
        U: window.ZoteroWPSUtil,
        requests,
        attempts: () => attempts
    };
}

function reply(xhr, status, body) {
    xhr.status = status;
    xhr.responseText = body == null ? '' : JSON.stringify(body);
}

test('postJSON retries idempotent requests a bounded number of times', () => {
    const { U, attempts } = loadUtil((xhr, n) => {
        if (n < 3) {
            throw new Error('connection refused');
        }
        reply(xhr, 200, { ok: true });
    });
    const response = U.postJSON('http://127.0.0.1:23119/wps/ping', {}, {
        sync: true,
        retries: 2
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.equal(attempts(), 3);

    const capped = loadUtil((xhr, n) => {
        if (n < 10) {
            throw new Error('still down');
        }
        reply(xhr, 200, { ok: true });
    });
    assert.throws(() => capped.U.postJSON(
        'http://127.0.0.1:23119/wps/status', {}, { sync: true, retries: 99 }),
        error => error.isNetworkError && error.code === 'connection');
    assert.equal(capped.attempts(), 4, 'retries are capped at three');
});

test('postJSON classifies transport, timeout, and HTTP status failures', () => {
    const zero = loadUtil(xhr => {
        xhr.status = 0;
        xhr.responseText = '';
    });
    assert.throws(() => zero.U.postJSON('http://127.0.0.1:23119/wps/ping', {}),
        error => error.isNetworkError && !error.isTimeout
            && error.code === 'connection');

    const timeout = loadUtil(() => {
        const error = new Error('The operation timed out');
        error.name = 'TimeoutError';
        throw error;
    });
    assert.throws(() => timeout.U.postJSON('http://127.0.0.1:23119/wps/ping', {}),
        error => error.isNetworkError && error.isTimeout
            && error.code === 'timeout');

    const status = loadUtil((xhr, n) => {
        const code = [403, 503, 504, 409, 500, 200][n - 1];
        reply(xhr, code, { ok: code === 200 });
    });
    const expected = ['invalid-token', 'busy', 'transaction-reset',
        'conflict', 'http-error', undefined];
    for (const type of expected) {
        const response = status.U.postJSON('http://127.0.0.1:23119/test', {});
        assert.equal(response.errorType, type);
    }
    assert.equal(status.U.isIdempotentPath('/wps/ping?x=1'), true);
    assert.equal(status.U.isIdempotentPath('/wps/status'), true);
    assert.equal(status.U.isIdempotentPath('/wps/execCommand'), false);
    assert.equal(status.U.isIdempotentPath('/wps/respond'), false);
});

test('ensureBridgePort invalidates stale cached ports and reports no listener', () => {
    let available = 23120;
    const { U } = loadUtil(xhr => {
        if (available && xhr.url.indexOf(':' + available + '/') >= 0) {
            reply(xhr, 200, { ok: true, name: 'zotero-wps' });
            return;
        }
        throw new Error('connection refused');
    }, { port: 23119 });

    assert.equal(U.ensureBridgePort(false), 23120);
    assert.equal(U.ensureBridgePort(false), 23120);

    available = 0;
    assert.equal(U.ensureBridgePort(false), 0);
    assert.equal(U.getURLBase(), 'http://127.0.0.1:23119');

    available = 23125;
    assert.equal(U.ensureBridgePort(false), 23125,
        'the old stale port must not survive invalidation');
});

function loadClient(utilOverrides) {
    const attempts = [];
    let state = { fail: true, port: 23119 };
    const U = Object.assign({
        getURLBase: () => 'http://127.0.0.1:' + state.port,
        getConfig: () => ({ token: 'token' }),
        ensureBridgePort: () => state.port,
        isIdempotentPath: value => ['/wps/ping', '/wps/status'].includes(value),
        postJSON: (url, payload, options) => {
            attempts.push(url);
            if (state.fail) {
                const error = new Error('down');
                error.isNetworkError = true;
                error.code = 'connection';
                throw error;
            }
            return { status: 200, json: { ok: true }, text: '{"ok":true}' };
        },
        getActiveDocument: () => ({}),
        t: key => key,
        debug: () => {}
    }, utilOverrides || {});
    const window = {
        ZoteroWPSUtil: U,
        ZoteroWPSProtocol: {},
        ZoteroWPSDoc: { begin() {}, cleanup() {}, end() {} }
    };
    vm.runInNewContext(CLIENT_SOURCE, { window, console }, { filename: 'zotero.js' });
    const client = new window.ZoteroWPSClient.Client('doc-1');
    return { client, attempts, state };
}

test('transactional requests are not replayed on the same port', () => {
    const { client, attempts } = loadClient();
    assert.throws(() => client.request('/wps/execCommand', { command: 'refresh' }),
        error => error.isNetworkError);
    assert.equal(attempts.length, 1);

    const idempotent = loadClient();
    assert.throws(() => idempotent.client.request('/wps/status', {}),
        error => error.isNetworkError);
    assert.equal(idempotent.attempts.length, 2,
        'idempotent endpoint retries once');
});

test('transactional requests may retry only after Zotero moves port', () => {
    let calls = 0;
    const { client, attempts, state } = loadClient({
        ensureBridgePort: () => {
            state.port = 23131;
            return 23131;
        }
    });
    state.fail = true;
    const originalPost = client.request.bind(client);
    let first = true;
    const originalRequest = client._request;
    client._request = function (path, payload) {
        calls++;
        if (first) {
            first = false;
            state.fail = true;
            return originalRequest.call(this, path, payload);
        }
        state.fail = false;
        return originalRequest.call(this, path, payload);
    };
    const response = originalPost('/wps/execCommand', { command: 'refresh' });
    assert.equal(response.status, 200);
    assert.equal(calls, 2);
    assert.deepEqual(attempts, [
        'http://127.0.0.1:23119/wps/execCommand',
        'http://127.0.0.1:23131/wps/execCommand'
    ]);
});

test('ping retries idempotently with bounded attempts', () => {
    const { client, attempts, state } = loadClient();
    assert.throws(() => client.ping(), error => error.isNetworkError);
    assert.equal(attempts.length, 3, 'ping tries at most three times');
    assert.ok(attempts.every(url => url.endsWith('/wps/ping')));
});

test('transact classifies 504 transaction resets and other HTTP failures', () => {
    const cases = [
        { status: 504, key: 'wps.error.transactionReset', code: 'transaction-reset' },
        { status: 503, key: 'wps.error.busyOtherDoc', code: 'busy' },
        { status: 403, key: 'wps.error.invalidToken', code: 'invalid-token' }
    ];
    for (const item of cases) {
        const { client } = loadClient();
        client.request = () => ({
            status: item.status,
            text: 'failure',
            errorType: null
        });
        assert.throws(() => client.transact('refresh'), error => {
            assert.equal(error.message, item.key);
            assert.equal(error.code, item.code);
            return true;
        });
    }

    const { client } = loadClient();
    client.request = () => ({
        status: 500,
        text: 'boom',
        errorType: 'http-error'
    });
    assert.throws(() => client.transact('refresh'), error => {
        assert.equal(error.code, 'http-error');
        assert.match(error.message, /wps\.error\.http/);
        return true;
    });
});
