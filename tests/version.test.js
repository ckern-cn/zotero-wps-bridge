'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'zotero-plugin', 'manifest.json'), 'utf8'));
const zoteroApp = manifest.applications.zotero;

function read(...parts) {
    return fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
}

test('version is synchronized across build metadata and runtime fallbacks', () => {
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.version, pkg.version);

    assert.match(read('src', 'zotero-plugin', 'content', 'zotero-wps.js'),
        new RegExp("version:\\s*'" + pkg.version.replace(/\./g, '\\.') + "'"));
    assert.match(read('src', 'wps-addon', 'js', 'config.js'),
        new RegExp("addonVersion:\\s*'" + pkg.version.replace(/\./g, '\\.') + "'"));
    assert.match(read('src', 'wps-addon', 'js', 'app.js'),
        new RegExp("cfg\\.addonVersion\\s*\\|\\|\\s*'" + pkg.version.replace(/\./g, '\\.') + "'"));

    const changelog = read('CHANGELOG.md');
    const firstHeading = /^##\s+(\S+)/m.exec(changelog);
    assert.ok(firstHeading, 'CHANGELOG must contain a version heading');
    assert.equal(firstHeading[1], pkg.version,
        'the newest CHANGELOG entry must match package.json');
});

test('plugin identity and Zotero compatibility range stay stable', () => {
    assert.equal(zoteroApp.id, 'zotero-wps@wps-zotero');
    assert.equal(zoteroApp.strict_min_version, '7.0');
    assert.equal(zoteroApp.strict_max_version, '11.9.9');

    const compareVersions = (left, right) => {
        const a = left.split('.').map(Number);
        const b = right.split('.').map(Number);
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
            const diff = (a[i] || 0) - (b[i] || 0);
            if (diff) {
                return diff;
            }
        }
        return 0;
    };
    const withinRange = value => compareVersions(value, zoteroApp.strict_min_version) >= 0
        && compareVersions(value, zoteroApp.strict_max_version) <= 0;
    assert.ok(withinRange('7.0'), 'plugin should still support Zotero 7');
    assert.ok(withinRange('10.0.11'), 'plugin should still support Zotero 10');
    assert.ok(withinRange('11.0'), 'plugin must support Zotero 11');
    assert.ok(withinRange('11.9.9'), 'Zotero 11 compatibility range');
    assert.equal(withinRange('12.0'), false, 'future unsupported major version');
});

test('update_url is an HTTPS JSON manifest URL', () => {
    assert.ok(zoteroApp.update_url, 'Zotero 10 requires update_url');
    const url = new URL(zoteroApp.update_url);
    assert.equal(url.protocol, 'https:');
    assert.ok(url.hostname, 'update_url must include a host');
    assert.match(url.pathname, /\.json$/);
});

test('user-facing documentation references the current version', () => {
    const version = pkg.version;
    const files = {
        'docs/install-linux.md': ['Zotero WPS Bridge ' + version,
            'zotero-wps_' + version],
        'docs/gui-test-checklist.md': [version],
        'docs/updates.md': [version],
        'docs/architecture.md': ['addonVersion: "' + version + '"']
    };
    for (const [file, needles] of Object.entries(files)) {
        const text = read(file);
        for (const needle of needles) {
            assert.ok(text.includes(needle), file + ' should mention ' + needle);
        }
    }
});
