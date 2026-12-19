/*
 * Runtime fixture injected into an isolated Zotero profile by
 * scripts/test-runtime.js. It is not loaded by normal installations.
 */
(async function () {
    const config = runtimeConfig;
    const out = {
        ok: false,
        checks: [],
        zoteroVersion: null,
        pluginVersion: null
    };
    const check = function (value, label) {
        if (!value) {
            throw new Error(label);
        }
        out.checks.push(label);
    };
    try {
        await Zotero.initializationPromise;
        await Zotero.uiReadyPromise;
        const plugin = Zotero.ZoteroWPS;
        check(!!plugin, 'plugin global is registered');
        out.zoteroVersion = Zotero.version;
        out.pluginVersion = plugin.version;
        check(typeof Zotero.Server.Endpoints['/wps/ping'] === 'function',
            'ping endpoint is registered');
        check(typeof Zotero.Server.Endpoints['/wps/heartbeat'] === 'function',
            'heartbeat endpoint is registered');
        check(typeof Zotero.Server.Endpoints['/wps/execCommand'] === 'function',
            'execCommand endpoint is registered');

        await IOUtils.writeUTF8(config.readyPath, JSON.stringify({
            token: plugin.token,
            version: plugin.version,
            zoteroVersion: Zotero.version
        }));

        let waited = 0;
        while (!(await IOUtils.exists(config.triggerPath))) {
            if (waited >= 90000) {
                throw new Error('timed out waiting for parent tests to finish');
            }
            await Zotero.Promise.delay(100);
            waited += 100;
        }

        const shutdownResult = plugin.shutdown();
        check(shutdownResult && typeof shutdownResult.then === 'function',
            'shutdown returns a thenable');
        await shutdownResult;
        check(plugin._closed === true, 'plugin is marked closed');
        check(!Zotero.ZoteroWPS, 'plugin global is removed after shutdown');
        check(!Zotero.Server.Endpoints['/wps/ping'],
            'ping endpoint is removed after shutdown');
        check(!Zotero.Server.Endpoints['/wps/heartbeat'],
            'heartbeat endpoint is removed after shutdown');
        check(!Zotero.Server.Endpoints['/wps/execCommand'],
            'execCommand endpoint is removed after shutdown');
        check(Zotero.HTTPIntegrationClient.inProgress === false,
            'HTTP integration state is released after shutdown');
        check(plugin._txTimer === null && plugin._txWatch === null,
            'transaction timers are cleared after shutdown');
        const second = plugin.shutdown();
        check(second === shutdownResult, 'shutdown is idempotent');
        await second;
        out.ok = true;
    }
    catch (error) {
        out.error = String((error && error.stack) || error);
    }
    try {
        await IOUtils.writeUTF8(config.resultPath, JSON.stringify(out, null, 2));
    }
    catch (error) {}
    try {
        Services.startup.quit(Services.startup.eAttemptQuit);
    }
    catch (error) {}
})();
