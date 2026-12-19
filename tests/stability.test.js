'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const PLUGIN_SRC = fs.readFileSync(
    path.join(ROOT, 'src', 'zotero-plugin', 'content', 'zotero-wps.js'), 'utf8');

function loadPlugin(globals) {
    const context = vm.createContext(Object.assign({
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Promise,
        Set
    }, globals || {}));
    vm.runInContext(PLUGIN_SRC, context, { filename: 'zotero-wps.js' });
    return context.ZoteroWPS;
}

function responseHeaders(original) {
    return function (status, contentTypeOrHeaders, body) {
        let response = 'HTTP/1.0 ' + status + ' OK\r\n';
        if (contentTypeOrHeaders) {
            response += 'Content-Type: ' + contentTypeOrHeaders + '\r\n';
        }
        if (body) {
            response += '\r\n' + body;
        }
        else {
            response += 'Content-Length: 0\r\n\r\n';
        }
        return original ? original.apply(this, arguments) : response;
    };
}

test('patching server keeps another plugin wrapper and becomes pass-through on close', () => {
    function RequestHandler() {}
    RequestHandler.prototype._generateResponse = function () {
        return 'HTTP/1.0 200 OK\r\nContent-Length: 0\r\n\r\n';
    };
    const original = RequestHandler.prototype._generateResponse;
    const plugin = loadPlugin({
        Zotero: {
            logError: () => {},
            Server: { RequestHandler }
        }
    });

    plugin.patchServer();
    const ours = RequestHandler.prototype._generateResponse;
    const other = function () {
        return 'OTHER:' + ours.apply(this, arguments);
    };
    RequestHandler.prototype._generateResponse = other;

    plugin.unpatchServer();
    assert.equal(RequestHandler.prototype._generateResponse, other,
        'another plugin wrapper must remain installed');

    const handler = { pathname: '/wps/ping', headers: { origin: 'null' } };
    plugin._closed = true;
    const response = RequestHandler.prototype._generateResponse.call(handler, 200);
    assert.equal(response, 'OTHER:HTTP/1.0 200 OK\r\nContent-Length: 0\r\n\r\n');
    assert.doesNotMatch(response, /Access-Control-Allow-Origin/);

    // Without a third-party wrapper, restore the original function directly.
    const plugin2 = loadPlugin({
        Zotero: {
            logError: () => {},
            Server: { RequestHandler }
        }
    });
    // Recreate a clean prototype after the first scenario.
    RequestHandler.prototype._generateResponse = original;
    plugin2.patchServer();
    assert.notEqual(RequestHandler.prototype._generateResponse, original);
    plugin2.unpatchServer();
    assert.equal(RequestHandler.prototype._generateResponse, original);
});

test('shutdown waits for inflight tasks and then cleans up endpoints and globals', async () => {
    const endpoints = {};
    function RequestHandler() {}
    RequestHandler.prototype._generateResponse = responseHeaders();
    const client = {
        inProgress: false,
        deferredResponse: null,
        sendCommandPromise: Promise.resolve()
    };
    const integration = {
        currentDoc: false,
        currentWindow: false,
        currentSession: null,
        currentCommandPromise: Promise.resolve()
    };
    const zotero = {
        logError: () => {},
        Server: { Endpoints: endpoints, RequestHandler },
        HTTPIntegrationClient: client,
        Integration: integration,
        getMainWindows: () => [],
        Prefs: { get: () => undefined, set: () => {}, clear: () => {} }
    };
    const plugin = loadPlugin({ Zotero: zotero });
    zotero.ZoteroWPS = plugin;
    plugin.registerEndpoints();
    assert.equal(typeof endpoints['/wps/ping'], 'function');

    let release;
    const pending = new Promise(resolve => { release = resolve; });
    plugin.trackTask(pending);

    let settled = false;
    const shutdownPromise = plugin.shutdown();
    assert.ok(shutdownPromise && typeof shutdownPromise.then === 'function');
    shutdownPromise.then(() => { settled = true; });
    assert.equal(plugin._closed, true);
    await Promise.resolve();
    assert.equal(settled, false, 'shutdown must wait for inflight tasks');

    release();
    await shutdownPromise;
    assert.equal(settled, true);
    assert.equal(plugin._inflight.size, 0);
    assert.equal(endpoints['/wps/ping'], undefined);
    assert.equal(endpoints['/wps/execCommand'], undefined);
    assert.equal(zotero.ZoteroWPS, undefined);
    assert.equal(plugin.shutdown(), shutdownPromise,
        'repeated shutdown must return the same promise');
});

