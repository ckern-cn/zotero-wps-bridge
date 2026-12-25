/*
 * Zotero WPS Bridge.
 *
 * This plugin:
 *   1. exposes a small same-origin-safe HTTP API under /wps/ for the WPS
 *      add-in (the WPS add-in runs from file://, so CORS is enabled only for
 *      /wps/ paths and only for file/local origins);
 *   2. installs/updates the WPS add-in into the WPS jsaddons directory;
 *   3. lets the WPS add-in drive Zotero's existing HTTP citation protocol.
 */
"use strict";

var ZoteroWPSGlobal = this;

var ZOTERO_WPS_UPDATE_URLS = [
    'https://zw.ckern.cn/updates.json',
    'https://gitee.com/ckern/zotero-wps-bridge/raw/main/site/updates.json',
    'https://raw.githubusercontent.com/ckern-cn/zotero-wps-bridge/main/site/updates.json'
];
var ZOTERO_WPS_UPDATE_CHECK_DELAY = 5000;
var ZOTERO_WPS_UPDATE_CHECK_INTERVAL = 24 * 60 * 60 * 1000;
var ZOTERO_WPS_UPDATE_RETRY_DELAY = 6 * 60 * 60 * 1000;
var ZOTERO_WPS_UPDATE_NOTIFICATION_TIMEOUT = 10000;

