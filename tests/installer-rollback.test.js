'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const PLUGIN_SOURCE = fs.readFileSync(
    path.join(ROOT, 'src', 'zotero-plugin', 'content', 'zotero-wps.js'), 'utf8');

function createMemoryFS() {
    const files = new Map();
    const dirs = new Set(['/']);
    const api = {
        files,
        dirs,
        failWrite: null,
        failMove: null
    };
    const parent = value => {
        const normalized = path.posix.normalize(value);
        const result = path.posix.dirname(normalized);
        return result === '.' ? '/' : result;
    };
    const ensureDir = dir => {
        let current = '';
        for (const part of path.posix.normalize(dir).split('/')) {
            if (!part) {
                continue;
            }
            current += '/' + part;
            dirs.add(current);
        }
    };
    const hasChildren = dir => {
        for (const file of files.keys()) {
            if (file !== dir && file.startsWith(dir + '/')) {
                return true;
            }
        }
        for (const child of dirs) {
            if (child !== dir && child.startsWith(dir + '/')) {
                return true;
            }
        }
        return false;
    };
    const removePath = (target, recursive) => {
        target = path.posix.normalize(target);
        if (files.has(target)) {
            files.delete(target);
            return;
        }
        if (!dirs.has(target)) {
            return;
        }
        if (!recursive && hasChildren(target)) {
            throw new Error('Directory not empty: ' + target);
        }
        for (const file of Array.from(files.keys())) {
            if (file.startsWith(target + '/')) {
                files.delete(file);
            }
        }
        for (const dir of Array.from(dirs)) {
            if (dir === target || dir.startsWith(target + '/')) {
                dirs.delete(dir);
            }
        }
    };
    const copyEntry = (source, dest) => {
        source = path.posix.normalize(source);
        dest = path.posix.normalize(dest);
        ensureDir(parent(dest));
        if (files.has(source)) {
            files.set(dest, Buffer.from(files.get(source)));
            return;
        }
        if (!dirs.has(source)) {
            throw new Error('Source not found: ' + source);
        }
        dirs.add(dest);
        for (const dir of Array.from(dirs)) {
            if (dir.startsWith(source + '/')) {
                dirs.add(dest + dir.slice(source.length));
            }
        }
        for (const [file, data] of Array.from(files.entries())) {
            if (file.startsWith(source + '/')) {
                files.set(dest + file.slice(source.length), Buffer.from(data));
            }
        }
    };

    api.IOUtils = {
        async exists(target) {
            target = path.posix.normalize(target);
            return files.has(target) || dirs.has(target);
        },
        async makeDirectory(target, options) {
            target = path.posix.normalize(target);
            if (!options || !options.createAncestors) {
                if (!dirs.has(parent(target))) {
                    throw new Error('Parent missing: ' + target);
                }
            }
            ensureDir(target);
        },
        async write(target, bytes) {
            target = path.posix.normalize(target);
            if (!dirs.has(parent(target))) {
                throw new Error('Parent missing: ' + target);
            }
            files.set(target, Buffer.from(bytes));
        },
        async writeUTF8(target, text) {
            target = path.posix.normalize(target);
            if (api.failWrite) {
                const error = api.failWrite(target);
                if (error) {
                    throw error;
                }
            }
            if (!dirs.has(parent(target))) {
                throw new Error('Parent missing: ' + target);
            }
            files.set(target, Buffer.from(String(text), 'utf8'));
        },
        async readUTF8(target) {
            target = path.posix.normalize(target);
            if (!files.has(target)) {
                throw new Error('File not found: ' + target);
            }
            return files.get(target).toString('utf8');
        },
        async getChildren(target) {
            target = path.posix.normalize(target);
            const result = [];
            for (const file of files.keys()) {
                if (parent(file) === target) {
                    result.push(file);
                }
            }
            for (const dir of dirs) {
                if (dir !== target && parent(dir) === target) {
                    result.push(dir);
                }
            }
            return result;
        },
        async remove(target, options) {
            options = options || {};
            target = path.posix.normalize(target);
            if (!files.has(target) && !dirs.has(target) && target !== '/') {
                if (options.ignoreAbsent) {
                    return;
                }
                throw new Error('Not found: ' + target);
            }
            removePath(target, !!options.recursive);
        },
        async move(source, dest) {
            if (api.failMove) {
                const error = api.failMove(source, dest);
                if (error) {
                    throw error;
                }
            }
            copyEntry(source, dest);
            removePath(source, true);
        },
        async setPermissions() {}
    };
    api.PathUtils = {
        join(...parts) {
            return path.posix.normalize(path.posix.join(...parts));
        },
        parent,
        filename(value) {
            return path.posix.basename(value);
        }
    };
    return api;
}

