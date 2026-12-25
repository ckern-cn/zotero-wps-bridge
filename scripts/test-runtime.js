'use strict';

/*
 * Isolated real-Zotero runtime regression test.
 *
 * Builds the plugin into a temporary directory, starts Zotero with a
 * temporary profile/data directory on a free local port, verifies the real
 * HTTP endpoints and CORS behavior, then asks an injected fixture to exercise
 * plugin shutdown cleanup and quit Zotero.
 *
 * Usage:
 *   npm run test:runtime
 *   ZOTERO_BIN=/path/to/zotero npm run test:runtime
 */

const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(error => error ? reject(error) : resolve(port));
        });
    });
}

function resolveZotero() {
    const explicit = process.env.ZOTERO_BIN;
    if (explicit) {
        if (process.platform === 'linux' && /zotero-bin$/.test(explicit)) {
            const app = process.env.ZOTERO_APP
                || path.resolve(path.dirname(explicit), 'app', 'application.ini');
            if (fs.existsSync(app)) {
                return { command: explicit, prefixArgs: ['-app', app] };
            }
        }
        return { command: explicit, prefixArgs: [] };
    }
    if (process.platform === 'linux') {
        const bin = '/opt/zotero/zotero-bin';
        const app = '/opt/zotero/app/application.ini';
        if (fs.existsSync(bin) && fs.existsSync(app)) {
            return { command: bin, prefixArgs: ['-app', app] };
        }
        const wrapper = '/opt/zotero/zotero';
        if (fs.existsSync(wrapper)) {
            return { command: wrapper, prefixArgs: [] };
        }
    }
    if (process.platform === 'darwin') {
        const app = '/Applications/Zotero.app/Contents/MacOS/zotero';
        if (fs.existsSync(app)) {
            return { command: app, prefixArgs: [] };
        }
    }
    if (process.platform === 'win32') {
        const exe = path.join(process.env.ProgramFiles || '',
            'Zotero', 'zotero.exe');
        if (fs.existsSync(exe)) {
            return { command: exe, prefixArgs: [] };
        }
    }
    throw new Error('Zotero binary not found; set ZOTERO_BIN to the Zotero executable');
}

function request(port, method, pathname, options = {}) {
    return new Promise((resolve, reject) => {
        const headers = Object.assign({}, options.headers || {});
        if (options.body != null && headers['Content-Length'] == null
                && headers['content-length'] == null) {
            headers['Content-Length'] = Buffer.byteLength(options.body);
        }
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: pathname,
            method,
            headers,
            timeout: 5000
        }, res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                body
            }));
        });
        req.on('timeout', () => req.destroy(new Error('HTTP request timed out')));
        req.on('error', reject);
        if (options.body != null) {
            req.write(options.body);
        }
        req.end();
    });
}

function patchBootstrap(extensionDir, config) {
    const bootPath = path.join(extensionDir, 'bootstrap.js');
    const boot = fs.readFileSync(bootPath, 'utf8');
    const needle = '    if (ZoteroWPS) {\n        ZoteroWPS.startup(data);\n    }';
    if (!boot.includes(needle)) {
        throw new Error('Cannot find plugin startup entry in bootstrap.js');
    }
    const injection = [
        needle,
        '    if (ZoteroWPS) {',
        '        try {',
        '            Services.scriptloader.loadSubScript(',
        '                data.rootURI + "content/runtime-fixture.js", {',
        '                    Zotero: Zotero,',
        '                    Services: Services,',
        '                    IOUtils: IOUtils,',
        '                    runtimeConfig: ' + JSON.stringify(config),
        '                }',
        '            );',
        '        }',
        '        catch (e) {',
        '            Zotero.logError(e);',
        '        }',
        '    }'
    ].join('\n');
    fs.writeFileSync(bootPath, boot.replace(needle, injection));
    fs.copyFileSync(
        path.join(ROOT, 'tests', 'runtime-fixture.js'),
        path.join(extensionDir, 'content', 'runtime-fixture.js')
    );
}

