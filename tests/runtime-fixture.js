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

        const updateInfo = {
            current: plugin.version,
            latest: '99.0.0',
            url: 'https://zw.ckern.cn/#download',
            newer: true
        };
        plugin.recordUpdateInfo(updateInfo);
        check(plugin.getUpdateState().available === true,
            'update state exposes a newer version');
        check(plugin.getUpdateState().nativePending === false,
            'real AddonManager has no pending update for the fixture');
        check(plugin.showUpdateNotification(updateInfo) === true,
            'update notification is inserted into the main window');
        const mainWin = Zotero.getMainWindow();
        const mainDoc = mainWin.document;
        const notice = mainDoc.getElementById('zotero-wps-update-notification');
        check(!!notice, 'update notification uses the real browser DOM');
        if (notice) {
            const rect = notice.getBoundingClientRect();
            check(rect.width > 0 && rect.height > 0,
                'update notification is laid out visibly');
            check(notice.querySelectorAll('button').length === 2,
                'update notification exposes two action buttons');
            check(notice.getAttribute('aria-live') === 'polite',
                'update notification is announced politely');
            check(notice.textContent.includes('不会自动安装'),
                'update notification explains that it will not auto-install');
            const style = mainDoc.getElementById('zotero-wps-update-style');
            check(!!style && style.textContent.includes('prefers-color-scheme: dark'),
                'notice styles include dark mode rules');
            const originalScheme = mainDoc.documentElement.getAttribute('data-color-scheme');
            const baseBg = mainWin.getComputedStyle(notice).backgroundColor;
            mainDoc.documentElement.setAttribute('data-color-scheme', 'dark');
            const darkBg = mainWin.getComputedStyle(notice).backgroundColor;
            if (originalScheme === null) {
                mainDoc.documentElement.removeAttribute('data-color-scheme');
            }
            else {
                mainDoc.documentElement.setAttribute('data-color-scheme', originalScheme);
            }
            check(baseBg !== darkBg, 'notice background follows the dark color scheme');
            check(darkBg === 'rgb(43, 42, 51)',
                'notice dark background color is applied');
        }
        plugin.closeUpdateNotification();
        check(!mainDoc.getElementById('zotero-wps-update-notification'),
            'update notification can be removed');
        check(!mainDoc.getElementById('zotero-wps-update-style'),
            'update notification style block is removed with the notice');

        const originalLocaleOverride = plugin.localeOverride;
        const originalTranslator = plugin.translator;
        const originalNotified = Zotero.Prefs.get('zotero-wps.updateNotifiedVersion') || '';
        const localeExpectations = [
            ['en-US', 'Zotero WPS Bridge update available', 'Version 99.0.0 is available (current'],
            ['zh-CN', 'Zotero WPS Bridge 有新版本', '发现 99.0.0（当前'],
            ['zh-TW', 'Zotero WPS Bridge 有新版本', '發現 99.0.0（目前']
        ];
        for (const [locale, title, body] of localeExpectations) {
            plugin.localeOverride = locale;
            plugin.translator = plugin.i18n.createTranslator(locale, 'en-US');
            Zotero.Prefs.set('zotero-wps.updateNotifiedVersion', '');
            plugin.recordUpdateInfo(updateInfo);
            check(plugin.showUpdateNotification(plugin._updateInfo) === true,
                locale + ' update notification is shown');
            const node = mainDoc.getElementById('zotero-wps-update-notification');
            check(!!node && node.textContent.includes(title)
                && node.textContent.includes(body),
                locale + ' update notification uses localized copy');
            plugin.closeUpdateNotification();
        }
        plugin.localeOverride = originalLocaleOverride;
        plugin.translator = originalTranslator;
        Zotero.Prefs.set('zotero-wps.updateNotifiedVersion', originalNotified);

        const launched = [];
        const originalLaunchURL = Zotero.launchURL;
        let prefWin = null;
        try {
            Zotero.launchURL = function (url) {
                launched.push(url);
            };
            for (let i = 0; i < 50 && !plugin.prefPaneID; i++) {
                await Zotero.Promise.delay(100);
            }
            check(!!plugin.prefPaneID, 'preference pane is registered');
            plugin.openPreferences();
            let prefDoc = null;
            for (let i = 0; i < 100; i++) {
                const win = Services.wm.getMostRecentWindow('zotero:pref');
                if (win && !win.closed && win.document) {
                    const banner = win.document.getElementById('zwps-update-banner');
                    if (banner && banner.getAttribute('hidden') === null) {
                        prefWin = win;
                        prefDoc = win.document;
                        break;
                    }
                }
                await Zotero.Promise.delay(100);
            }
            check(!!prefDoc, 'preferences pane opens and shows the update banner');
            if (prefDoc) {
                const banner = prefDoc.getElementById('zwps-update-banner');
                check(banner.textContent.includes('99.0.0'),
                    'preferences banner shows the available version');
                check(prefDoc.getElementById('zwps-check-updates').textContent === '检查更新',
                    'preferences pane renders in Chinese');
                check(!!prefDoc.getElementById('zwps-update-open')
                    && !!prefDoc.getElementById('zwps-update-copy'),
                    'preferences update result actions exist');
                const autoCheck = prefDoc.getElementById('zwps-auto-update-check');
                check(!!autoCheck && autoCheck.checked === false,
                    'auto update checkbox reflects the stored preference');
                autoCheck.checked = true;
                autoCheck.dispatchEvent(new prefWin.Event('change', { bubbles: true }));
                check(Zotero.Prefs.get('zotero-wps.autoUpdateCheck') === true,
                    'enabling automatic update checks persists the preference');
                autoCheck.checked = false;
                autoCheck.dispatchEvent(new prefWin.Event('change', { bubbles: true }));
                check(Zotero.Prefs.get('zotero-wps.autoUpdateCheck') === false,
                    'disabling automatic update checks persists the preference');

                const view = prefDoc.getElementById('zwps-update-view');
                check(!!view, 'banner view button exists');
                view.click();
                check(launched.length === 1
                    && /^https:\/\/zw\.ckern\.cn\//.test(launched[0]),
                    'banner view button opens the official download page');

                const ignore = prefDoc.getElementById('zwps-update-ignore');
                check(!!ignore, 'banner ignore button exists');
                ignore.click();
                await Zotero.Promise.delay(50);
                check(banner.getAttribute('hidden') !== null,
                    'ignoring the version hides the banner');
                check(Zotero.Prefs.get('zotero-wps.updateIgnoredVersion') === '99.0.0',
                    'ignored version is persisted');
            }
        }
        finally {
            Zotero.launchURL = originalLaunchURL;
            if (prefWin && !prefWin.closed) {
                prefWin.close();
            }
        }
        check(plugin.getUpdateState().available === false,
            'ignored update is no longer offered');
        check(plugin.ignoreUpdateVersion() === true,
            'current update version can be ignored');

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