test('stale transaction callbacks cannot clear or answer a newer transaction', () => {
    const client = {
        inProgress: false,
        deferredResponse: null,
        sendCommandPromise: Promise.resolve(),
        sendResponse: function () { return 'original'; }
    };
    const plugin = loadPlugin({
        Zotero: {
            logError: () => {},
            HTTPIntegrationClient: client,
            Integration: {
                currentDoc: false,
                currentWindow: false,
                currentSession: null,
                currentCommandPromise: Promise.resolve()
            }
        }
    });
    const originalSendResponse = client.sendResponse;
    const firstCalls = [];
    const secondCalls = [];
    try {
        plugin.beginTransaction(function () { firstCalls.push([...arguments]); });
        const firstWrapper = client.sendResponse;
        const firstTxId = plugin._txId;

        plugin.beginTransaction(function () { secondCalls.push([...arguments]); return 'sent'; });
        const secondWrapper = client.sendResponse;
        const secondTxId = plugin._txId;
        assert.equal(secondTxId, firstTxId + 1);
        assert.notEqual(secondWrapper, firstWrapper);

        // A late callback from transaction 1 must not touch transaction 2.
        const staleResult = firstWrapper(200, 'application/json',
            '{"command":"Document.complete"}');
        assert.equal(staleResult, 'original');
        assert.equal(plugin._txActive, true);
        assert.equal(plugin._txId, secondTxId);
        assert.equal(firstCalls.length, 0);
        assert.equal(plugin._pendingSendResponse !== null, true);

        secondWrapper(200, 'application/json', '{"command":"Document.complete"}');
        assert.deepEqual(secondCalls.map(call => call[2]),
            ['{"command":"Document.complete"}']);
        assert.equal(plugin._txActive, false);
        assert.equal(client.sendResponse, originalSendResponse,
            'sendResponse is restored after Document.complete');
    }
    finally {
        plugin.clearTxTimer();
    }
});

test('forceReset rejects pending integration work and releases the HTTP client', async () => {
    let rejected = null;
    const client = {
        inProgress: true,
        deferredResponse: {
            reject: error => { rejected = error; }
        },
        sendCommandPromise: new Promise(() => {})
    };
    const integration = {
        currentDoc: true,
        currentWindow: false,
        currentSession: {},
        currentCommandPromise: new Promise(() => {})
    };
    const plugin = loadPlugin({
        Zotero: {
            logError: () => {},
            HTTPIntegrationClient: client,
            Integration: integration
        }
    });
    let response = null;
    plugin._txId = 7;
    plugin._txActive = true;
    plugin._heartbeatSeen = true;
    plugin._lastBeat = Date.now();
    plugin._pendingSendResponse = (status, contentType, body) => {
        response = { status, contentType, body };
    };
    plugin.startTxTimer(7);
    assert.ok(plugin._txTimer);

    plugin.forceReset('boom');

    assert.ok(rejected && typeof rejected.message === 'string');
    assert.equal(rejected.message, 'boom');
    assert.equal(client.inProgress, false);
    assert.equal(client.deferredResponse, null);
    assert.equal(plugin._txActive, false);
    assert.equal(plugin._txTimer, null);
    assert.equal(plugin._txWatch, null);
    assert.deepEqual(response, {
        status: 504,
        contentType: 'text/plain',
        body: 'boom'
    });
    assert.equal(integration.currentDoc, false);
    assert.equal(integration.currentWindow, false);
    assert.equal(integration.currentSession, null);
    await client.sendCommandPromise;
    await integration.currentCommandPromise;
});

test('bootstrap shutdown waits for uninstall and plugin cleanup', async () => {
    const bootstrap = fs.readFileSync(
        path.join(ROOT, 'src', 'zotero-plugin', 'bootstrap.js'), 'utf8');
    const calls = [];
    let finishUninstall;
    const context = vm.createContext({
        APP_SHUTDOWN: 'app-shutdown',
        ADDON_UNINSTALL: 'addon-uninstall',
        Zotero: { logError: () => {} }
    });
    vm.runInContext(bootstrap, context, { filename: 'bootstrap.js' });
    context.ZoteroWPS = {
        uninstall: () => new Promise(resolve => {
            calls.push('uninstall');
            finishUninstall = resolve;
        }),
        shutdown: () => {
            calls.push('shutdown');
            return Promise.resolve();
        }
    };
    const result = context.shutdown({}, 'addon-uninstall');
    assert.ok(result && typeof result.then === 'function');
    assert.deepEqual(calls, ['uninstall', 'shutdown']);
    let settled = false;
    result.then(() => { settled = true; });
    await Promise.resolve();
    assert.equal(settled, false);
    finishUninstall();
    await result;
    assert.equal(settled, true);
    assert.equal(context.ZoteroWPS, null);
});