var ZoteroWPS = {
    id: null,
    version: '0.3.2',
    rootURI: null,
    token: null,
    addonFiles: null,
    addonVersion: null,
    prefPaneID: null,
    i18n: null,
    translator: null,
    localeOverride: 'auto',
    ribbonKeys: {
        zoteroTab: 'tab.zotero',
        zoteroCitations: 'group.citations',
        zoteroBibliography: 'group.bibliography',
        zoteroNotes: 'group.notes',
        zoteroTools: 'group.tools',
        zoteroMain: 'group.zotero',
        btnAddEditCitation: 'addEditCitation',
        btnAddEditBibliography: 'addEditBibliography',
        btnRefresh: 'refresh',
        btnSetDocPrefs: 'setDocPrefs',
        btnAddNote: 'addNote',
        btnAddAnnotation: 'addAnnotation',
        btnRemoveCodes: 'removeCodes',
        btnCitationExplorer: 'citationExplorer',
        btnExport: 'export',
        btnCheckConnection: 'checkConnection',
        btnLayout: 'layout',
        btnAbout: 'about'
    },
    _origGenerateResponse: null,
    _patchedGenerateResponse: null,
    _closed: false,
    _shutdownPromise: null,
    _inflight: new Set(),
    _txId: 0,
    _endpoints: [],
    _txTimer: null,
    _txWatch: null,
    _txActive: false,
    _heartbeatSeen: false,
    _lastBeat: 0,
    _pendingSendResponse: null,
    _origSendResponse: undefined,
    _sendResponsePatched: false,
    _patchedSendResponse: null,
    _origKeepRaised: undefined,
    _keepRaisedApplied: false,
    _origActivate: null,
    _patchedActivate: null,
    _foregroundApplied: false,
    _installTimer: null,
    _menuTimer: null,
    _prefPaneRetry: null,
    _prefPaneRetries: 0,
    _updateTimer: null,
    _updateInfo: null,
    _updateNotification: null,
    _updateNotificationTimer: null,
    _updateStyleNode: null,
    _updateCheckPromise: null,
    _pendingUpdateNotification: null,
    _nativeUpdatePending: false,
    _nativeUpdateVersion: '',
    _windows: new WeakSet(),

    startup: function (data) {
        this.id = data.id;
        this.version = data.version;
        this.rootURI = data.rootURI;
        this._closed = false;
        this._shutdownPromise = null;
        this._inflight = new Set();
        this._txId = 0;
        this._updateCheckPromise = null;
        this._pendingUpdateNotification = null;
        this._nativeUpdatePending = false;
        this._nativeUpdateVersion = '';
        Zotero.ZoteroWPS = this;

        this.token = this.getOrCreateToken();
        this.localeOverride = Zotero.Prefs.get('zotero-wps.locale') || 'auto';
        if (!['auto', 'en-US', 'zh-CN', 'zh-TW'].includes(this.localeOverride)) {
            this.localeOverride = 'auto';
        }
        this.loadI18n();
        this.translator = this.i18n
            ? this.i18n.createTranslator(this.getZoteroLocale(), this.getZoteroLocale())
            : null;
        this.loadUpdateInfo();

        this.loadAddonBundle();
        this.applyForegroundActivation();
        this.patchServer();
        this.registerEndpoints();
        this.trackTask(this.registerPrefPane().catch(function (e) {
            Zotero.logError(e);
        }));

        // Repair/update the WPS side after Zotero has finished starting.
        this._installTimer = setTimeout(function () {
            ZoteroWPS._installTimer = null;
            ZoteroWPS.trackTask(ZoteroWPS.ensureInstalled().catch(function (e) {
                Zotero.logError(e);
            }));
        }, 2500);

        // When the plugin is enabled from an already running Zotero, the main
        // window may never receive another onMainWindowLoad call. Add the
        // Tools menu explicitly once the window is ready.
        const self = this;
        this._menuTimer = setTimeout(function () {
            self._menuTimer = null;
            try {
                if (Zotero.getMainWindows) {
                    for (let win of Zotero.getMainWindows()) {
                        self.onMainWindowLoad(win);
                    }
                }
            }
            catch (e) {
                Zotero.logError(e);
            }
        }, 1000);

        // Check the official update manifest after Zotero has settled. Network
        // failures and offline starts stay silent; the manual check remains
        // immediate and unaffected.
        this._updateTimer = setTimeout(function () {
            self._updateTimer = null;
            self.trackTask(self.autoCheckForUpdates());
        }, ZOTERO_WPS_UPDATE_CHECK_DELAY);
    },

    trackTask: function (task) {
        if (!task || typeof task.then !== 'function') {
            return task;
        }
        this._inflight.add(task);
        const self = this;
        const clear = function () { self._inflight.delete(task); };
        task.then(clear, clear);
        return task;
    },

    waitForInflight: function (timeoutMs) {
        const self = this;
        const deadline = Date.now() + (timeoutMs || 5000);
        const waitNext = function () {
            const tasks = Array.from(self._inflight);
            if (!tasks.length) {
                return Promise.resolve();
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                return Promise.resolve();
            }
            return new Promise(function (resolve) {
                let settled = false;
                const finish = function () {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    clearTimeout(timer);
                    resolve();
                };
                const timer = setTimeout(finish, remaining);
                Promise.allSettled(tasks).then(finish, finish);
            }).then(function () {
                // A finishing task (for example a layout update) may have
                // scheduled another tracked task before shutdown can finish.
                if (Date.now() < deadline) {
                    return waitNext();
                }
            });
        };
        return waitNext();
    },

    rejectIfClosing: function (sendResponse) {
        if (!this._closed) {
            return false;
        }
        try {
            sendResponse(503, 'text/plain', 'Zotero WPS Bridge is shutting down');
        }
        catch (e) {}
        return true;
    },

    shutdown: function () {
        if (this._shutdownPromise) {
            return this._shutdownPromise;
        }
        this._closed = true;
        this.clearTxTimer();
        try {
            this.forceReset('Zotero WPS Bridge is shutting down');
        }
        catch (e) {
            Zotero.logError(e);
        }
        if (this._installTimer) {
            clearTimeout(this._installTimer);
            this._installTimer = null;
        }
        if (this._menuTimer) {
            clearTimeout(this._menuTimer);
            this._menuTimer = null;
        }
        if (this._prefPaneRetry) {
            clearTimeout(this._prefPaneRetry);
            this._prefPaneRetry = null;
        }
        if (this._updateTimer) {
            clearTimeout(this._updateTimer);
            this._updateTimer = null;
        }
        this._pendingUpdateNotification = null;
        this._updateCheckPromise = null;
        this.closeUpdateNotification();
        const self = this;
        this._shutdownPromise = this.waitForInflight(5000).then(function () {
            self.restoreKeepDialogRaised();
            self.restoreForegroundActivation();
            self.restoreSendResponse();
            try {
                Zotero.HTTPIntegrationClient.inProgress = false;
            }
            catch (e) {}
            try {
                if (Zotero.getMainWindows) {
                    for (let win of Zotero.getMainWindows()) {
                        self.onMainWindowUnload(win);
                    }
                }
            }
            catch (e) {}
            self.unregisterEndpoints();
            self.unpatchServer();
            if (self.prefPaneID && Zotero.PreferencePanes) {
                try { Zotero.PreferencePanes.unregister(self.prefPaneID); } catch (e) {}
            }
            if (Zotero.ZoteroWPS === self) {
                delete Zotero.ZoteroWPS;
            }
        });
        return this._shutdownPromise;
    },

    getOrCreateToken: function () {
        let token = Zotero.Prefs.get('zotero-wps.token');
        if (typeof token !== 'string' || token.length < 32) {
            token = Zotero.Utilities.randomString(32) + Zotero.Utilities.randomString(32);
            Zotero.Prefs.set('zotero-wps.token', token);
        }
        return token;
    },

    loadI18n: function () {
        try {
            const url = this.rootURI + 'content/i18n.js';
            if (Services.scriptloader.loadSubScriptWithOptions) {
                Services.scriptloader.loadSubScriptWithOptions(url, {
                    target: ZoteroWPSGlobal,
                    ignoreCache: true
                });
            }
            else {
                Services.scriptloader.loadSubScript(url, ZoteroWPSGlobal);
            }
            this.i18n = ZoteroWPSGlobal.ZoteroWPSI18n || null;
        }
        catch (e) {
            Zotero.logError(e);
            this.i18n = null;
        }
    },

    getZoteroLocale: function () {
        if (this.localeOverride && this.localeOverride !== 'auto') {
            return this.localeOverride;
        }
        const candidates = [];
        try {
            if (Services.locale && Services.locale.appLocaleAsBCP47) {
                candidates.push(Services.locale.appLocaleAsBCP47);
            }
        }
        catch (e) {}
        try {
            if (Zotero.locale) {
                candidates.push(Zotero.locale);
            }
        }
        catch (e) {}
        try {
            candidates.push(Zotero.Prefs.get('intl.accept_languages'));
        }
        catch (e) {}
        try {
            if (navigator.languages && navigator.languages.length) {
                candidates.push.apply(candidates, navigator.languages);
            }
            else if (navigator.language) {
                candidates.push(navigator.language);
            }
        }
        catch (e) {}

        let fallback = null;
        for (let candidate of candidates) {
            const normalized = this.i18n && this.i18n.normalizeLocale(candidate);
            if (!normalized) {
                continue;
            }
            if (normalized === 'zh-CN' || normalized === 'zh-TW') {
                return normalized;
            }
            if (!fallback) {
                fallback = normalized;
            }
        }
        return fallback || 'en-US';
    },

    t: function (key, params) {
        if (!this.translator && this.i18n) {
            this.translator = this.i18n.createTranslator(
                this.getZoteroLocale(), this.getZoteroLocale());
        }
        return this.translator ? this.translator.t(key, params) : key;
    },

    getLocale: function () {
        return this.translator ? this.translator.locale : 'en-US';
    },

    setLocale: async function (locale) {
        if (!['auto', 'en-US', 'zh-CN', 'zh-TW'].includes(locale)) {
            locale = 'auto';
        }
        this.localeOverride = locale;
        Zotero.Prefs.set('zotero-wps.locale', this.localeOverride);
        if (this.i18n) {
            this.translator = this.i18n.createTranslator(
                this.getZoteroLocale(), this.getZoteroLocale());
        }
        this.updateMenuLabels();
        let installError = null;
        try {
            await this.ensureInstalled(true);
        }
        catch (e) {
            Zotero.logError(e);
            installError = e;
        }
        if (installError) {
            throw installError;
        }
        return this.getLocale();
    },

    updateMenuLabels: function () {
        try {
            if (!Zotero.getMainWindows) {
                return;
            }
            for (let win of Zotero.getMainWindows()) {
                const item = win.document
                    && win.document.getElementById('zotero-wps-tools-menu');
                if (item) {
                    item.setAttribute('label', this.t('zotero.menu.tools'));
                }
            }
        }
        catch (e) {}
    },

    resetToken: function () {
        const token = Zotero.Utilities.randomString(32) + Zotero.Utilities.randomString(32);
        Zotero.Prefs.set('zotero-wps.token', token);
        this.token = token;
        return token;
    },

    validToken: function (token) {
        if (typeof token !== 'string' || !this.token || token.length !== this.token.length) {
            return false;
        }
        let diff = 0;
        for (let i = 0; i < token.length; i++) {
            diff |= token.charCodeAt(i) ^ this.token.charCodeAt(i);
        }
        return diff === 0;
    },

    loadAddonBundle: function () {
        try {
            const url = this.rootURI + 'content/wps-addon-files.js';
            if (Services.scriptloader.loadSubScriptWithOptions) {
                Services.scriptloader.loadSubScriptWithOptions(url, {
                    target: ZoteroWPSGlobal,
                    ignoreCache: true
                });
            }
            else {
                Services.scriptloader.loadSubScript(url, ZoteroWPSGlobal);
            }
        }
        catch (e) {
            Zotero.logError(e);
        }
        if (!this.addonFiles && ZoteroWPSGlobal.ZOTERO_WPS_ADDON_FILES) {
            this.addonFiles = ZoteroWPSGlobal.ZOTERO_WPS_ADDON_FILES;
        }
        if (!this.addonVersion && ZoteroWPSGlobal.ZOTERO_WPS_ADDON_VERSION) {
            this.addonVersion = ZoteroWPSGlobal.ZOTERO_WPS_ADDON_VERSION;
        }
        if (this.addonFiles && !this.addonVersion) {
            this.addonVersion = this.version;
        }
    },

    /* ---------------------------------------------------------------------
     * HTTP server integration
     * ------------------------------------------------------------------ */

    patchServer: function () {
        if (!Zotero.Server || !Zotero.Server.RequestHandler) {
            return;
        }
        if (this._patchedGenerateResponse) {
            return;
        }
        const self = this;
        const proto = Zotero.Server.RequestHandler.prototype;
        const original = proto._generateResponse;
        this._origGenerateResponse = original;
        const patched = function (status, contentTypeOrHeaders, body) {
            let response = original.apply(this, arguments);
            if (self._closed) {
                return response;
            }
            try {
                const origin = self.getRequestOrigin(this);
                if (self.isWpsPath(this.pathname) && self.isAllowedOrigin(origin)) {
                    if (!/Access-Control-Allow-Origin:/i.test(response)) {
                        const headers = [
                            'Access-Control-Allow-Origin: ' + origin,
                            'Access-Control-Allow-Methods: GET, POST, OPTIONS',
                            'Access-Control-Allow-Headers: Content-Type, X-Zotero-WPS-Token',
                            'Access-Control-Allow-Private-Network: true',
                            'Access-Control-Max-Age: 86400',
                            'Vary: Origin'
                        ].join('\r\n');
                        response = response.replace('\r\n\r\n', '\r\n' + headers + '\r\n\r\n');
                    }
                }
            }
            catch (e) {
                Zotero.logError(e);
            }
            return response;
        };
        this._patchedGenerateResponse = patched;
        proto._generateResponse = patched;
    },

    unpatchServer: function () {
        const patched = this._patchedGenerateResponse;
        if (patched && Zotero.Server && Zotero.Server.RequestHandler
                && Zotero.Server.RequestHandler.prototype._generateResponse === patched) {
            Zotero.Server.RequestHandler.prototype._generateResponse = this._origGenerateResponse;
        }
        else if (patched && Zotero.Server && Zotero.Server.RequestHandler
                && Zotero.Server.RequestHandler.prototype._generateResponse) {
            // Another plugin wrapped our method after us. Keep the wrapper in
            // place; our layer is already a pass-through because _closed is set.
        }
        this._origGenerateResponse = null;
        this._patchedGenerateResponse = null;
    },

    isWpsPath: function (pathname) {
        return typeof pathname === 'string' && pathname.indexOf('/wps/') === 0;
    },

    getRequestOrigin: function (handler) {
        if (!handler) {
            return '';
        }
        if (handler.origin) {
            return String(handler.origin);
        }
        // Zotero 10 stopped assigning handler.origin and keeps request headers
        // in a case-insensitive Headers proxy instead.
        const headers = handler.headers;
        if (headers && headers.origin) {
            return String(headers.origin);
        }
        return '';
    },

    isAllowedOrigin: function (origin) {
        if (!origin) {
            return false;
        }
        if (origin === 'file://' || origin === 'null') {
            return true;
        }
        return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
    },

    registerEndpoints: function () {
        const self = this;
        this.unregisterEndpoints();

        function Reg(path, definition) {
            Zotero.Server.Endpoints[path] = definition;
            self._endpoints.push([path, definition]);
        }

        Reg('/wps/ping', function () {});
        Zotero.Server.Endpoints['/wps/ping'].prototype = {
            supportedMethods: ['GET', 'POST'],
            supportedDataTypes: '*',
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                let port = null;
                try { port = Zotero.Server.port; } catch (e) {}
                sendResponse(200, { 'Content-Type': 'application/json' }, JSON.stringify({
                    ok: true,
                    name: 'zotero-wps',
                    version: ZoteroWPS.version,
                    addonVersion: ZoteroWPS.addonVersion || ZoteroWPS.version,
                    zoteroVersion: Zotero.version,
                    port: port,
                    uiLocale: ZoteroWPS.getLocale(),
                    zoteroLocale: ZoteroWPS.getZoteroLocale(),
                    tokenRequired: true
                }));
            }
        };

        Reg('/wps/status', function () {});
        Zotero.Server.Endpoints['/wps/status'].prototype = {
            supportedMethods: ['GET', 'POST'],
            supportedDataTypes: '*',
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                ZoteroWPS.trackTask(ZoteroWPS.getStatus().then(function (status) {
                    if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                    sendResponse(200, { 'Content-Type': 'application/json' },
                        JSON.stringify(status));
                }).catch(function (e) {
                    if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                    sendResponse(500, 'text/plain', String(e && e.message || e));
                }));
            }
        };

        Reg('/wps/heartbeat', function () {});
        Zotero.Server.Endpoints['/wps/heartbeat'].prototype = {
            supportedMethods: ['POST'],
            supportedDataTypes: '*',
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                data = ZoteroWPS.parseBody(data);
                if (!ZoteroWPS.validToken(data && data.token)) {
                    sendResponse(403, 'text/plain', 'Invalid token');
                    return;
                }
                ZoteroWPS._lastBeat = Date.now();
                ZoteroWPS._heartbeatSeen = true;
                sendResponse(200, { 'Content-Type': 'application/json' },
                    JSON.stringify({ ok: true }));
            }
        };

        Reg('/wps/execCommand', function () {});
        Zotero.Server.Endpoints['/wps/execCommand'].prototype = {
            supportedMethods: ['POST'],
            supportedDataTypes: ['application/json'],
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                data = ZoteroWPS.parseBody(data);
                if (!ZoteroWPS.validToken(data && data.token)) {
                    sendResponse(403, 'text/plain', 'Invalid token');
                    return;
                }
                if (!data.command || !data.docId) {
                    sendResponse(400, 'text/plain', 'Missing command or docId');
                    return;
                }
                if (Zotero.HTTPIntegrationClient.inProgress) {
                    sendResponse(503, 'text/plain', 'Integration transaction is already in progress');
                    return;
                }

                ZoteroWPS.applyKeepDialogRaised();
                Zotero.HTTPIntegrationClient.inProgress = true;
                const txId = ZoteroWPS.beginTransaction(sendResponse);

                try {
                    const result = Zotero.Integration.execCommand('http', data.command, data.docId);
                    if (result && result.catch) {
                        result.catch(function (e) {
                            Zotero.logError(e);
                            // A late rejection from an older transaction must
                            // not clear or respond to a newer transaction.
                            if (!ZoteroWPS.isTxCurrent(txId)) {
                                return;
                            }
                            ZoteroWPS.clearTxTimer();
                            ZoteroWPS.clearTxState();
                            ZoteroWPS._pendingSendResponse = null;
                            ZoteroWPS.restoreKeepDialogRaised();
                            ZoteroWPS.restoreSendResponse();
                            try {
                                Zotero.HTTPIntegrationClient.inProgress = false;
                                Zotero.HTTPIntegrationClient.deferredResponse = null;
                                Zotero.HTTPIntegrationClient.sendCommandPromise = Promise.resolve();
                            }
                            catch (err) {}
                            try {
                                sendResponse(500, 'text/plain', 'Zotero integration error: ' + e.message);
                            }
                            catch (err) {}
                        });
                    }
                }
                catch (e) {
                    Zotero.logError(e);
                    if (ZoteroWPS.isTxCurrent(txId)) {
                        ZoteroWPS.clearTxTimer();
                        ZoteroWPS.clearTxState();
                        ZoteroWPS._pendingSendResponse = null;
                        ZoteroWPS.restoreKeepDialogRaised();
                        ZoteroWPS.restoreSendResponse();
                        try {
                            Zotero.HTTPIntegrationClient.inProgress = false;
                            Zotero.HTTPIntegrationClient.deferredResponse = null;
                            Zotero.HTTPIntegrationClient.sendCommandPromise = Promise.resolve();
                        }
                        catch (err) {}
                        sendResponse(500, 'text/plain', 'Zotero integration error: ' + e.message);
                    }
                }
            }
        };

        Reg('/wps/respond', function () {});
        Zotero.Server.Endpoints['/wps/respond'].prototype = {
            supportedMethods: ['POST'],
            supportedDataTypes: ['application/json'],
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                data = ZoteroWPS.parseBody(data);
                if (!ZoteroWPS.validToken(data && data.token)) {
                    sendResponse(403, 'text/plain', 'Invalid token');
                    return;
                }
                if (!Zotero.HTTPIntegrationClient.inProgress
                        || !Zotero.HTTPIntegrationClient.deferredResponse) {
                    sendResponse(409, 'text/plain', 'No integration transaction in progress');
                    return;
                }

                const payload = data.payload;
                ZoteroWPS.setSendResponse(sendResponse);
                try {
                    if (payload && payload.error) {
                        let error;
                        if (payload.error === 'Alert') {
                            error = new Zotero.Exception.Alert(payload.message || '');
                        }
                        else {
                            error = new Error(payload.message || payload.error);
                        }
                        error.stack = payload.stack || '';
                        Zotero.HTTPIntegrationClient.deferredResponse.reject(error);
                    }
                    else {
                        Zotero.HTTPIntegrationClient.deferredResponse.resolve(payload);
                    }
                }
                catch (e) {
                    Zotero.logError(e);
                    try {
                        sendResponse(500, 'text/plain', 'Failed to process response: ' + e.message);
                    }
                    catch (err) {}
                }
            }
        };

        Reg('/wps/layout', function () {});
        Zotero.Server.Endpoints['/wps/layout'].prototype = {
            supportedMethods: ['POST'],
            supportedDataTypes: ['application/json'],
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                data = ZoteroWPS.parseBody(data);
                if (!ZoteroWPS.validToken(data && data.token)) {
                    sendResponse(403, 'text/plain', 'Invalid token');
                    return;
                }
                const layout = data && data.layout;
                if (!['current', 'endnote', 'zotero'].includes(layout)) {
                    sendResponse(400, 'text/plain', 'Invalid layout');
                    return;
                }
                ZoteroWPS.trackTask(ZoteroWPS.setRibbonLayout(layout).then(function () {
                    if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                    sendResponse(200, 'application/json', JSON.stringify({
                        ok: true,
                        layout: layout
                    }));
                }).catch(function (e) {
                    Zotero.logError(e);
                    if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                    try {
                        sendResponse(500, 'text/plain', 'Failed to change layout: ' + e.message);
                    }
                    catch (err) {}
                }));
            }
        };

        Reg('/wps/reset', function () {});
        Zotero.Server.Endpoints['/wps/reset'].prototype = {
            supportedMethods: ['POST'],
            supportedDataTypes: ['application/json'],
            allowRequestsFromUnsafeWebContent: true,
            init(data, sendResponse) {
                if (ZoteroWPS.rejectIfClosing(sendResponse)) return;
                data = ZoteroWPS.parseBody(data);
                if (!ZoteroWPS.validToken(data && data.token)) {
                    sendResponse(403, 'text/plain', 'Invalid token');
                    return;
                }
                ZoteroWPS.forceReset();
                sendResponse(200, 'application/json', JSON.stringify({ ok: true }));
            }
        };
    },

    unregisterEndpoints: function () {
        for (let entry of this._endpoints) {
            if (Zotero.Server.Endpoints[entry[0]] === entry[1]) {
                delete Zotero.Server.Endpoints[entry[0]];
            }
        }
        this._endpoints = [];
    },

    parseBody: function (data) {
        if (typeof data === 'string') {
            try { return JSON.parse(data); } catch (e) { return null; }
        }
        return data;
    },

    _foregroundApi: undefined,

    pickForegroundTarget: function (win) {
        if (win && !win.closed) {
            return win;
        }
        try {
            if (Zotero.Integration && Zotero.Integration.currentWindow
                    && !Zotero.Integration.currentWindow.closed) {
                return Zotero.Integration.currentWindow;
            }
        }
        catch (e) {}
        try {
            const main = Zotero.getMainWindow && Zotero.getMainWindow();
            if (main && !main.closed) {
                return main;
            }
        }
        catch (e) {}
        return null;
    },

    normalizeHandle: function (value) {
        try {
            const text = String(value == null ? '' : value).trim();
            if (!/^(?:0x)?[0-9a-f]+$/i.test(text)) {
                return '';
            }
            const number = BigInt(text);
            if (number <= 0n || number > 0x20000000000000n) {
                return '';
            }
            return '0x' + number.toString(16);
        }
        catch (e) {
            return '';
        }
    },

    nativeHandleOf: function (win) {
        const Ci = Components.interfaces;
        const candidates = [];
        try { candidates.push(win.getInterface(Ci.nsIBaseWindow)); } catch (e) {}
        try {
            candidates.push(win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow));
        }
        catch (e) {}
        try {
            candidates.push(win.getInterface(Ci.nsIDocShell).treeOwner
                .QueryInterface(Ci.nsIBaseWindow));
        }
        catch (e) {}
        for (const candidate of candidates) {
            try {
                const handle = this.normalizeHandle(candidate.nativeHandle);
                if (handle) {
                    return handle;
                }
            }
            catch (e) {}
        }
        return '';
    },

    getForegroundApi: function () {
        if (!Zotero.isWin) {
            return null;
        }
        if (this._foregroundApi !== undefined) {
            return this._foregroundApi;
        }
        try {
            const { ctypes } = ChromeUtils.importESModule(
                'resource://gre/modules/ctypes.sys.mjs');
            const user32 = ctypes.open('user32.dll');
            const kernel32 = ctypes.open('kernel32.dll');
            const ptr = ctypes.voidptr_t;
            this._foregroundApi = {
                ctypes,
                getForeground: user32.declare('GetForegroundWindow',
                    ctypes.default_abi, ptr),
                getWindowThread: user32.declare('GetWindowThreadProcessId',
                    ctypes.default_abi, ctypes.uint32_t, ptr, ctypes.uint32_t.ptr),
                currentThread: kernel32.declare('GetCurrentThreadId',
                    ctypes.default_abi, ctypes.uint32_t),
                attachInput: user32.declare('AttachThreadInput',
                    ctypes.default_abi, ctypes.bool,
                    ctypes.uint32_t, ctypes.uint32_t, ctypes.bool),
                setForeground: user32.declare('SetForegroundWindow',
                    ctypes.default_abi, ctypes.bool, ptr),
                bringToTop: user32.declare('BringWindowToTop',
                    ctypes.default_abi, ctypes.bool, ptr),
                isIconic: user32.declare('IsIconic',
                    ctypes.default_abi, ctypes.bool, ptr),
                showWindow: user32.declare('ShowWindow',
                    ctypes.default_abi, ctypes.bool, ptr, ctypes.int32_t),
                isWindow: user32.declare('IsWindow',
                    ctypes.default_abi, ctypes.bool, ptr),
                setWindowPos: user32.declare('SetWindowPos',
                    ctypes.default_abi, ctypes.bool, ptr, ptr,
                    ctypes.int32_t, ctypes.int32_t, ctypes.int32_t,
                    ctypes.int32_t, ctypes.uint32_t)
            };
        }
        catch (e) {
            this._foregroundApi = null;
        }
        return this._foregroundApi;
    },

    focusWindow: function (win) {
        try {
            if (!win || win.closed) {
                return;
            }
            win.focus();
            if (typeof win.moveToAlertPosition === 'function') {
                win.moveToAlertPosition();
            }
            if (Services.focus && Services.focus.activeWindow !== win) {
                Services.focus.activeWindow = win;
            }
        }
        catch (e) {}
    },

    forceForeground: function (handle) {
        const api = this.getForegroundApi();
        if (!api) {
            return false;
        }
        try {
            const hwnd = api.ctypes.voidptr_t(api.ctypes.UInt64(BigInt(handle)));
            const foreground = api.getForeground();
            if (!foreground.isNull()
                    && this.normalizeHandle(foreground.toString()) === handle) {
                return true;
            }
            const pid = api.ctypes.uint32_t(0);
            const foregroundThread = foreground.isNull()
                ? 0
                : api.getWindowThread(foreground, pid.address()).value;
            const ownThread = api.currentThread().value;
            let attached = false;
            if (foregroundThread && foregroundThread !== ownThread) {
                try {
                    attached = !!api.attachInput(ownThread, foregroundThread, true).value;
                }
                catch (e) {}
            }
            if (api.isIconic(hwnd).value) {
                api.showWindow(hwnd, 9);
            }
            let raised = api.setForeground(hwnd).value;
            if (!raised) {
                raised = !!api.bringToTop(hwnd).value;
            }
            if (attached) {
                try { api.attachInput(ownThread, foregroundThread, false); } catch (e) {}
            }
            if (!raised) {
                const flags = 0x1 | 0x2 | 0x10;
                const topmost = api.ctypes.voidptr_t(api.ctypes.Int64(-1));
                const normal = api.ctypes.voidptr_t(api.ctypes.Int64(-2));
                try {
                    api.setWindowPos(hwnd, topmost, 0, 0, 0, 0, flags);
                    setTimeout(function () {
                        try {
                            if (api.isWindow(hwnd).value) {
                                api.setWindowPos(hwnd, normal, 0, 0, 0, 0, flags);
                            }
                        }
                        catch (e) {}
                    }, 900);
                }
                catch (e) {}
            }
            return raised;
        }
        catch (e) {
            return false;
        }
    },

    raiseWindowsWindow: function (win) {
        const deadline = Date.now() + 3000;
        const poll = () => {
            if (!win || win.closed) {
                return Promise.resolve(false);
            }
            const handle = this.nativeHandleOf(win);
            if (handle) {
                return Promise.resolve(this.forceForeground(handle));
            }
            if (Date.now() >= deadline) {
                return Promise.resolve(false);
            }
            return new Promise(resolve => setTimeout(resolve, 150)).then(poll);
        };
        return Promise.resolve().then(poll).catch(() => false);
    },

    applyForegroundActivation: function () {
        if (this._foregroundApplied) {
            return;
        }
        try {
            const internal = Zotero.Utilities && Zotero.Utilities.Internal;
            const current = internal && internal.activate;
            if (typeof current !== 'function' || current.__zoteroWPSForeground) {
                return;
            }
            const self = this;
            const original = current;
            this._origActivate = original;
            const patched = function (win) {
                if (self._closed
                        || Zotero.Prefs.get('zotero-wps.keepDialogRaised') === false) {
                    return original.apply(this, arguments);
                }
                let target = null;
                try {
                    target = self.pickForegroundTarget(win);
                    if (target) {
                        if (Zotero.isWin) {
                            self.raiseWindowsWindow(target).catch(() => {});
                        }
                        else {
                            self.focusWindow(target);
                        }
                    }
                }
                catch (e) {}
                const result = original.apply(this, arguments);
                if (target && !Zotero.isWin) {
                    self.focusWindow(target);
                }
                return result;
            };
            patched.__zoteroWPSForeground = true;
            this._patchedActivate = patched;
            internal.activate = patched;
            this._foregroundApplied = true;
        }
        catch (e) {
            Zotero.logError(e);
        }
    },

    restoreForegroundActivation: function () {
        if (!this._foregroundApplied) {
            return;
        }
        try {
            const internal = Zotero.Utilities && Zotero.Utilities.Internal;
            if (this._origActivate && this._patchedActivate && internal
                    && internal.activate === this._patchedActivate) {
                internal.activate = this._origActivate;
            }
        }
        catch (e) {
            Zotero.logError(e);
        }
        this._origActivate = null;
        this._patchedActivate = null;
        this._foregroundApplied = false;
    },

    applyKeepDialogRaised: function () {
        if (this._keepRaisedApplied) {
            return;
        }
        try {
            this._origKeepRaised = Zotero.Prefs.get('integration.keepAddCitationDialogRaised');
            const value = Zotero.Prefs.get('zotero-wps.keepDialogRaised') !== false;
            Zotero.Prefs.set('integration.keepAddCitationDialogRaised', value);
            this._keepRaisedApplied = true;
        }
        catch (e) {
            Zotero.logError(e);
        }
    },

    restoreKeepDialogRaised: function () {
        if (!this._keepRaisedApplied) {
            return;
        }
        try {
            if (typeof this._origKeepRaised === 'undefined') {
                Zotero.Prefs.clear('integration.keepAddCitationDialogRaised');
            }
            else {
                Zotero.Prefs.set('integration.keepAddCitationDialogRaised', this._origKeepRaised);
            }
        }
        catch (e) {
            Zotero.logError(e);
        }
        this._keepRaisedApplied = false;
        this._origKeepRaised = undefined;
    },

    restoreSendResponse: function () {
        if (!this._sendResponsePatched) {
            return;
        }
        try {
            const patched = this._patchedSendResponse;
            if (patched && Zotero.HTTPIntegrationClient.sendResponse === patched) {
                if (typeof this._origSendResponse === 'undefined') {
                    delete Zotero.HTTPIntegrationClient.sendResponse;
                }
                else {
                    Zotero.HTTPIntegrationClient.sendResponse = this._origSendResponse;
                }
            }
            // If another plugin wrapped our function after us, leave the chain
            // in place; the wrapper becomes a pass-through once _txActive is false.
        }
        catch (e) {
            Zotero.logError(e);
        }
        this._origSendResponse = undefined;
        this._sendResponsePatched = false;
        this._patchedSendResponse = null;
    },

    setSendResponse: function (sendResponse) {
        const self = this;
        if (!this._sendResponsePatched) {
            this._origSendResponse = Zotero.HTTPIntegrationClient.sendResponse;
            this._sendResponsePatched = true;
        }
        this._pendingSendResponse = sendResponse;
        if (!this._txActive) {
            this._txActive = true;
            this._heartbeatSeen = false;
            this._lastBeat = 0;
        }
        const txId = this._txId;
        const patched = function () {
            if (!self.isTxCurrent(txId)) {
                return typeof self._origSendResponse === 'function'
                    ? self._origSendResponse.apply(this, arguments)
                    : undefined;
            }
            self._pendingSendResponse = null;
            const result = sendResponse.apply(null, arguments);
            let body = arguments[2];
            if (typeof body === 'string' && body.indexOf('"Document.complete"') >= 0) {
                self.clearTxTimer();
                self.clearTxState();
                self.restoreKeepDialogRaised();
                self.restoreSendResponse();
            }
            else {
                // Keep a watchdog running while Zotero waits for WPS to
                // process a command. Without this, a WPS crash between
                // receiving a command and sending /wps/respond would leave
                // the integration transaction stuck indefinitely.
                self.startTxTimer(txId);
            }
            return result;
        };
        this._patchedSendResponse = patched;
        Zotero.HTTPIntegrationClient.sendResponse = patched;
        this.startTxTimer(txId);
    },

    beginTransaction: function (sendResponse) {
        this._txId = (this._txId || 0) + 1;
        const txId = this._txId;
        this._txActive = true;
        this._heartbeatSeen = false;
        this._lastBeat = 0;
        this.setSendResponse(sendResponse);
        return txId;
    },

    isTxCurrent: function (txId) {
        return this._txActive && this._txId === txId;
    },

    startTxTimer: function (txId) {
        this.clearTxTimer();
        const self = this;
        const expected = typeof txId === 'number' ? txId : this._txId;
        // A citation dialog can stay open for a long time, but a stuck
        // transaction should eventually release the HTTP client and unblock
        // WPS with a real response instead of leaving its XHR hanging.
        this._txTimer = setTimeout(function () {
            if (!self.isTxCurrent(expected)) {
                return;
            }
            self.forceReset('Zotero WPS Bridge transaction timed out');
            try { Zotero.debug('Zotero WPS Bridge: transaction timed out'); } catch (e) {}
        }, 2 * 60 * 60 * 1000);
        if (!this._txWatch) {
            this._txWatch = setInterval(function () {
                if (ZoteroWPS._txActive
                        && ZoteroWPS._heartbeatSeen
                        && Date.now() - ZoteroWPS._lastBeat > 30000) {
                    ZoteroWPS.forceReset('Zotero WPS Bridge heartbeat timed out');
                    try { Zotero.debug('Zotero WPS Bridge: heartbeat timed out'); } catch (e) {}
                }
            }, 5000);
        }
    },

    forceReset: function (message) {
        const pending = this._pendingSendResponse;
        this._pendingSendResponse = null;
        this.clearTxTimer();
        this.clearTxState();
        const reason = message || 'Zotero WPS Bridge transaction reset';
        try {
            const client = Zotero.HTTPIntegrationClient;
            const deferred = client.deferredResponse;
            client.deferredResponse = null;
            client.inProgress = false;
            client.sendCommandPromise = Promise.resolve();
            if (deferred && typeof deferred.reject === 'function') {
                deferred.reject(new Error(reason));
            }
        }
        catch (e) {
            Zotero.logError(e);
        }
        if (pending) {
            try {
                pending(504, 'text/plain', reason);
            }
            catch (e) {}
        }
        this.restoreKeepDialogRaised();
        this.restoreSendResponse();
        // Recover from a WPS process that disappeared while Zotero was waiting
        // for a response. Without this, every subsequent command is rejected
        // as "already in progress".
        try {
            if (Zotero.Integration.currentWindow
                    && !Zotero.Integration.currentWindow.closed) {
                Zotero.Integration.currentWindow.close();
            }
            Zotero.Integration.currentDoc = false;
            Zotero.Integration.currentWindow = false;
            Zotero.Integration.currentSession = null;
            Zotero.Integration.currentCommandPromise = Promise.resolve();
        }
        catch (e) {
            Zotero.logError(e);
        }
    },

    clearTxState: function () {
        this._txActive = false;
        this._heartbeatSeen = false;
        this._lastBeat = 0;
    },

    clearTxTimer: function () {
        if (this._txTimer) {
            clearTimeout(this._txTimer);
            this._txTimer = null;
        }
        if (this._txWatch) {
            clearInterval(this._txWatch);
            this._txWatch = null;
        }
    },

    /* ---------------------------------------------------------------------
     * Preferences / menu
     * ------------------------------------------------------------------ */

    registerPrefPane: async function () {
        if (this._closed) {
            return;
        }
        if (!Zotero.PreferencePanes) {
            this.schedulePrefPaneRetry();
            return;
        }
        try {
            const id = await Zotero.PreferencePanes.register({
                pluginID: this.id,
                src: this.rootURI + 'content/preferences.xhtml',
                id: 'zotero-prefpane-zotero-wps',
                label: 'WPS',
                image: this.rootURI + 'content/wps.svg',
                scripts: [
                    this.rootURI + 'content/i18n.js',
                    this.rootURI + 'content/preferences.js'
                ],
                stylesheets: [this.rootURI + 'content/preferences.css']
            });
            if (this._closed) {
                try { Zotero.PreferencePanes.unregister(id); } catch (e) {}
                return;
            }
            this.prefPaneID = id;
            this._prefPaneRetries = 0;
        }
        catch (e) {
            Zotero.logError(e);
            this.schedulePrefPaneRetry();
        }
    },

    schedulePrefPaneRetry: function () {
        if (this._closed || this._prefPaneRetry || this._prefPaneRetries >= 3) {
            return;
        }
        this._prefPaneRetries++;
        this._prefPaneRetry = setTimeout(function () {
            ZoteroWPS._prefPaneRetry = null;
            ZoteroWPS.registerPrefPane().catch(function (e) {
                Zotero.logError(e);
            });
        }, 2500);
    },

    openPreferences: function () {
        try {
            Zotero.Utilities.Internal.openPreferences(this.prefPaneID || 'zotero-prefpane-zotero-wps');
        }
        catch (e) {
            Zotero.logError(e);
        }
    },

    onMainWindowLoad: function (win) {
        if (this._closed || !win || !win.document) {
            return;
        }
        const doc = win.document;
        if (!this._windows.has(win)) {
            const menu = doc.getElementById('menu_ToolsPopup');
            if (menu) {
                let item = doc.getElementById('zotero-wps-tools-menu');
                if (!item) {
                    item = doc.createXULElement('menuitem');
                    item.id = 'zotero-wps-tools-menu';
                    item.setAttribute('label', this.t('zotero.menu.tools'));
                    item.addEventListener('command', function () {
                        ZoteroWPS.openPreferences();
                    });
                    menu.appendChild(item);
                }
                this._windows.add(win);
            }
        }
        // Startup may have discovered an update before a main window was
        // available. Show the pending notice as soon as one loads.
        if (this._pendingUpdateNotification && this._updateInfo) {
            this.showUpdateNotification(this._updateInfo);
        }
    },

    onMainWindowUnload: function (win) {
        if (!win || !win.document) {
            return;
        }
        const item = win.document.getElementById('zotero-wps-tools-menu');
        if (item && item.parentNode) {
            item.parentNode.removeChild(item);
        }
        if (win.document.getElementById
                && win.document.getElementById('zotero-wps-update-notification')) {
            this.closeUpdateNotification();
        }
        this._windows.delete(win);
    },

    /* ---------------------------------------------------------------------
     * WPS add-in installation
     * ------------------------------------------------------------------ */

    getHome: function () {
        return PathUtils.homeDir || Services.dirsvc.get('Home', Components.interfaces.nsIFile).path;
    },

    getEnv: function (name) {
        try {
            return Services.env.get(name) || '';
        }
        catch (e) {
            return '';
        }
    },

    getAddonDirCandidates: function () {
        const home = this.getHome();
        const candidates = [];
        if (Zotero.isWin) {
            const appData = this.getEnv('APPDATA');
            if (appData) {
                candidates.push(PathUtils.join(appData, 'kingsoft', 'wps', 'jsaddons'));
                candidates.push(PathUtils.join(appData, 'Kingsoft', 'wps', 'jsaddons'));
            }
        }
        else if (Zotero.isMac) {
            candidates.push(PathUtils.join(home, 'Library', 'Containers',
                'com.kingsoft.wpsoffice.mac', 'Data', '.local', 'share', 'Kingsoft', 'wps', 'jsaddons'));
            candidates.push(PathUtils.join(home, 'Library', 'Containers',
                'com.kingsoft.wpsoffice.mac', 'Data', '.kingsoft', 'wps', 'jsaddons'));
            candidates.push(PathUtils.join(home, '.local', 'share', 'Kingsoft', 'wps', 'jsaddons'));
            candidates.push(PathUtils.join(home, '.kingsoft', 'wps', 'jsaddons'));
        }
        else {
            const xdg = this.getEnv('XDG_DATA_HOME');
            if (xdg) {
                candidates.push(PathUtils.join(xdg, 'Kingsoft', 'wps', 'jsaddons'));
            }
            candidates.push(PathUtils.join(home, '.local', 'share', 'Kingsoft', 'wps', 'jsaddons'));
            candidates.push(PathUtils.join(home, '.kingsoft', 'wps', 'jsaddons'));
        }
        return candidates;
    },

    readRegistryString: function (root, path, name) {
        try {
            const Ci = Components.interfaces;
            const key = Components.classes['@mozilla.org/windows-registry-key;1']
                .createInstance(Ci.nsIWindowsRegKey);
            key.open(root, path, key.ACCESS_READ);
            try {
                return String(key.readStringValue(name) || '');
            }
            finally {
                key.close();
            }
        }
        catch (e) {
            return '';
        }
    },

    detectWpsInstall: async function () {
        if (Zotero.isWin) {
            const Ci = Components.interfaces;
            const common = 'Software\\Kingsoft\\Office\\6.0\\Common';
            for (const [root, key] of [
                [Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER, common],
                [Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE, common],
                [Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE,
                    'Software\\WOW6432Node\\Kingsoft\\Office\\6.0\\Common']
            ]) {
                if (this.readRegistryString(root, key, 'InstallRoot')) {
                    return true;
                }
            }
            const bases = [
                PathUtils.join(this.getEnv('LOCALAPPDATA') || '', 'Kingsoft', 'WPS Office'),
                PathUtils.join(this.getEnv('ProgramFiles') || '', 'Kingsoft', 'WPS Office'),
                PathUtils.join(this.getEnv('ProgramFiles') || '', 'WPS Office'),
                PathUtils.join(this.getEnv('ProgramFiles(x86)') || '', 'Kingsoft', 'WPS Office')
            ];
            for (const base of bases) {
                if (!base) {
                    continue;
                }
                try {
                    if (await IOUtils.exists(PathUtils.join(base, 'office6', 'wps.exe'))) {
                        return true;
                    }
                }
                catch (e) {}
            }
            return false;
        }
        if (Zotero.isMac) {
            for (const path of [
                '/Applications/wpsoffice.app',
                '/Applications/WPS Office.app'
            ]) {
                try {
                    if (await IOUtils.exists(path)) {
                        return true;
                    }
                }
                catch (e) {}
            }
            return false;
        }
        for (const path of [
            '/opt/kingsoft/wps-office/office6/wps',
            '/usr/local/kingsoft/wps-office/office6/wps'
        ]) {
            try {
                if (await IOUtils.exists(path)) {
                    return true;
                }
            }
            catch (e) {}
        }
        return false;
    },

    getAddonDirs: async function (create) {
        const candidates = this.getAddonDirCandidates();
        const result = [];
        const seen = new Set();
        // Windows and macOS filesystems are normally case-insensitive, and
        // WPS installers have used both "kingsoft" and "Kingsoft".
        const foldCase = Zotero.isWin || Zotero.isMac;
        for (let dir of candidates) {
            const key = foldCase ? dir.toLowerCase() : dir;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            try {
                if (await IOUtils.exists(dir)) {
                    result.push(dir);
                }
            }
            catch (e) {}
        }
        if (result.length || !create || !candidates.length) {
            return result;
        }
        if (!(await this.detectWpsInstall())) {
            return result;
        }
        const dir = candidates[0];
        try {
            await IOUtils.makeDirectory(dir, {
                createAncestors: true,
                ignoreExisting: true
            });
            result.push(dir);
        }
        catch (e) {
            Zotero.logError(e);
        }
        return result;
    },

    readText: async function (path) {
        try {
            if (!(await IOUtils.exists(path))) {
                return null;
            }
            return await IOUtils.readUTF8(path);
        }
        catch (e) {
            return null;
        }
    },

    getInstalledVersion: async function (dir) {
        try {
            const names = await IOUtils.getChildren(dir);
            let best = null;
            for (let name of names) {
                const base = PathUtils.filename(name);
                const match = /^zotero-wps_(.+)$/.exec(base);
                if (!match) {
                    continue;
                }
                if (!best || this.compareVersions(match[1], best) > 0) {
                    best = match[1];
                }
            }
            return best;
        }
        catch (e) {
            return null;
        }
    },

    getRequiredAddonFiles: function () {
        if (this.addonFiles) {
            const files = Object.keys(this.addonFiles)
                .filter(f => f !== 'js/config.js' && f !== 'ribbon.xml');
            files.push('ribbon.xml', 'js/config.js');
            return files;
        }
        return [
            'manifest.xml',
            'index.html',
            'main.js',
            'dialog.html',
            'ribbon.xml',
            'ribbon-endnote.xml',
            'ribbon-zotero.xml',
            'images/annotation.svg',
            'images/bibliography.svg',
            'images/citation.svg',
            'images/donate-alipay.png',
            'images/donate-wechat.png',
            'images/explorer.svg',
            'images/export.svg',
            'images/info.svg',
            'images/link.svg',
            'images/note.svg',
            'images/refresh.svg',
            'images/settings.svg',
            'images/unlink.svg',
            'js/app.js',
            'js/config.js',
            'js/doc.js',
            'js/i18n.js',
            'js/protocol.js',
            'js/richtext.js',
            'js/util.js',
            'js/zotero.js'
        ];
    },

    isInstalledComplete: async function (dir, version) {
        if (!version) {
            return false;
        }
        const target = PathUtils.join(dir, 'zotero-wps_' + version);
        const required = this.getRequiredAddonFiles();
        try {
            for (let relative of required) {
                const full = PathUtils.join.apply(
                    PathUtils, [target].concat(relative.split('/')));
                if (!(await IOUtils.exists(full))) {
                    return false;
                }
            }
            return true;
        }
        catch (e) {
            return false;
        }
    },

    compareVersions: function (a, b) {
        const left = String(a).split('.').map(Number);
        const right = String(b).split('.').map(Number);
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
            const x = left[i] || 0;
            const y = right[i] || 0;
            if (x !== y) {
                return x - y;
            }
        }
        return 0;
    },

    b64ToBytes: function (base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    },

    install: async function () {
        const dirs = await this.getAddonDirs(true);
        if (!dirs.length) {
            throw new Error(this.t('zotero.error.noWpsDir'));
        }
        const installed = [];
        for (let dir of dirs) {
            installed.push(await this.installToDir(dir));
        }
        return installed;
    },

    removeStagingDirs: async function (dir) {
        const names = await IOUtils.getChildren(dir).catch(function () { return []; });
        for (let name of names) {
            const base = PathUtils.filename(name);
            if (base.indexOf('.zotero-wps-staging-') === 0
                    || base.indexOf('.zotero-wps-backup-') === 0) {
                try {
                    await IOUtils.remove(PathUtils.join(dir, base), {
                        recursive: true,
                        ignoreAbsent: true
                    });
                }
                catch (e) {
                    Zotero.logError(e);
                }
            }
        }
    },

    writeAddonFiles: async function (target) {
        await IOUtils.makeDirectory(target, { createAncestors: true, ignoreExisting: true });
        for (let relativePath of Object.keys(this.addonFiles)) {
            if (relativePath === 'js/config.js' || relativePath === 'ribbon.xml') {
                continue;
            }
            const fullPath = PathUtils.join.apply(PathUtils, [target].concat(relativePath.split('/')));
            await IOUtils.makeDirectory(PathUtils.parent(fullPath), {
                createAncestors: true,
                ignoreExisting: true
            });
            await IOUtils.write(fullPath, this.b64ToBytes(this.addonFiles[relativePath]));
        }
        await this.writeRibbon(target);
        await this.writeConfig(target);
    },

    installToDir: async function (dir) {
        if (!this.addonFiles) {
            this.loadAddonBundle();
        }
        if (!this.addonFiles) {
            throw new Error(this.t('zotero.error.missingBundle'));
        }
        const version = this.version;
        const suffix = version + '-' + Zotero.Utilities.randomString(8);
        const target = PathUtils.join(dir, 'zotero-wps_' + version);
        const staging = PathUtils.join(dir, '.zotero-wps-staging-' + suffix);
        const backup = PathUtils.join(dir, '.zotero-wps-backup-' + suffix);

        await this.removeStagingDirs(dir);
        let movedOld = false;
        let installedNew = false;
        try {
            // Prepare the complete new directory before touching the working
            // copy. Keep the old copy as a rollback until every step succeeds.
            await this.writeAddonFiles(staging);
            if (await IOUtils.exists(target)) {
                await IOUtils.move(target, backup);
                movedOld = true;
            }
            await IOUtils.move(staging, target);
            installedNew = true;
            await this.updateRegistries(dir);
        }
        catch (e) {
            try {
                await IOUtils.remove(staging, { recursive: true, ignoreAbsent: true });
            }
            catch (err) {}
            if (installedNew || movedOld) {
                try {
                    if (await IOUtils.exists(target)) {
                        await IOUtils.remove(target, {
                            recursive: true,
                            ignoreAbsent: true
                        });
                    }
                }
                catch (err) {}
            }
            if (movedOld) {
                try {
                    await IOUtils.move(backup, target);
                }
                catch (err) {
                    Zotero.logError(err);
                }
            }
            throw e;
        }
        if (movedOld) {
            try {
                await IOUtils.remove(backup, { recursive: true, ignoreAbsent: true });
            }
            catch (e) {
                Zotero.logError(e);
            }
        }

        const names = await IOUtils.getChildren(dir).catch(function () { return []; });
        for (let name of names) {
            const base = PathUtils.filename(name);
            if (/^zotero-wps_/.test(base) && base !== 'zotero-wps_' + version) {
                try {
                    await IOUtils.remove(PathUtils.join(dir, base), {
                        recursive: true,
                        ignoreAbsent: true
                    });
                }
                catch (e) {
                    Zotero.logError(e);
                }
            }
        }

        Zotero.debug('Zotero WPS Bridge: installed WPS add-in to ' + target);
        return target;
    },

    escapeXml: function (value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    },

    getRibbonLayout: function () {
        const layout = Zotero.Prefs.get('zotero-wps.ribbonLayout') || 'current';
        return ['current', 'endnote', 'zotero'].includes(layout) ? layout : 'current';
    },

    setRibbonLayout: async function (layout) {
        if (!['current', 'endnote', 'zotero'].includes(layout)) {
            layout = 'current';
        }
        Zotero.Prefs.set('zotero-wps.ribbonLayout', layout);
        await this.ensureInstalled(true);
        return layout;
    },

    getRibbonText: function (key, field, layout) {
        if (layout && layout !== 'current') {
            const layoutKey = 'wps.ribbon.' + key + '.' + layout + '.' + field;
            const value = this.t(layoutKey);
            if (value && value.indexOf('wps.ribbon.') !== 0) {
                return value;
            }
        }
        return this.t('wps.ribbon.' + key + '.' + field);
    },

    localizeRibbonXml: function (xml, layout) {
        if (!xml || !this.i18n) {
            return xml;
        }
        for (let id of Object.keys(this.ribbonKeys)) {
            const key = this.ribbonKeys[id];
            const label = this.escapeXml(this.getRibbonText(key, 'label', layout));
            const labelRe = new RegExp(
                '(<(?:tab|group|button)\\b[^>]*\\bid="' + id + '"[^>]*?)label="[^"]*"'
            );
            xml = xml.replace(labelRe, '$1label="' + label + '"');

            const tip = this.getRibbonText(key, 'tip', layout);
            if (tip && tip.indexOf('wps.ribbon.') !== 0) {
                const tipRe = new RegExp(
                    '(<button\\b[^>]*\\bid="' + id + '"[^>]*?)supertip="[^"]*"'
                );
                xml = xml.replace(tipRe, '$1supertip="' + this.escapeXml(tip) + '"');
            }
        }
        return xml;
    },

    writeRibbon: async function (target) {
        const layout = this.getRibbonLayout();
        const file = layout === 'endnote'
            ? 'ribbon-endnote.xml'
            : layout === 'zotero'
                ? 'ribbon-zotero.xml'
                : 'ribbon.xml';
        if (!this.addonFiles || !this.addonFiles[file]) {
            throw new Error(this.t('zotero.error.missingBundle'));
        }
        const bytes = this.b64ToBytes(this.addonFiles[file]);
        let xml;
        try {
            xml = new TextDecoder('utf-8').decode(bytes);
        }
        catch (e) {
            try {
                xml = decodeURIComponent(escape(atob(this.addonFiles[file])));
            }
            catch (err) {
                return;
            }
        }
        const localized = this.localizeRibbonXml(xml, layout);
        const path = PathUtils.join(target, 'ribbon.xml');
        const existing = await this.readText(path);
        if (existing === localized) {
            return false;
        }
        await IOUtils.writeUTF8(path, localized);
        return true;
    },

    writeConfig: async function (target) {
        let port = 23119;
        try { port = Zotero.Server.port || port; } catch (e) {}
        const config = '/* Generated by Zotero WPS Bridge. Do not edit. */\n'
            + 'window.ZOTERO_WPS_CONFIG = '
            + JSON.stringify({
                port: port,
                token: this.token,
                locale: this.getLocale(),
                ribbonLayout: this.getRibbonLayout(),
                addonVersion: this.version
            }, null, 4)
            + ';\n';
        const path = PathUtils.join(target, 'js', 'config.js');
        const existing = await this.readText(path);
        if (existing === config) {
            return false;
        }
        await IOUtils.makeDirectory(PathUtils.parent(path), {
            createAncestors: true,
            ignoreExisting: true
        });
        await IOUtils.writeUTF8(path, config);
        try {
            // Keep the access token readable only by the current user.
            await IOUtils.setPermissions(path, 0o600);
        }
        catch (e) {
            // Windows and some filesystems don't support POSIX modes.
        }
        return true;
    },

    updateRegistries: async function (dir) {
        const version = this.version;
        const entries = [
            {
                path: PathUtils.join(dir, 'publish.xml'),
                root: 'jsplugins',
                item: 'jsplugin',
                xml: '<jsplugin name="zotero-wps" type="wps" url="zotero-wps_'
                    + version + '" version="' + version
                    + '" enable="enable_dev" install="null" customDomain=""/>'
            },
            {
                path: PathUtils.join(dir, 'jsplugins.xml'),
                root: 'jsplugins',
                item: 'jsplugin',
                xml: '<jsplugin name="zotero-wps" type="wps" url="zotero-wps_'
                    + version + '" version="' + version + '"/>'
            },
            {
                path: PathUtils.join(dir, 'authwebsite.xml'),
                root: 'websites',
                item: 'website',
                xml: '<website origin="null" name="zotero-wps" status="enable"/>'
            }
        ];
        const snapshots = [];
        for (const entry of entries) {
            snapshots.push({ path: entry.path, text: await this.readText(entry.path) });
        }
        try {
            for (const entry of entries) {
                await this.updateRegistryFile(entry.path, entry.root,
                    entry.item, entry.xml, 'zotero-wps');
            }
        }
        catch (e) {
            // Registry files must stay consistent with the rollback directory.
            for (const snapshot of snapshots) {
                try {
                    if (snapshot.text == null) {
                        await IOUtils.remove(snapshot.path, { ignoreAbsent: true });
                    }
                    else {
                        await IOUtils.writeUTF8(snapshot.path, snapshot.text);
                    }
                }
                catch (err) {
                    Zotero.logError(err);
                }
            }
            throw e;
        }
    },

    updateRegistryFile: async function (path, rootTag, itemTag, itemXml, nameValue) {
        let xml = await this.readText(path);
        if (xml == null || !xml.trim()) {
            xml = '<?xml version="1.0" encoding="UTF-8"?>\n<' + rootTag + '>\n</' + rootTag + '>\n';
        }
        const rootOpen = '<' + rootTag;
        const rootClose = '</' + rootTag + '>';
        if (xml.indexOf(rootOpen) < 0 || xml.lastIndexOf(rootClose) < 0) {
            throw new Error(this.t('zotero.error.invalidConfig', { path: path }));
        }
        const escaped = String(nameValue).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const entryRe = new RegExp(
            '\\s*<' + itemTag + '\\b[^>]*\\bname\\s*=\\s*["\\\']' + escaped
                + '["\\\'][^>]*(?:/>|>[\\s\\S]*?</' + itemTag + '>)',
            'g'
        );
        xml = xml.replace(entryRe, '');
        const closeIndex = xml.lastIndexOf(rootClose);
        xml = xml.slice(0, closeIndex)
            + '    ' + itemXml + '\n'
            + xml.slice(closeIndex);
        await IOUtils.writeUTF8(path, xml);
    },

    removeRegistryEntry: async function (path, rootTag, itemTag, nameValue) {
        let xml = await this.readText(path);
        if (xml == null) {
            return;
        }
        const escaped = String(nameValue).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const entryRe = new RegExp(
            '\\s*<' + itemTag + '\\b[^>]*\\bname\\s*=\\s*["\\\']' + escaped
                + '["\\\'][^>]*(?:/>|>[\\s\\S]*?</' + itemTag + '>)',
            'g'
        );
        const updated = xml.replace(entryRe, '');
        if (updated !== xml) {
            await IOUtils.writeUTF8(path, updated);
        }
    },

    ensureInstalled: async function (force) {
        if (this._closed) {
            return;
        }
        if (!force && Zotero.Prefs.get('zotero-wps.autoInstall') === false) {
            return;
        }
        const dirs = await this.getAddonDirs(true);
        if (this._closed || !dirs.length) {
            return;
        }
        for (let dir of dirs) {
            if (this._closed) {
                return;
            }
            const installedVersion = await this.getInstalledVersion(dir);
            const complete = await this.isInstalledComplete(dir, installedVersion);
            if (installedVersion !== this.version || !complete) {
                await this.installToDir(dir);
            }
            else {
                const target = PathUtils.join(dir, 'zotero-wps_' + this.version);
                await this.writeRibbon(target);
                await this.writeConfig(target);
                await this.updateRegistries(dir);
            }
        }
    },

    uninstall: async function () {
        const dirs = await this.getAddonDirs();
        for (let dir of dirs) {
            await this.removeStagingDirs(dir);
            const names = await IOUtils.getChildren(dir).catch(function () { return []; });
            for (let name of names) {
                const base = PathUtils.filename(name);
                if (/^zotero-wps_/.test(base)) {
                    await IOUtils.remove(PathUtils.join(dir, base), {
                        recursive: true,
                        ignoreAbsent: true
                    });
                }
            }
            await this.removeRegistryEntry(
                PathUtils.join(dir, 'publish.xml'), 'jsplugins', 'jsplugin', 'zotero-wps');
            await this.removeRegistryEntry(
                PathUtils.join(dir, 'jsplugins.xml'), 'jsplugins', 'jsplugin', 'zotero-wps');
            await this.removeRegistryEntry(
                PathUtils.join(dir, 'authwebsite.xml'), 'websites', 'website', 'zotero-wps');
            await this.cleanupAuthAddin(dir);
        }
    },

    cleanupAuthAddin: async function (dir) {
        const path = PathUtils.join(dir, 'authaddin.json');
        const raw = await this.readText(path);
        if (!raw) {
            return;
        }
        let data;
        try {
            data = JSON.parse(raw);
        }
        catch (e) {
            return;
        }
        for (let section of ['wps', 'wpp', 'et']) {
            const group = data[section];
            if (!group || typeof group !== 'object') {
                continue;
            }
            const keep = [];
            for (let key of Object.keys(group)) {
                if (key === 'namelist') {
                    continue;
                }
                const item = group[key];
                const name = item && item.name;
                const itemPath = item && item.path;
                if (name === 'zotero-wps'
                        || (typeof itemPath === 'string' && itemPath.indexOf('zotero-wps_') >= 0)) {
                    delete group[key];
                }
                else {
                    keep.push(key);
                }
            }
            group.namelist = keep.join(';');
        }
        try {
            await IOUtils.writeUTF8(path, JSON.stringify(data, null, 4) + '\n');
        }
        catch (e) {
            Zotero.logError(e);
        }
    },

    getUpdatePageUrl: function () {
        const locale = this.getLocale ? this.getLocale() : 'en-US';
        return locale === 'en-US'
            ? 'https://zw.ckern.cn/en/#download'
            : 'https://zw.ckern.cn/#download';
    },

    sanitizeUpdateUrl: function (url) {
        if (typeof url !== 'string' || !url.trim()) {
            return '';
        }
        try {
            const parsed = new URL(url.trim());
            if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
                return '';
            }
            const host = parsed.hostname.toLowerCase();
            const path = parsed.pathname || '';
            if (host === 'zw.ckern.cn') {
                return parsed.href;
            }
            if (host === 'gitee.com'
                    && path.indexOf('/ckern/zotero-wps-bridge/') === 0) {
                return parsed.href;
            }
            if (host === 'github.com'
                    && path.indexOf('/ckern-cn/zotero-wps-bridge/') === 0) {
                return parsed.href;
            }
            if (host === 'raw.githubusercontent.com'
                    && path.indexOf('/ckern-cn/zotero-wps-bridge/') === 0) {
                return parsed.href;
            }
        }
        catch (e) {}
        return '';
    },

    getAddonManager: function () {
        try {
            if (typeof ChromeUtils !== 'undefined' && ChromeUtils.importESModule) {
                const module = ChromeUtils.importESModule(
                    'resource://gre/modules/AddonManager.sys.mjs');
                if (module && module.AddonManager) {
                    return module.AddonManager;
                }
            }
        }
        catch (e) {}
        try {
            if (typeof AddonManager !== 'undefined') {
                return AddonManager;
            }
        }
        catch (e) {}
        return null;
    },

    detectNativePendingUpdate: async function (latest) {
        const result = { pending: false, version: '' };
        try {
            const manager = this.getAddonManager();
            if (!manager || typeof manager.getAddonByID !== 'function') {
                return result;
            }
            const addon = await manager.getAddonByID(
                this.id || 'zotero-wps@wps-zotero');
            if (!addon) {
                return result;
            }
            const pending = addon.pendingUpgrade || addon.pendingUpdate || null;
            if (pending || addon.updateAvailable) {
                let version = '';
                if (pending && typeof pending === 'object') {
                    version = String(pending.version || '').trim();
                }
                if (!version) {
                    version = String(addon.pendingUpgradeVersion || '').trim();
                }
                const comparable = /^[0-9]+(?:\.[0-9]+){0,3}$/.test(version);
                if (!comparable || !latest
                        || this.compareVersions(version, latest) >= 0) {
                    result.pending = true;
                    result.version = comparable ? version : String(latest || '');
                }
            }
        }
        catch (e) {}
        return result;
    },

    refreshNativeUpdateState: async function (latest) {
        const native = await this.detectNativePendingUpdate(latest);
        this._nativeUpdatePending = !!native.pending;
        this._nativeUpdateVersion = native.version || '';
        return native;
    },

    loadUpdateInfo: function () {
        let latest = '';
        let url = '';
        try {
            latest = String(Zotero.Prefs.get('zotero-wps.updateLatest') || '').trim();
            url = this.sanitizeUpdateUrl(Zotero.Prefs.get('zotero-wps.updateUrl') || '');
        }
        catch (e) {}
        if (latest && /^[0-9]+(?:\.[0-9]+){0,3}$/.test(latest)
                && this.compareVersions(latest, this.version) > 0) {
            this._updateInfo = {
                current: this.version,
                latest: latest,
                url: url,
                newer: true
            };
        }
        else {
            this._updateInfo = null;
        }
        return this._updateInfo;
    },

    recordUpdateInfo: function (info) {
        const latest = info && info.latest ? String(info.latest).trim() : '';
        const newer = !!latest && /^[0-9]+(?:\.[0-9]+){0,3}$/.test(latest)
            && this.compareVersions(latest, this.version) > 0;
        if (newer) {
            const url = this.sanitizeUpdateUrl(info.url || '');
            this._updateInfo = {
                current: this.version,
                latest: latest,
                url: url,
                newer: true
            };
            Zotero.Prefs.set('zotero-wps.updateLatest', latest);
            Zotero.Prefs.set('zotero-wps.updateUrl', url);
        }
        else {
            this._updateInfo = null;
            Zotero.Prefs.set('zotero-wps.updateLatest', '');
            Zotero.Prefs.set('zotero-wps.updateUrl', '');
        }
        this._nativeUpdatePending = false;
        this._nativeUpdateVersion = '';
        Zotero.Prefs.set('zotero-wps.updateLastCheck', Math.floor(Date.now() / 1000));
        try {
            Zotero.Prefs.set('zotero-wps.updateRetryAfter', 0);
        }
        catch (e) {}
        return this._updateInfo;
    },

    getUpdateState: function () {
        const info = this._updateInfo;
        const newer = !!(info && info.newer
            && this.compareVersions(info.latest, this.version) > 0);
        let enabled = true;
        let lastCheck = 0;
        let retryAfter = 0;
        let ignoredVersion = '';
        try {
            enabled = Zotero.Prefs.get('zotero-wps.autoUpdateCheck') !== false;
            lastCheck = Number(Zotero.Prefs.get('zotero-wps.updateLastCheck')) || 0;
            retryAfter = Number(Zotero.Prefs.get('zotero-wps.updateRetryAfter')) || 0;
            ignoredVersion = String(
                Zotero.Prefs.get('zotero-wps.updateIgnoredVersion') || '');
        }
        catch (e) {}
        const ignored = newer && ignoredVersion === info.latest;
        const nativePending = newer && !!this._nativeUpdatePending;
        return {
            enabled: enabled,
            current: this.version,
            latest: newer ? info.latest : '',
            url: newer ? info.url : '',
            newer: newer,
            available: newer && !ignored,
            ignored: ignored,
            lastCheck: lastCheck,
            retryAfter: retryAfter,
            nativePending: nativePending,
            nativePendingVersion: nativePending
                ? (this._nativeUpdateVersion || info.latest)
                : ''
        };
    },

    ignoreUpdateVersion: function () {
        const state = this.getUpdateState();
        if (!state.newer) {
            return false;
        }
        Zotero.Prefs.set('zotero-wps.updateIgnoredVersion', state.latest);
        this._pendingUpdateNotification = null;
        this.closeUpdateNotification();
        return true;
    },

    openUpdatePage: function () {
        const url = this.getUpdatePageUrl();
        this._pendingUpdateNotification = null;
        this.closeUpdateNotification();
        try {
            Zotero.launchURL(url);
            return true;
        }
        catch (e) {
            Zotero.logError(e);
            return false;
        }
    },

    closeUpdateNotification: function () {
        if (this._updateNotificationTimer) {
            clearTimeout(this._updateNotificationTimer);
            this._updateNotificationTimer = null;
        }
        if (this._updateNotification) {
            try {
                if (this._updateNotification.parentNode) {
                    this._updateNotification.parentNode.removeChild(
                        this._updateNotification);
                }
            }
            catch (e) {}
            this._updateNotification = null;
        }
        if (this._updateStyleNode) {
            try {
                if (this._updateStyleNode.parentNode) {
                    this._updateStyleNode.parentNode.removeChild(
                        this._updateStyleNode);
                }
            }
            catch (e) {}
            this._updateStyleNode = null;
        }
    },

    ensureUpdateStyles: function (doc, htmlNS) {
        if (this._updateStyleNode) {
            return;
        }
        const style = doc.createElementNS(htmlNS, 'style');
        style.setAttribute('id', 'zotero-wps-update-style');
        style.textContent = [
            '#zotero-wps-update-notification {',
            '  position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;',
            '  width: 320px; max-width: calc(100vw - 36px); box-sizing: border-box;',
            '  padding: 12px 14px; border: 1px solid var(--border-quaternary, #b1b1b3);',
            '  border-radius: 8px; background: var(--material-background, #fbfbfd);',
            '  color: var(--text-primary, #222);',
            '  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.25);',
            '  font: message-box; font-size: 13px; line-height: 1.45;',
            '  display: flex; flex-direction: column; gap: 8px;',
            '  user-select: none; color-scheme: light dark;',
            '}',
            '#zotero-wps-update-notification .zwps-toast-title { font-weight: 600; }',
            '#zotero-wps-update-notification .zwps-toast-body { opacity: 0.9; }',
            '#zotero-wps-update-notification .zwps-toast-hint {',
            '  font-size: 12px; opacity: 0.75;',
            '}',
            '#zotero-wps-update-notification .zwps-toast-actions {',
            '  display: flex; gap: 8px; justify-content: flex-end;',
            '}',
            '#zotero-wps-update-notification button {',
            '  padding: 4px 12px; border-radius: 4px; cursor: pointer; font: inherit;',
            '}',
            '#zotero-wps-update-notification button:focus-visible {',
            '  outline: 2px solid var(--accent-blue, #2f6fd6); outline-offset: 2px;',
            '}',
            '#zotero-wps-update-notification .zwps-toast-primary {',
            '  border: 1px solid var(--accent-blue, #2f6fd6);',
            '  background: var(--accent-blue, #2f6fd6); color: #fff;',
            '}',
            '#zotero-wps-update-notification .zwps-toast-secondary {',
            '  border: 1px solid var(--border-quaternary, #b1b1b3);',
            '  background: transparent; color: inherit;',
            '}',
            '@media (prefers-color-scheme: dark) {',
            '  #zotero-wps-update-notification {',
            '    background: #2b2a33; color: #fbfbfe; border-color: #52525e;',
            '    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);',
            '  }',
            '  #zotero-wps-update-notification .zwps-toast-secondary {',
            '    border-color: #6b6b78;',
            '  }',
            '}',
            ':root[data-color-scheme="dark"] #zotero-wps-update-notification {',
            '  background: #2b2a33; color: #fbfbfe; border-color: #52525e;',
            '  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);',
            '}',
            ':root[data-color-scheme="dark"] #zotero-wps-update-notification .zwps-toast-secondary {',
            '  border-color: #6b6b78;',
            '}'
        ].join('\n');
        const parent = doc.head || doc.documentElement;
        parent.appendChild(style);
        this._updateStyleNode = style;
    },

    showUpdateNotification: function (info) {
        if (this._closed || !info || !info.newer || !info.latest) {
            return false;
        }
        const state = this.getUpdateState();
        if (!state.available || state.latest !== info.latest) {
            if (this._pendingUpdateNotification === info.latest) {
                this._pendingUpdateNotification = null;
            }
            return false;
        }
        let notified = '';
        try {
            notified = String(
                Zotero.Prefs.get('zotero-wps.updateNotifiedVersion') || '');
        }
        catch (e) {}
        if (notified === info.latest) {
            if (this._pendingUpdateNotification === info.latest) {
                this._pendingUpdateNotification = null;
            }
            return false;
        }
        if (state.nativePending) {
            // Zotero's AddonManager already knows about a pending update, so
            // avoid showing two competing update prompts.
            this._pendingUpdateNotification = null;
            try {
                Zotero.Prefs.set('zotero-wps.updateNotifiedVersion', info.latest);
            }
            catch (e) {}
            return false;
        }
        let win = null;
        try {
            win = Zotero.getMainWindow && Zotero.getMainWindow();
        }
        catch (e) {}
        if (!win || !win.document) {
            this._pendingUpdateNotification = info.latest;
            return false;
        }
        const doc = win.document;
        if (!doc.documentElement || typeof doc.createElementNS !== 'function') {
            this._pendingUpdateNotification = info.latest;
            return false;
        }

        this.closeUpdateNotification();
        this._pendingUpdateNotification = null;
        const htmlNS = 'http://www.w3.org/1999/xhtml';
        const make = function (tag, text) {
            const node = doc.createElementNS(htmlNS, tag);
            if (text != null) {
                node.textContent = text;
            }
            return node;
        };
        const self = this;
        this.ensureUpdateStyles(doc, htmlNS);
        const box = make('div');
        box.id = 'zotero-wps-update-notification';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        box.setAttribute('aria-atomic', 'true');
        const title = make('div', this.t('zotero.update.notificationTitle'));
        title.setAttribute('class', 'zwps-toast-title');
        const body = make('div', this.t('zotero.update.notificationBody', {
            version: info.latest,
            current: this.version
        }));
        body.setAttribute('class', 'zwps-toast-body');
        const hint = make('div', this.t('zotero.update.manualHint'));
        hint.setAttribute('class', 'zwps-toast-hint');
        const actions = make('div');
        actions.setAttribute('class', 'zwps-toast-actions');
        const view = make('button', this.t('zotero.update.view'));
        view.type = 'button';
        view.setAttribute('class', 'zwps-toast-primary');
        view.addEventListener('click', function (event) {
            if (event && event.preventDefault) {
                event.preventDefault();
            }
            self.openUpdatePage();
        });
        const later = make('button', this.t('zotero.update.later'));
        later.type = 'button';
        later.setAttribute('class', 'zwps-toast-secondary');
        later.addEventListener('click', function (event) {
            if (event && event.preventDefault) {
                event.preventDefault();
            }
            self._pendingUpdateNotification = null;
            self.closeUpdateNotification();
        });
        actions.appendChild(view);
        actions.appendChild(later);
        box.appendChild(title);
        box.appendChild(body);
        box.appendChild(hint);
        box.appendChild(actions);
        box.addEventListener('keydown', function (event) {
            if (event && (event.key === 'Escape' || event.key === 'Esc')) {
                if (event.preventDefault) {
                    event.preventDefault();
                }
                self._pendingUpdateNotification = null;
                self.closeUpdateNotification();
            }
        });
        doc.documentElement.appendChild(box);
        this._updateNotification = box;

        const clearTimer = function () {
            if (self._updateNotificationTimer) {
                clearTimeout(self._updateNotificationTimer);
                self._updateNotificationTimer = null;
            }
        };
        const scheduleClose = function (ms) {
            clearTimer();
            self._updateNotificationTimer = setTimeout(function () {
                self._updateNotificationTimer = null;
                self.closeUpdateNotification();
            }, ms);
        };
        scheduleClose(ZOTERO_WPS_UPDATE_NOTIFICATION_TIMEOUT);
        box.addEventListener('mouseenter', clearTimer);
        box.addEventListener('mouseleave', function () {
            scheduleClose(3000);
        });
        box.addEventListener('focusin', clearTimer);
        box.addEventListener('focusout', function () {
            scheduleClose(3000);
        });
        try {
            Zotero.Prefs.set('zotero-wps.updateNotifiedVersion', info.latest);
        }
        catch (e) {}
        return true;
    },

    autoCheckForUpdates: async function () {
        if (this._closed) {
            return null;
        }
        let enabled = true;
        try {
            enabled = Zotero.Prefs.get('zotero-wps.autoUpdateCheck') !== false;
        }
        catch (e) {}
        if (!enabled) {
            return null;
        }
        try {
            const now = Date.now();
            const lastSeconds = Number(
                Zotero.Prefs.get('zotero-wps.updateLastCheck')) || 0;
            const retryAfterSeconds = Number(
                Zotero.Prefs.get('zotero-wps.updateRetryAfter')) || 0;
            if (!this._updateInfo) {
                this.loadUpdateInfo();
            }
            if (lastSeconds > 0
                    && (now - lastSeconds * 1000) < ZOTERO_WPS_UPDATE_CHECK_INTERVAL) {
                if (this._updateInfo && this._updateInfo.newer) {
                    await this.refreshNativeUpdateState(this._updateInfo.latest);
                    if (this._closed) {
                        return null;
                    }
                    this.showUpdateNotification(this._updateInfo);
                }
                return this._updateInfo;
            }
            if (retryAfterSeconds > 0
                    && now < retryAfterSeconds * 1000) {
                return this._updateInfo && this._updateInfo.newer
                    ? this._updateInfo
                    : null;
            }
            const info = await this.checkForUpdates({ officialOnly: true });
            if (this._closed) {
                return null;
            }
            this.recordUpdateInfo(info);
            if (this._updateInfo && this._updateInfo.newer) {
                await this.refreshNativeUpdateState(this._updateInfo.latest);
                if (this._closed) {
                    return null;
                }
                this.showUpdateNotification(this._updateInfo);
            }
            return this._updateInfo;
        }
        catch (e) {
            // Keep the failure silent, but retry after six hours (or on the
            // next launch after that window) instead of waiting a full day.
            if (!this._closed) {
                try {
                    Zotero.Prefs.set('zotero-wps.updateRetryAfter',
                        Math.floor((Date.now() + ZOTERO_WPS_UPDATE_RETRY_DELAY) / 1000));
                }
                catch (err) {}
            }
            return null;
        }
    },

    fetchUpdateInfo: async function (officialOnly) {
        const id = 'zotero-wps@wps-zotero';
        const urls = officialOnly
            ? [ZOTERO_WPS_UPDATE_URLS[0]]
            : ZOTERO_WPS_UPDATE_URLS;
        let lastError = null;
        for (const url of urls) {
            try {
                const response = await Zotero.HTTP.request('GET', url, {
                    timeout: 8000,
                    headers: { 'Cache-Control': 'no-cache' }
                });
                const data = JSON.parse(response.responseText || '{}');
                const entry = data.addons && data.addons[id]
                    && data.addons[id].updates && data.addons[id].updates[0];
                if (!entry || !entry.version) {
                    continue;
                }
                const latest = String(entry.version).trim();
                if (!/^[0-9]+(?:\.[0-9]+){0,3}$/.test(latest)) {
                    continue;
                }
                return {
                    current: this.version,
                    latest: latest,
                    url: this.sanitizeUpdateUrl(entry.update_link)
                        || this.getUpdatePageUrl(),
                    newer: this.compareVersions(latest, this.version) > 0
                };
            }
            catch (e) {
                lastError = e;
            }
        }
        throw lastError || new Error('No update manifest available');
    },

    checkForUpdates: async function (options) {
        const officialOnly = !!(options && options.officialOnly);
        if (this._updateCheckPromise) {
            const shared = this._updateCheckPromise;
            try {
                const result = await shared;
                if (result && result.info) {
                    return result.info;
                }
            }
            catch (e) {
                if (officialOnly) {
                    throw e;
                }
            }
            if (this._updateCheckPromise === shared) {
                this._updateCheckPromise = null;
            }
        }
        const promise = this.fetchUpdateInfo(officialOnly).then(function (info) {
            return { info: info, officialOnly: officialOnly };
        });
        this._updateCheckPromise = promise;
        try {
            const result = await promise;
            return result.info;
        }
        finally {
            if (this._updateCheckPromise === promise) {
                this._updateCheckPromise = null;
            }
        }
    },

    getStatus: async function () {
        const dirs = await this.getAddonDirs();
        const details = [];
        for (let dir of dirs) {
            const foundVersion = await this.getInstalledVersion(dir);
            const complete = await this.isInstalledComplete(dir, foundVersion);
            details.push({
                path: dir,
                installedVersion: complete ? foundVersion : null,
                partialVersion: !complete ? foundVersion : null,
                expectedVersion: this.version
            });
        }
        let port = null;
        try { port = Zotero.Server.port; } catch (e) {}
        const token = this.token || '';
        const update = this.getUpdateState();
        if (update.newer) {
            const native = await this.detectNativePendingUpdate(update.latest);
            this._nativeUpdatePending = !!native.pending;
            this._nativeUpdateVersion = native.version || '';
            update.nativePending = this._nativeUpdatePending;
            update.nativePendingVersion = this._nativeUpdatePending
                ? (this._nativeUpdateVersion || update.latest)
                : '';
        }
        return {
            version: this.version,
            addonVersion: this.addonVersion || this.version,
            port: port,
            dirs: details,
            autoInstall: Zotero.Prefs.get('zotero-wps.autoInstall') !== false,
            autoUpdateCheck: Zotero.Prefs.get('zotero-wps.autoUpdateCheck') !== false,
            update: update,
            keepDialogRaised: Zotero.Prefs.get('zotero-wps.keepDialogRaised') !== false,
            ribbonLayout: this.getRibbonLayout(),
            tokenMasked: token ? token.substring(0, 6) + '…' + token.substring(token.length - 4) : '',
            wpsDetected: await this.detectWpsInstall(),
            heartbeatSeen: !!this._heartbeatSeen,
            lastBeatAge: this._lastBeat ? Date.now() - this._lastBeat : null,
            locale: ['auto', 'en-US', 'zh-CN', 'zh-TW'].includes(this.localeOverride)
                ? this.localeOverride
                : 'auto',
            uiLocale: this.getLocale(),
            inProgress: !!Zotero.HTTPIntegrationClient.inProgress
        };
    }
};