function loadPlugin(fsMock) {
    let random = 0;
    const logs = [];
    const zotero = {
        isWin: false,
        logError: error => { logs.push(error); },
        debug: () => {},
        Server: { port: 23119 },
        Prefs: {
            get: () => undefined,
            set: () => {},
            clear: () => {}
        },
        Utilities: {
            randomString: length => 'r'.repeat(length) + (++random)
        }
    };
    const context = vm.createContext({
        console,
        Zotero: zotero,
        ZoteroWPSGlobal: {},
        IOUtils: fsMock.IOUtils,
        PathUtils: fsMock.PathUtils,
        atob: value => Buffer.from(String(value), 'base64').toString('binary'),
        TextDecoder,
        Uint8Array,
        Promise,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Date
    });
    vm.runInContext(PLUGIN_SOURCE, context, { filename: 'zotero-wps.js' });
    const plugin = context.ZoteroWPS;
    plugin.addonFiles = {
        'a.txt': Buffer.from('new').toString('base64'),
        'ribbon.xml': Buffer.from('<ribbon/>').toString('base64')
    };
    return { plugin, logs };
}

function setupExistingInstall(fsMock, version) {
    const dir = '/wps';
    const target = dir + '/zotero-wps_' + version;
    fsMock.IOUtils.makeDirectory(target, { createAncestors: true });
    fsMock.files.set(target + '/a.txt', Buffer.from('old'));
    fsMock.dirs.add(target + '/js');
    fsMock.files.set(target + '/ribbon.xml', Buffer.from('<old-ribbon/>'));
    fsMock.files.set(target + '/js/config.js', Buffer.from('old-config'));
    const registries = {
        'publish.xml': '<jsplugins>\n    <jsplugin name="zotero-wps" type="wps" url="zotero-wps_0.2.12" version="0.2.12"/>\n</jsplugins>\n',
        'jsplugins.xml': '<jsplugins>\n    <jsplugin name="zotero-wps" type="wps" url="zotero-wps_0.2.12" version="0.2.12"/>\n</jsplugins>\n',
        'authwebsite.xml': '<websites>\n    <website origin="null" name="zotero-wps" status="enable"/>\n</websites>\n'
    };
    for (const [name, text] of Object.entries(registries)) {
        fsMock.files.set(dir + '/' + name, Buffer.from(text));
    }
    return { dir, target, registries };
}

function transientEntries(fsMock) {
    return Array.from(fsMock.files.keys()).concat(Array.from(fsMock.dirs))
        .filter(value => /\.zotero-wps-(staging|backup)-/.test(value));
}

test('installer restores previous add-in when moving the new copy fails', async () => {
    const fsMock = createMemoryFS();
    const { plugin } = loadPlugin(fsMock);
    const { dir, target, registries } = setupExistingInstall(fsMock, plugin.version);
    fsMock.failMove = (source, dest) => {
        if (source.indexOf('.zotero-wps-staging-') >= 0
                && dest === target) {
            return new Error('disk full');
        }
        return null;
    };

    await assert.rejects(plugin.installToDir(dir), /disk full/);
    assert.equal(fsMock.files.get(target + '/a.txt').toString(), 'old');
    assert.equal(fsMock.files.get(target + '/ribbon.xml').toString(),
        '<old-ribbon/>');
    assert.equal(fsMock.files.get(target + '/js/config.js').toString(),
        'old-config');
    assert.deepEqual(transientEntries(fsMock), []);
    for (const [name, text] of Object.entries(registries)) {
        assert.equal(fsMock.files.get(dir + '/' + name).toString(), text);
    }
});

test('installer rolls back directory and registry files on registry failure', async () => {
    const fsMock = createMemoryFS();
    const { plugin } = loadPlugin(fsMock);
    const { dir, target, registries } = setupExistingInstall(fsMock, plugin.version);
    let failed = false;
    fsMock.failWrite = p => {
        if (!failed && p.endsWith('/authwebsite.xml')) {
            failed = true;
            return new Error('read-only');
        }
        return null;
    };

    await assert.rejects(plugin.installToDir(dir), /read-only/);
    assert.equal(fsMock.files.get(target + '/a.txt').toString(), 'old');
    assert.equal(fsMock.files.get(target + '/ribbon.xml').toString(),
        '<old-ribbon/>');
    for (const [name, text] of Object.entries(registries)) {
        assert.equal(fsMock.files.get(dir + '/' + name).toString(), text,
            name + ' should be restored after registry failure');
    }
    assert.deepEqual(transientEntries(fsMock), []);

    fsMock.failWrite = null;
    const installed = await plugin.installToDir(dir);
    assert.equal(installed, target);
    assert.equal(fsMock.files.get(target + '/a.txt').toString(), 'new');
    assert.deepEqual(transientEntries(fsMock), []);
    assert.ok(fsMock.files.get(dir + '/publish.xml').toString()
        .includes('zotero-wps_' + plugin.version));
    assert.match(fsMock.files.get(dir + '/authwebsite.xml').toString(),
        /name="zotero-wps"/);
});