async function main() {
    const zotero = resolveZotero();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zotero-wps-runtime-'));
    const buildDir = path.join(tmp, 'build');
    const distDir = path.join(tmp, 'dist');
    const profile = path.join(tmp, 'profile');
    const data = path.join(tmp, 'data');
    const extensionDir = path.join(profile, 'extensions', 'zotero-wps@wps-zotero');
    const readyPath = path.join(tmp, 'ready.json');
    const triggerPath = path.join(tmp, 'trigger');
    const resultPath = path.join(tmp, 'result.json');
    const logPath = path.join(tmp, 'runtime.log');
    let child;
    let logFd;
    const checks = [];
    const check = async (name, fn) => {
        try {
            await fn();
            checks.push({ ok: true, name });
        }
        catch (error) {
            checks.push({ ok: false, name, error: String((error && error.stack) || error) });
        }
    };

    try {
        execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.js')], {
            cwd: ROOT,
            stdio: 'pipe',
            env: Object.assign({}, process.env, {
                UPDATE_URL: '',
                UPDATE_LINK: '',
                UPDATE_LINK_BASE: '',
                BUILD_DIR: buildDir,
                DIST_DIR: distDir
            })
        });
        fs.mkdirSync(path.dirname(extensionDir), { recursive: true });
        fs.mkdirSync(data, { recursive: true });
        fs.cpSync(path.join(buildDir, 'zotero-plugin'), extensionDir, { recursive: true });
        patchBootstrap(extensionDir, { readyPath, triggerPath, resultPath });

        const port = await freePort();
        const preferences = {
            'extensions.zotero.useDataDir': true,
            'extensions.zotero.dataDir': data,
            'extensions.zotero.firstRun2': false,
            'extensions.zotero.firstRunGuidance': false,
            'extensions.autoDisableScopes': 0,
            'extensions.enabledScopes': 15,
            'extensions.update.enabled': false,
            'app.update.auto': false,
            'xpinstall.signatures.required': false,
            'extensions.zotero.httpServer.enabled': true,
            'extensions.zotero.httpServer.port': port,
            'extensions.zotero.zotero-wps.autoInstall': false,
            'extensions.zotero.zotero-wps.autoUpdateCheck': false,
            'extensions.zotero.zotero-wps.locale': 'zh-CN'
        };
        fs.writeFileSync(path.join(profile, 'user.js'),
            Object.entries(preferences).map(([key, value]) =>
                'user_pref(' + JSON.stringify(key) + ', ' + JSON.stringify(value) + ');'
            ).join('\n') + '\n');

        logFd = fs.openSync(logPath, 'w');
        const env = Object.assign({}, process.env, {
            MOZ_ENABLE_WAYLAND: '0',
            MOZ_ALLOW_DOWNGRADE: '1',
            MOZ_LEGACY_PROFILES: '1',
            LANG: 'zh_CN.UTF-8',
            LC_ALL: 'zh_CN.UTF-8'
        });
        delete env.WAYLAND_DISPLAY;
        delete env.DBUS_SESSION_BUS_ADDRESS;
        const args = zotero.prefixArgs.concat([
            '--profile', profile,
            '--new-instance'
        ]);
        child = spawn(zotero.command, args, {
            env,
            stdio: ['ignore', logFd, logFd]
        });
        let exitInfo = null;
        const exited = new Promise(resolve => {
            child.once('exit', (code, signal) => {
                exitInfo = { code, signal };
                resolve(exitInfo);
            });
            child.once('error', error => {
                exitInfo = { error };
                resolve(exitInfo);
            });
        });

        let ping = null;
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
            if (exitInfo) {
                throw new Error('Zotero exited before becoming ready: '
                    + JSON.stringify(exitInfo));
            }
            try {
                const response = await request(port, 'GET', '/wps/ping', {
                    headers: { Origin: 'null' }
                });
                if (response.status === 200) {
                    ping = JSON.parse(response.body);
                    break;
                }
            }
            catch (error) {}
            await sleep(400);
        }
        if (!ping) {
            throw new Error('Timed out waiting for /wps/ping on port ' + port);
        }

        let ready = null;
        const readyDeadline = Date.now() + 15000;
        while (Date.now() < readyDeadline) {
            if (fs.existsSync(readyPath)) {
                ready = JSON.parse(fs.readFileSync(readyPath, 'utf8'));
                break;
            }
            await sleep(100);
        }
        if (!ready || !ready.token) {
            throw new Error('Runtime fixture did not publish a ready file');
        }

        await check('real /wps/ping exposes version and CORS for Origin: null', async () => {
            const response = await request(port, 'GET', '/wps/ping', {
                headers: { Origin: 'null' }
            });
            assert.equal(response.status, 200);
            assert.equal(response.headers['access-control-allow-origin'], 'null');
            assert.match(response.headers['access-control-allow-headers'] || '',
                /X-Zotero-WPS-Token/);
            const json = JSON.parse(response.body);
            assert.equal(json.ok, true);
            assert.equal(json.name, 'zotero-wps');
            assert.equal(json.version, pkg.version);
            assert.ok(json.zoteroVersion, 'Zotero version is reported');
            assert.equal(json.tokenRequired, true);
        });

        await check('real /wps/ping exposes CORS for Origin: file://', async () => {
            const response = await request(port, 'GET', '/wps/ping', {
                headers: { Origin: 'file://' }
            });
            assert.equal(response.status, 200);
            assert.equal(response.headers['access-control-allow-origin'], 'file://');
        });

        await check('Zotero 11 Host validation accepts localhost and rejects other hosts', async () => {
            const local = await request(port, 'GET', '/wps/ping', {
                headers: {
                    Host: 'localhost:' + port,
                    Origin: 'null'
                }
            });
            assert.equal(local.status, 200);
            assert.equal(local.headers['access-control-allow-origin'], 'null');

            const invalid = await request(port, 'GET', '/wps/ping', {
                headers: {
                    Host: 'evil.example',
                    Origin: 'null'
                }
            });
            assert.equal(invalid.status, 400);
            assert.match(invalid.body, /Bad request|Invalid Host header/i);
            assert.equal(invalid.headers['access-control-allow-origin'], undefined);
        });

        await check('untrusted and non-WPS origins do not receive CORS headers', async () => {
            const evil = await request(port, 'GET', '/wps/ping', {
                headers: { Origin: 'https://evil.example' }
            });
            assert.equal(evil.headers['access-control-allow-origin'], undefined);
            // Browser-style requests to non-WPS endpoints are cancelled by
            // Zotero before headers are generated; a non-browser request still
            // verifies that our CORS wrapper only touches /wps/ paths.
            const connector = await request(port, 'GET', '/connector/ping');
            assert.equal(connector.status, 200);
            assert.equal(connector.headers['access-control-allow-origin'], undefined);
        });

        await check('OPTIONS preflight for /wps/* returns CORS headers', async () => {
            const response = await request(port, 'OPTIONS', '/wps/ping', {
                headers: {
                    Origin: 'null',
                    'Access-Control-Request-Method': 'POST',
                    'Access-Control-Request-Headers': 'content-type,x-zotero-wps-token'
                }
            });
            assert.equal(response.status, 200);
            assert.equal(response.headers['access-control-allow-origin'], 'null');
            assert.match(response.headers['access-control-allow-methods'] || '', /POST/);
        });

        await check('token enforcement rejects missing and invalid tokens on POST endpoints', async () => {
            const missing = await request(port, 'POST', '/wps/heartbeat', {
                headers: {
                    Origin: 'null',
                    'Content-Type': 'application/json'
                },
                body: '{}'
            });
            assert.equal(missing.status, 403);

            const wrong = await request(port, 'POST', '/wps/heartbeat', {
                headers: {
                    Origin: 'null',
                    'Content-Type': 'application/json',
                    'X-Zotero-WPS-Token': 'not-the-token'
                },
                body: JSON.stringify({ token: 'not-the-token' })
            });
            assert.equal(wrong.status, 403);
        });

        await check('heartbeat, status, reset, and input validation work with token', async () => {
            const headers = {
                Origin: 'null',
                'Content-Type': 'application/json',
                'X-Zotero-WPS-Token': ready.token
            };
            const beat = await request(port, 'POST', '/wps/heartbeat', {
                headers,
                body: JSON.stringify({ token: ready.token, docId: 'runtime-doc' })
            });
            assert.equal(beat.status, 200);
            assert.equal(JSON.parse(beat.body).ok, true);

            const status = await request(port, 'POST', '/wps/status', {
                headers,
                body: JSON.stringify({ token: ready.token })
            });
            assert.equal(status.status, 200);
            const statusJson = JSON.parse(status.body);
            assert.equal(statusJson.version, pkg.version);

            const missing = await request(port, 'POST', '/wps/execCommand', {
                headers,
                body: JSON.stringify({ token: ready.token })
            });
            assert.equal(missing.status, 400);

            const layout = await request(port, 'POST', '/wps/layout', {
                headers,
                body: JSON.stringify({ token: ready.token, layout: 'invalid' })
            });
            assert.equal(layout.status, 400);

            const reset = await request(port, 'POST', '/wps/reset', {
                headers,
                body: JSON.stringify({ token: ready.token })
            });
            assert.equal(reset.status, 200);
            assert.equal(JSON.parse(reset.body).ok, true);
        });

        fs.writeFileSync(triggerPath, 'done');
        const exit = await Promise.race([
            exited,
            sleep(30000).then(() => ({ timeout: true }))
        ]);
        if (exit.timeout) {
            throw new Error('Zotero did not exit after the fixture completed');
        }
        if (!fs.existsSync(resultPath)) {
            throw new Error('Runtime fixture did not write a result file');
        }
        const fixtureResult = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
        if (!fixtureResult.ok) {
            throw new Error('Runtime fixture failed: '
                + (fixtureResult.error || 'unknown error'));
        }
        for (const name of fixtureResult.checks || []) {
            checks.push({ ok: true, name: 'fixture: ' + name });
        }

        const failed = checks.filter(item => !item.ok);
        const summary = {
            ok: failed.length === 0,
            zoteroVersion: fixtureResult.zoteroVersion || ping.zoteroVersion,
            pluginVersion: fixtureResult.pluginVersion || ping.version,
            checks: checks.length,
            passed: checks.length - failed.length,
            failed: failed.length
        };
        console.log(JSON.stringify({
            ...summary,
            details: checks
        }, null, 2));
        if (failed.length) {
            process.exitCode = 1;
        }
    }
    catch (error) {
        console.error('Runtime test failed: ' + ((error && error.stack) || error));
        console.error('Debug directory kept at: ' + tmp);
        if (fs.existsSync(logPath)) {
            const log = fs.readFileSync(logPath, 'utf8');
            console.error('--- Zotero log tail ---');
            console.error(log.split(/\r?\n/).slice(-40).join('\n'));
        }
        process.exitCode = 1;
    }
    finally {
        try {
            if (child && child.exitCode === null && !child.killed) {
                child.kill('SIGTERM');
            }
        }
        catch (error) {}
        try {
            if (logFd !== undefined) {
                fs.closeSync(logFd);
            }
        }
        catch (error) {}
        if (process.exitCode) {
            // Keep the debug directory for inspection on failure.
        }
        else {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) {}
        }
    }
}

main();
