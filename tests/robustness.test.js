'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

test('WPS bridge exposes heartbeat and stale-transaction recovery', () => {
    const bridge = read('src', 'zotero-plugin', 'content', 'zotero-wps.js');
    assert.match(bridge, /\/wps\/heartbeat/);
    assert.match(bridge, /_lastBeat/);
    assert.match(bridge, /heartbeat timed out/);
    assert.match(bridge, /clearTxState/);
    const wps = read('src', 'wps-addon', 'js', 'util.js');
    assert.match(wps, /startHeartbeat/);
    assert.match(wps, /ensureBridgePort/);
    assert.match(wps, /23131/);
    assert.match(read('src', 'wps-addon', 'js', 'app.js'), /startHeartbeat/);
});

test('WPS dialogs are serialized to avoid WPS closing a newer dialog', () => {
    const app = read('src', 'wps-addon', 'js', 'app.js');
    assert.match(app, /dialogQueue/);
    assert.match(app, /pumpDialogQueue/);
    assert.match(app, /showMessageDialogNow/);
});

test('WPS layout switching uses a custom chooser dialog with a cycling fallback', () => {
    const app = read('src', 'wps-addon', 'js', 'app.js');
    const dialog = read('src', 'wps-addon', 'dialog.html');
    assert.match(app, /hasCustomDialogSupport/);
    assert.match(app, /cycleLayout/);
    assert.match(app, /wps\.dialog\.layoutPrompt/);
    assert.match(app, /onResult:\s*function/);
    assert.match(app, /key \+ '-result'/);
    assert.match(dialog, /id="layout"/);
    assert.match(dialog, /id="layout-options"/);
    assert.match(dialog, /zwps-layout-option/);
    assert.match(dialog, /key \+ '-result'/);
    assert.match(dialog, /chooseLayout/);
    assert.match(dialog, /aria-current/);
    assert.match(dialog, /event\.key === 'Enter' && !data\.layout/);
});

test('installer is idempotent and can create jsaddons when WPS is installed', () => {
    const bridge = read('src', 'zotero-plugin', 'content', 'zotero-wps.js');
    assert.match(bridge, /getAddonDirs\(true\)/);
    assert.match(bridge, /detectWpsInstall/);
    assert.match(bridge, /if \(existing === localized\)/);
    assert.match(bridge, /if \(existing === config\)/);
});

test('preferences expose diagnostics, update checking, and Zotero WPS tab', () => {
    const prefs = read('src', 'zotero-plugin', 'content', 'preferences.xhtml');
    assert.match(prefs, /zwps-diagnostics/);
    assert.match(prefs, /zwps-check-updates/);
    assert.match(read('src', 'wps-addon', 'ribbon.xml'),
        /<tab id="zoteroTab" label="Zotero WPS"/);
    assert.match(read('src', 'zotero-plugin', 'content', 'zotero-wps.js'),
        /checkForUpdates/);
});

test('foreground activation wraps Zotero integration dialogs', () => {
    const bridge = read('src', 'zotero-plugin', 'content', 'zotero-wps.js');
    assert.match(bridge, /applyForegroundActivation/);
    assert.match(bridge, /__zoteroWPSForeground/);
    assert.match(bridge, /Services\.focus/);
});
