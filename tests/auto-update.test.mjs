import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GITHUB_URL = 'https://github.com/Chih-Kai-Wang/native-read.git';

// A copy of the install, a stand-in for GitHub's repository, and a stand-in for its check results
function createInstall(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nr-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const upstream = path.join(dir, 'upstream');
  const install = path.join(dir, 'my install');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(upstream, 'scripts'), { recursive: true });
  fs.mkdirSync(bin);
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: dir, CHECKS: path.join(dir, 'checks.json'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${upstream}.insteadOf`, GIT_CONFIG_VALUE_0: GITHUB_URL,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.test'
  };
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\ncat "$CHECKS"\n', { mode: 0o755 });
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const release = (version) => {
    fs.writeFileSync(path.join(upstream, 'manifest.json'), `{\n  "version": "${version}"\n}\n`);
    git(upstream, 'add', '-A');
    git(upstream, 'commit', '-qm', version);
  };
  fs.copyFileSync(path.join(REPO_ROOT, 'scripts/auto-update.sh'), path.join(upstream, 'scripts/auto-update.sh'));
  git(upstream, 'init', '-q', '-b', 'main');
  release('1.0.0');
  git(dir, 'clone', '-q', GITHUB_URL, install);
  return {
    install,
    release,
    git: (...args) => git(install, ...args),
    checks: (...conclusions) => fs.writeFileSync(env.CHECKS, JSON.stringify({ check_runs: conclusions.map((conclusion) => ({ name: 'verify', conclusion })) }, null, 2)),
    run: (command = 'run') => {
      const { stdout, stderr } = spawnSync('sh', [path.join(install, 'scripts/auto-update.sh'), command], { env, encoding: 'utf8', cwd: dir });
      return stdout + stderr;
    },
    version: () => JSON.parse(fs.readFileSync(path.join(install, 'manifest.json'), 'utf8')).version
  };
}

test('the folder moves forward only to a release that passed its checks', { skip: process.platform === 'win32' }, (t) => {
  const env = createInstall(t);
  assert.equal(env.run(), '', 'nothing to do, nothing to say');
  fs.writeFileSync(path.join(env.install, '../upstream/note.txt'), 'no new version');
  env.release('1.0.0');
  env.checks('success');
  assert.equal(env.run(), '', 'Chrome would not switch over without a new version');
  env.release('1.1.0');
  for (const conclusions of [[], [null], ['failure'], ['success', 'failure']]) {
    env.checks(...conclusions);
    assert.match(env.run(), /waiting/);
    assert.equal(env.version(), '1.0.0', JSON.stringify(conclusions));
  }
  env.checks('success');
  assert.match(env.run(), /updated to 1\.1\.0/);
  assert.equal(env.version(), '1.1.0');
  env.release('1.10.0');
  assert.match(env.run(), /updated to 1\.10\.0/);
});

test('a folder somebody is working in is never touched', { skip: process.platform === 'win32' }, (t) => {
  const env = createInstall(t);
  env.release('1.1.0');
  env.checks('success');
  fs.appendFileSync(path.join(env.install, 'manifest.json'), '\n');
  assert.match(env.run(), /local changes/);
  env.git('checkout', '-q', '--', 'manifest.json');
  env.git('checkout', '-qb', 'work');
  assert.match(env.run(), /not on main/);
  if (process.platform === 'darwin') assert.match(env.run('install'), /Not set up: this folder is not on main/);
  env.git('checkout', '-q', 'main');
  env.git('commit', '-q', '--allow-empty', '-m', 'mine');
  assert.match(env.run(), /commits GitHub does not/);
  env.git('reset', '-q', '--hard', 'HEAD~1');
  env.git('config', 'remote.origin.url', 'https://github.com/someone-else/native-read.git');
  assert.match(env.run(), /origin is not/);
  assert.equal(env.version(), '1.0.0');
});

function loadSelfUpdate({ onDisk, contexts = [], tabs = [], checkForUpdates = true, stored = {} }) {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'background/service-worker.js'), 'utf8');
  const code = source.slice(source.indexOf("const SELF_UPDATE_TRIED_KEY"));
  assert.ok(code.length > 500);
  const calls = { reloads: 0, connect: [] };
  const context = {
    setTimeout: (fn) => setTimeout(fn, 0),
    getSettings: async () => ({ checkForUpdates }),
    fetch: async () => ({ json: async () => ({ version: onDisk }) }),
    chrome: {
      runtime: {
        getURL: (file) => file,
        getManifest: () => ({ version: '3.0.0' }),
        getContexts: async () => [{ contextType: 'BACKGROUND' }, ...contexts.map((contextType) => ({ contextType }))],
        onConnect: { addListener: (fn) => calls.connect.push(fn) },
        reload: () => { calls.reloads += 1; }
      },
      storage: { local: { get: async () => stored, set: async (patch) => Object.assign(stored, patch) } },
      tabs: {
        onUpdated: { addListener() {} },
        query: async () => tabs.map((status, id) => ({ id, status })),
        sendMessage: async (id) => {
          if (!tabs[id]) throw new Error('no receiver');
          return tabs[id];
        }
      }
    }
  };
  vm.runInNewContext(code, context);
  return { calls, stored, check: async () => { await context.maybeSelfUpdate(); return calls.reloads; } };
}

test('a newer version in the folder is applied once, and only while nothing is in use', async () => {
  const reloads = (options) => loadSelfUpdate({ onDisk: '3.0.1', ...options }).check();
  assert.equal(await reloads({ tabs: [null, null] }), 1);
  assert.equal(await reloads({ onDisk: '3.0.0' }), 0);
  assert.equal(await reloads({ onDisk: '2.9.9' }), 0);
  assert.equal(await reloads({ onDisk: '3.0.1-<b>' }), 0);
  assert.equal(await reloads({ contexts: ['TAB'] }), 0, 'an open PDF would be closed');
  assert.equal(await reloads({ tabs: [{ totalTranslated: 4, totalDetected: 9 }] }), 0, 'a translated page is being read');
  assert.equal(await reloads({ tabs: [{ totalTranslated: 0, totalDetected: 0 }] }), 0, 'a selection or image may be in progress');
  assert.equal(await reloads({ checkForUpdates: false }), 0);
  assert.equal(await reloads({ stored: { nr_self_update_v1: '3.0.1' } }), 0, 'never twice for one version');

  const busy = loadSelfUpdate({ onDisk: '3.0.1' });
  busy.calls.connect[0]({ onDisconnect: { addListener() {} } });
  assert.equal(await busy.check(), 0);
});
