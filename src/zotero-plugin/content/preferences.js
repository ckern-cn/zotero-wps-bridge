/* Zotero preference pane for the WPS integration. */
(function () {
    'use strict';

    const COMMUNITY_QQ = '1091139987';
    const COMMUNITY_EMAIL = 'ckern@qq.com';

    let lastStatus = null;
    let paneTranslator = null;

    function plugin() {
        try {
            return Zotero.ZoteroWPS;
        }
        catch (e) {
            return null;
        }
    }

    function detectPaneLocale() {
        if (!window.ZoteroWPSI18n) {
            return 'en-US';
        }
        const candidates = [];
        try {
            if (navigator.languages && navigator.languages.length) {
                candidates.push.apply(candidates, navigator.languages);
            }
            else if (navigator.language) {
                candidates.push(navigator.language);
            }
        }
        catch (e) {}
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

        let fallback = null;
        for (let candidate of candidates) {
            const normalized = window.ZoteroWPSI18n.normalizeLocale(candidate);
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
    }

    function paneT(key, params) {
        if (!paneTranslator && window.ZoteroWPSI18n) {
            paneTranslator = window.ZoteroWPSI18n.createTranslator(
                detectPaneLocale(), 'en-US');
        }
        return paneTranslator ? paneTranslator.t(key, params) : key;
    }

    function T(key, params) {
        const p = plugin();
        if (p) {
            const value = p.t(key, params);
            if (value && value !== key) {
                // If the user explicitly chose a language, the pane must follow
                // that choice. The pane-level fallback below is only for the
                // "automatic" mode, where Zotero can report en-US even though
                // the visible UI is Chinese.
                const explicit = p.localeOverride && p.localeOverride !== 'auto';
                if (!explicit) {
                    const detected = detectPaneLocale();
                    if ((detected === 'zh-CN' || detected === 'zh-TW')
                            && typeof p.getLocale === 'function'
                            && !/^zh/i.test(p.getLocale())) {
                        const localValue = paneT(key, params);
                        if (localValue && localValue !== key) {
                            return localValue;
                        }
                    }
                }
                return value;
            }
        }
        return paneT(key, params);
    }

    function el(id) {
        return document.getElementById(id);
    }

    function setText(id, text, className) {
        const node = el(id);
        if (!node) {
            return;
        }
        node.textContent = text;
        if (className) {
            node.className = className;
        }
    }

    async function copyText(text) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        }
        catch (e) {}
        try {
            const field = document.createElement('textarea');
            field.value = text;
            field.setAttribute('readonly', '');
            field.style.position = 'fixed';
            field.style.opacity = '0';
            document.documentElement.appendChild(field);
            field.select();
            const ok = document.execCommand('copy');
            field.remove();
            return !!ok;
        }
        catch (e) {
            return false;
        }
    }

    function showWarning(text) {
        const node = el('zwps-warning');
        if (!node) {
            return;
        }
        if (text) {
            node.textContent = text;
            node.removeAttribute('hidden');
        }
        else {
            node.setAttribute('hidden', 'hidden');
        }
    }

    function renderUpdateBanner(update) {
        const banner = el('zwps-update-banner');
        if (!banner) {
            return;
        }
        if (!update || !update.available) {
            banner.setAttribute('hidden', 'hidden');
            return;
        }
        const nativePending = !!update.nativePending;
        setText('zwps-update-banner-title',
            T(nativePending
                ? 'zotero.update.nativePendingTitle'
                : 'zotero.update.notificationTitle'));
        setText('zwps-update-banner-message',
            T(nativePending
                ? 'zotero.update.nativePendingBody'
                : 'zotero.update.notificationBody', {
                version: update.latest,
                current: update.current
            }));
        setText('zwps-update-banner-hint', T('zotero.update.manualHint'));
        banner.removeAttribute('hidden');
    }

    function showUpdateResult(kind, info) {
        const box = el('zwps-update-result');
        const text = el('zwps-update-result-text');
        const open = el('zwps-update-open');
        const copy = el('zwps-update-copy');
        if (!box) {
            return;
        }
        if (!kind) {
            box.setAttribute('hidden', 'hidden');
            if (text) {
                text.textContent = '';
            }
            return;
        }
        let message = '';
        let hasActions = false;
        if (kind === 'available') {
            message = T('zotero.prefs.updateResultAvailable', {
                version: info.latest
            });
            hasActions = true;
        }
        else if (kind === 'uptodate') {
            message = T('zotero.prefs.updateUpToDate', {
                version: info.current
            });
        }
        else {
            const reason = info && info.message
                ? info.message
                : T('zotero.prefs.updateCheckFailed');
            message = T('zotero.prefs.updateCheckFailedDetail', {
                message: reason
            });
        }
        if (text) {
            text.textContent = message;
        }
        if (open) {
            if (hasActions) {
                open.removeAttribute('hidden');
            }
            else {
                open.setAttribute('hidden', 'hidden');
            }
        }
        if (copy) {
            copy.textContent = T('zotero.prefs.copyLink');
            if (hasActions) {
                copy.removeAttribute('hidden');
            }
            else {
                copy.setAttribute('hidden', 'hidden');
            }
        }
        box.className = kind === 'failed'
            ? 'zwps-update-result zwps-update-result-error'
            : 'zwps-update-result';
        box.removeAttribute('hidden');
    }

    function applyStaticText() {
        setText('zwps-title', T('zotero.prefs.title'));
        setText('zwps-intro', T('zotero.prefs.intro'));
        setText('zwps-status-label', T('zotero.prefs.statusLabel'));
        setText('zwps-status', T('zotero.prefs.reading'), 'zwps-value');
        setText('zwps-port-label', T('zotero.prefs.portLabel'));
        setText('zwps-token-label', T('zotero.prefs.tokenLabel'));
        setText('zwps-paths-label', T('zotero.prefs.pathsLabel'));
        setText('zwps-install', T('zotero.prefs.install'));
        setText('zwps-uninstall', T('zotero.prefs.uninstall'));
        setText('zwps-uninstall-hint', T('zotero.prefs.uninstallHint'));
        setText('zwps-refresh', T('zotero.prefs.refresh'));
        setText('zwps-open-dir', T('zotero.prefs.openDir'));
        setText('zwps-diagnostics', T('zotero.prefs.diagnostics'));
        setText('zwps-check-updates', T('zotero.prefs.checkUpdates'));
        setText('zwps-force-reset', T('zotero.prefs.forceReset'));
        setText('zwps-update-banner-title', T('zotero.update.notificationTitle'));
        setText('zwps-update-banner-hint', T('zotero.update.manualHint'));
        setText('zwps-update-view', T('zotero.update.view'));
        setText('zwps-update-ignore', T('zotero.prefs.ignoreUpdate'));
        setText('zwps-update-open', T('zotero.prefs.openDownloadPage'));
        setText('zwps-update-copy', T('zotero.prefs.copyLink'));
        setText('zwps-autoinstall-text', T('zotero.prefs.autoInstall'));
        setText('zwps-auto-update-check-text', T('zotero.prefs.autoUpdateCheck'));
        setText('zwps-keep-raised-text', T('zotero.prefs.keepDialogRaised'));
        setText('zwps-language-label', T('zotero.prefs.language'));
        setText('zwps-ribbon-layout-label', T('zotero.prefs.ribbonLayout'));
        setText('zwps-help-title', T('zotero.prefs.helpTitle'));
        setText('zwps-help-1', T('zotero.prefs.help1'));
        setText('zwps-help-2', T('zotero.prefs.help2'));
        setText('zwps-help-3', T('zotero.prefs.help3'));
        setText('zwps-help-4', T('zotero.prefs.help4'));
        setText('zwps-note', T('zotero.prefs.note'));
        setText('zwps-studio', T('zotero.prefs.studio'));
        setText('zwps-contact-title', T('contact.title'));
        setText('zwps-contact-copy', T('contact.copy'));
        setText('zwps-contact-qq-label', T('contact.qqLabel'));
        setText('zwps-contact-qq', COMMUNITY_QQ);
        setText('zwps-contact-email-label', T('contact.emailLabel'));
        setText('zwps-contact-email', COMMUNITY_EMAIL);
        setText('zwps-contact-note', T('contact.note'));
        const contactEmail = el('zwps-contact-email');
        if (contactEmail) {
            contactEmail.href = 'mailto:' + COMMUNITY_EMAIL
                + '?subject=' + encodeURIComponent(T('contact.emailSubject'));
        }
        setText('zwps-donate-title', T('donate.title'));
        setText('zwps-donate-copy', T('donate.copy'));
        setText('zwps-donate-note', T('donate.note'));
        setText('zwps-donate-alipay', T('donate.alipay'));
        setText('zwps-donate-wechat', T('donate.wechat'));
        const p = plugin();
        const base = p && p.rootURI ? p.rootURI + 'content/donate/' : '';
        const alipayQr = el('zwps-donate-alipay-img');
        if (alipayQr) {
            alipayQr.setAttribute('alt', T('donate.alipay'));
            if (base) {
                alipayQr.src = base + 'alipay-qr.png';
            }
        }
        const wechatQr = el('zwps-donate-wechat-img');
        if (wechatQr) {
            wechatQr.setAttribute('alt', T('donate.wechat'));
            if (base) {
                wechatQr.src = base + 'wechat-qr.png';
            }
        }
        setText('zwps-reset-token', T('zotero.prefs.resetToken'));
        setText('zwps-reset-hint', T('zotero.prefs.resetHint'));

        const labels = {
            auto: T('zotero.prefs.languageAuto'),
            'en-US': T('zotero.prefs.languageEn'),
            'zh-CN': T('zotero.prefs.languageZhCN'),
            'zh-TW': T('zotero.prefs.languageZhTW')
        };
        const language = el('zwps-language');
        const options = language
            ? (language.options || language.querySelectorAll('option'))
            : [];
        for (let i = 0; i < options.length; i++) {
            const option = options[i];
            const value = option.getAttribute('value');
            if (labels[value]) {
                option.textContent = labels[value];
            }
        }

        const ribbonLabels = {
            current: T('zotero.prefs.ribbonLayoutCurrent'),
            endnote: T('zotero.prefs.ribbonLayoutEndnote'),
            zotero: T('zotero.prefs.ribbonLayoutZotero')
        };
        const ribbonLayout = el('zwps-ribbon-layout');
        const ribbonOptions = ribbonLayout
            ? (ribbonLayout.options || ribbonLayout.querySelectorAll('option'))
            : [];
        for (let i = 0; i < ribbonOptions.length; i++) {
            const option = ribbonOptions[i];
            const value = option.getAttribute('value');
            if (ribbonLabels[value]) {
                option.textContent = ribbonLabels[value];
            }
        }
    }

    function renderPaths(dirs) {
        const container = el('zwps-paths');
        if (!container) {
            return;
        }
        container.textContent = '';
        if (!dirs.length) {
            container.textContent = T('zotero.prefs.pathsNotFound');
            return;
        }
        const list = document.createElementNS('http://www.w3.org/1999/xhtml', 'ul');
        for (const dir of dirs) {
            const item = document.createElementNS('http://www.w3.org/1999/xhtml', 'li');
            if (dir.installedVersion) {
                item.textContent = T('zotero.prefs.pathInstalled', {
                    path: dir.path,
                    version: dir.installedVersion
                });
                if (dir.installedVersion !== dir.expectedVersion) {
                    item.textContent += ' (' + T('zotero.prefs.pathExpected', {
                        version: dir.expectedVersion
                    }) + ')';
                    item.className = 'zwps-warn';
                }
            }
            else if (dir.partialVersion) {
                item.textContent = T('zotero.prefs.pathPartial', {
                    path: dir.path,
                    version: dir.partialVersion
                });
                item.className = 'zwps-warn';
            }
            else {
                item.textContent = T('zotero.prefs.pathNotInstalled', { path: dir.path });
            }
            list.appendChild(item);
        }
        container.appendChild(list);
    }

    async function refresh() {
        const p = plugin();
        if (!p) {
            setText('zwps-status', T('zotero.prefs.pluginNotLoaded'), 'zwps-bad');
            return;
        }
        try {
            const status = await p.getStatus();
            lastStatus = status;
            const dirs = status.dirs || [];
            const allInstalled = dirs.length > 0
                && dirs.every(function (dir) {
                    return dir.installedVersion === status.version;
                });
            const someInstalled = dirs.some(function (dir) {
                return !!dir.installedVersion || !!dir.partialVersion;
            });

            if (!dirs.length) {
                setText('zwps-status', T('zotero.prefs.noDirsStatus'), 'zwps-warn');
                showWarning(T('zotero.prefs.noDirsWarning'));
            }
            else if (allInstalled) {
                setText('zwps-status', T('zotero.prefs.installedStatus', {
                    version: status.version
                }), 'zwps-ok');
                showWarning('');
            }
            else if (someInstalled) {
                setText('zwps-status', T('zotero.prefs.updateStatus', {
                    version: status.version
                }), 'zwps-warn');
                showWarning(T('zotero.prefs.updateWarning'));
            }
            else {
                setText('zwps-status', T('zotero.prefs.notInstalledStatus'), 'zwps-warn');
                showWarning(T('zotero.prefs.notInstalledWarning'));
            }
            if (status.inProgress) {
                showWarning(T('zotero.prefs.inProgressWarning'));
                setText('zwps-status', T('zotero.prefs.processing'), 'zwps-warn');
            }

            setText('zwps-port', status.port ? String(status.port) : T('zotero.prefs.notStarted'));
            setText('zwps-token', status.tokenMasked || T('zotero.prefs.notSet'));
            renderPaths(dirs);

            const checkbox = el('zwps-autoinstall');
            if (checkbox) {
                checkbox.checked = !!status.autoInstall;
            }
            const autoUpdateCheck = el('zwps-auto-update-check');
            if (autoUpdateCheck) {
                const update = status.update || {};
                autoUpdateCheck.checked = update.enabled !== false;
            }
            renderUpdateBanner(status.update || null);
            const keepRaised = el('zwps-keep-raised');
            if (keepRaised) {
                keepRaised.checked = status.keepDialogRaised !== false;
            }
            const language = el('zwps-language');
            if (language) {
                language.value = status.locale || 'auto';
            }
            const ribbonLayout = el('zwps-ribbon-layout');
            if (ribbonLayout) {
                ribbonLayout.value = status.ribbonLayout || 'current';
            }
        }
        catch (e) {
            Zotero.logError(e);
            setText('zwps-status', T('zotero.prefs.readFailed', { message: e.message }), 'zwps-bad');
        }
    }

    async function withBusy(button, task, failureKey) {
        if (!button) {
            return;
        }
        const oldLabel = button.textContent;
        button.disabled = true;
        button.textContent = T('zotero.prefs.working');
        try {
            await task();
        }
        catch (e) {
            Zotero.logError(e);
            Zotero.alert(null, 'Zotero WPS Bridge', T(failureKey, { message: e.message || String(e) }));
        }
        finally {
            button.disabled = false;
            button.textContent = oldLabel;
            await refresh();
        }
    }

    function confirmDialog(text, button0) {
        try {
            if (Zotero.Prompt && typeof Zotero.Prompt.confirm === 'function') {
                return Zotero.Prompt.confirm({
                    title: 'Zotero WPS Bridge',
                    text: text,
                    button0: button0,
                    button1: T('zotero.prefs.cancel')
                }) === 0;
            }
        }
        catch (e) {
            Zotero.logError(e);
        }
        try {
            return confirm(text);
        }
        catch (e) {
            return false;
        }
    }

    function bind() {
        const p = plugin();
        if (!p) {
            return;
        }

        const install = el('zwps-install');
        if (install) {
            install.addEventListener('click', function () {
                withBusy(install, async function () {
                    const dirs = await p.install();
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.installDone', {
                        dirs: dirs.join('\n')
                    }));
                }, 'zotero.prefs.installFailed');
            });
        }

        const uninstall = el('zwps-uninstall');
        if (uninstall) {
            uninstall.addEventListener('click', function () {
                if (!confirmDialog(T('zotero.prefs.uninstallConfirm'), T('zotero.prefs.remove'))) {
                    return;
                }
                withBusy(uninstall, async function () {
                    await p.uninstall();
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.uninstallDone'));
                }, 'zotero.prefs.uninstallFailed');
            });
        }

        const refreshButton = el('zwps-refresh');
        if (refreshButton) {
            refreshButton.addEventListener('click', refresh);
        }

        const openDir = el('zwps-open-dir');
        if (openDir) {
            openDir.addEventListener('click', function () {
                if (!lastStatus || !lastStatus.dirs || !lastStatus.dirs.length) {
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.openDirNoDir'));
                    return;
                }
                try {
                    Zotero.launchFile(Zotero.File.pathToFile(lastStatus.dirs[0].path));
                }
                catch (e) {
                    Zotero.logError(e);
                }
            });
        }

        const diagnostics = el('zwps-diagnostics');
        if (diagnostics) {
            diagnostics.addEventListener('click', async function () {
                const hint = el('zwps-diagnostics-hint');
                try {
                    const p = plugin();
                    const status = p ? await p.getStatus() : { error: 'plugin not loaded' };
                    const text = JSON.stringify(Object.assign({
                        generatedAt: new Date().toISOString(),
                        zoteroVersion: Zotero.version,
                        platform: Zotero.isWin ? 'win' : (Zotero.isMac ? 'mac' : 'linux'),
                        locale: Zotero.locale
                    }, status), null, 2);
                    const copied = await copyText(text);
                    if (hint) {
                        hint.textContent = T(copied
                            ? 'zotero.prefs.diagnosticsCopied'
                            : 'zotero.prefs.diagnosticsFailed');
                        setTimeout(function () { hint.textContent = ''; }, 4000);
                    }
                }
                catch (e) {
                    Zotero.logError(e);
                    if (hint) {
                        hint.textContent = T('zotero.prefs.diagnosticsFailed');
                    }
                }
            });
        }

        const checkUpdates = el('zwps-check-updates');
        if (checkUpdates) {
            checkUpdates.addEventListener('click', async function () {
                const p = plugin();
                if (!p || typeof p.checkForUpdates !== 'function') {
                    Zotero.alert(null, 'Zotero WPS Bridge',
                        T('zotero.prefs.updateCheckFailed'));
                    return;
                }
                checkUpdates.disabled = true;
                showUpdateResult(null);
                try {
                    const info = await p.checkForUpdates();
                    if (typeof p.recordUpdateInfo === 'function') {
                        p.recordUpdateInfo(info);
                    }
                    if (typeof p.getUpdateState === 'function') {
                        renderUpdateBanner(p.getUpdateState());
                    }
                    showUpdateResult(info.newer ? 'available' : 'uptodate', info);
                }
                catch (e) {
                    Zotero.logError(e);
                    showUpdateResult('failed', {
                        message: e && e.message ? e.message : String(e || '')
                    });
                }
                finally {
                    checkUpdates.disabled = false;
                }
            });
        }

        const updateView = el('zwps-update-view');
        if (updateView) {
            updateView.addEventListener('click', function () {
                const p = plugin();
                if (p && typeof p.openUpdatePage === 'function') {
                    p.openUpdatePage();
                }
            });
        }

        const updateOpen = el('zwps-update-open');
        if (updateOpen) {
            updateOpen.addEventListener('click', function () {
                const p = plugin();
                if (p && typeof p.openUpdatePage === 'function') {
                    p.openUpdatePage();
                }
            });
        }

        const updateCopy = el('zwps-update-copy');
        if (updateCopy) {
            updateCopy.addEventListener('click', async function () {
                const p = plugin();
                const url = p && typeof p.getUpdatePageUrl === 'function'
                    ? p.getUpdatePageUrl()
                    : 'https://zw.ckern.cn/#download';
                const copied = await copyText(url);
                updateCopy.textContent = T(copied
                    ? 'zotero.prefs.linkCopied'
                    : 'zotero.prefs.copyLinkFailed');
                setTimeout(function () {
                    updateCopy.textContent = T('zotero.prefs.copyLink');
                }, 2500);
            });
        }

        const updateIgnore = el('zwps-update-ignore');
        if (updateIgnore) {
            updateIgnore.addEventListener('click', function () {
                const p = plugin();
                if (p && typeof p.ignoreUpdateVersion === 'function') {
                    p.ignoreUpdateVersion();
                }
                if (p && typeof p.getUpdateState === 'function') {
                    renderUpdateBanner(p.getUpdateState());
                }
                else {
                    renderUpdateBanner(null);
                }
            });
        }

        const autoInstall = el('zwps-autoinstall');
        if (autoInstall) {
            autoInstall.addEventListener('change', function () {
                Zotero.Prefs.set('zotero-wps.autoInstall', !!autoInstall.checked);
            });
        }

        const autoUpdateCheck = el('zwps-auto-update-check');
        if (autoUpdateCheck) {
            autoUpdateCheck.addEventListener('change', function () {
                Zotero.Prefs.set('zotero-wps.autoUpdateCheck',
                    !!autoUpdateCheck.checked);
            });
        }

        const keepRaised = el('zwps-keep-raised');
        if (keepRaised) {
            keepRaised.addEventListener('change', function () {
                Zotero.Prefs.set('zotero-wps.keepDialogRaised', !!keepRaised.checked);
            });
        }

        const language = el('zwps-language');
        if (language) {
            language.addEventListener('change', async function () {
                language.disabled = true;
                try {
                    await p.setLocale(language.value);
                    applyStaticText();
                    await refresh();
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.languageChanged'));
                }
                catch (e) {
                    Zotero.logError(e);
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.changeFailed', {
                        message: e.message || String(e)
                    }));
                }
                finally {
                    language.disabled = false;
                }
            });
        }

        const ribbonLayout = el('zwps-ribbon-layout');
        if (ribbonLayout) {
            ribbonLayout.addEventListener('change', async function () {
                ribbonLayout.disabled = true;
                try {
                    await p.setRibbonLayout(ribbonLayout.value);
                    await refresh();
                    Zotero.alert(null, 'Zotero WPS Bridge',
                        T('zotero.prefs.ribbonLayoutChanged'));
                }
                catch (e) {
                    Zotero.logError(e);
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.changeFailed', {
                        message: e.message || String(e)
                    }));
                }
                finally {
                    ribbonLayout.disabled = false;
                }
            });
        }

        const forceReset = el('zwps-force-reset');
        if (forceReset) {
            forceReset.addEventListener('click', function () {
                if (!confirmDialog(T('zotero.prefs.forceResetConfirm'), T('zotero.prefs.forceResetButton'))) {
                    return;
                }
                p.forceReset();
                Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.forceResetDone'));
                refresh();
            });
        }

        const reset = el('zwps-reset-token');
        if (reset) {
            reset.addEventListener('click', function () {
                if (!confirmDialog(T('zotero.prefs.resetConfirm'), T('zotero.prefs.reset'))) {
                    return;
                }
                withBusy(reset, async function () {
                    p.resetToken();
                    try {
                        await p.install();
                    }
                    catch (e) {
                        // The token will be written on the next install if no WPS directory exists.
                    }
                    Zotero.alert(null, 'Zotero WPS Bridge', T('zotero.prefs.resetDone'));
                }, 'zotero.prefs.resetFailed');
            });
        }
    }

    let initAttempts = 0;

    function init() {
        // Wait for both the pane fragment and the plugin object. The pane
        // script can run before the fragment is inserted, while readyState is
        // already "complete", so a DOMContentLoaded listener alone is not
        // enough.
        const hasDom = !!el('zwps-title');
        if ((!hasDom || !plugin()) && initAttempts++ < 100) {
            setTimeout(init, 100);
            return;
        }
        applyStaticText();
        bind();
        refresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    }
    else {
        init();
    }
})();
