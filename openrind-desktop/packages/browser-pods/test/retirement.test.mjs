import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('../../../../', import.meta.url);

test('Claude still starts with stale managed browser credentials and flushes FUSE', { skip: process.platform === 'win32' && '/bin/sh shell runner requires Linux/WSL' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'browser-retirement-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const wrapper = await readFile(new URL('sandboxes/openeral/openeral-claude-fuse.sh', root), 'utf8');
  const claude = join(dir, 'claude-real');
  await writeFile(claude, '#!/bin/sh\n[ -z "${OPENRIND_BROWSER_GRANT:-}" ] || exit 90\n[ -z "${OPENRIND_BROWSER_SERVICE_TOKEN:-}" ] || exit 91\nprintf "%s\\n" "$@" > "$TEST_ARGS"\nexit 7\n', { mode: 0o700 });
  await writeFile(join(dir, 'openrind-shell-fused'), '#!/bin/sh\ncase "$1" in health) echo \'{"state":"writable"}\';; flush-all) echo flush >> "$TEST_FLUSH";; *) exit 98;; esac\n', { mode: 0o700 });
  await writeFile(join(dir, 'wrapper'), wrapper.replaceAll('/usr/local/bin/claude-real', claude));
  const args = join(dir, 'args'); const flush = join(dir, 'flush');
  const result = spawnSync('/bin/sh', [join(dir, 'wrapper'), '--mcp-config', '/user/settings.json'], {
    cwd: dir, encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`,
      OPENRIND_SHELL_RUNTIME_DIR: dir, OPENRIND_SHELL_CLAUDE_HOME: dir, OPENRIND_DESKTOP_CLAUDE_LAUNCH: '1',
      OPENRIND_BROWSER_GRANT: 'stale', OPENRIND_BROWSER_SERVICE_TOKEN: 'stale', TEST_ARGS: args, TEST_FLUSH: flush },
  });
  assert.equal(result.status, 7, result.stderr);
  assert.equal(await readFile(args, 'utf8'), '--mcp-config\n/user/settings.json\n');
  assert.equal(await readFile(flush, 'utf8'), 'flush\n');
});

test('Claude replaces workspace guidance when a direct overwrite fails', { skip: process.platform === 'win32' && '/bin/sh shell runner requires Linux/WSL' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'claude-guidance-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const work = join(dir, 'work');
  await mkdir(work);
  await symlink('/dev/full', join(work, 'CLAUDE.md'));
  const source = await readFile(new URL('sandboxes/openeral/openeral-claude-fuse.sh', root), 'utf8');
  const claude = join(dir, 'claude-real');
  const started = join(dir, 'started');
  await writeFile(claude, '#!/bin/sh\nprintf started > "$TEST_START"\n', { mode: 0o700 });
  await writeFile(join(dir, 'node'), '#!/bin/sh\nprintf writable\n', { mode: 0o700 });
  await writeFile(join(dir, 'openrind-shell-fused'), '#!/bin/sh\ncase "$1" in health) echo \'{"state":"writable"}\';; flush-all) exit 0;; *) exit 98;; esac\n', { mode: 0o700 });
  const wrapper = join(dir, 'wrapper');
  await writeFile(wrapper, source.replaceAll('/usr/local/bin/claude-real', claude).replaceAll('/sandbox/work', work));
  const result = spawnSync('/bin/sh', [wrapper], {
    cwd: dir, encoding: 'utf8', timeout: 10_000,
    env: { PATH: `${dir}:/usr/bin:/bin`, OPENRIND_SHELL_RUNTIME_DIR: dir,
      OPENRIND_SHELL_CLAUDE_HOME: dir, OPENRIND_DESKTOP_CLAUDE_LAUNCH: '1', TEST_START: started },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(started, 'utf8'), 'started');
  assert.match(await readFile(join(work, 'CLAUDE.md'), 'utf8'), /# Openrind Workspace/);
});

test('primary images agree on the sandbox-key authentication contract', async () => {
  const paths = ['Dockerfile.openrind-shell', 'Dockerfile.openeral', 'sandboxes/openeral/Dockerfile'];
  const content = [];
  for (const path of paths) content.push(await readFile(new URL(path, root), 'utf8'));
  assert.equal(content[0], content[1]); assert.equal(content[0], content[2]);
  assert.match(content[0], /fuse-haloop-required-v31-atomic-guidance/);
  assert.match(content[0], /install-agent-browser\.mjs/);
  const skill = await readFile(new URL('.claude/skills/openrind-browser/SKILL.md', root), 'utf8');
  assert.match(skill, /name: openrind-browser/);
});

test('client defaults work without image ENV and preserve explicit conflicts', { skip: process.platform === 'win32' && '/bin/sh shell runner requires Linux/WSL' }, async () => {
  const defaults = new URL('../packaging/client-env.sh', import.meta.url).pathname;
  const run = env => spawnSync('/bin/sh', ['-c', '. "$1"; printf "%s\\n" "$AGENT_BROWSER_PROVIDER" "$KERNEL_ENDPOINT" "$KERNEL_API_KEY" "$AGENT_BROWSER_ACTION_POLICY"', 'test', defaults],
    { env, encoding: 'utf8' });
  const clean = run({ PATH: '/usr/bin:/bin' });
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout, 'kernel\nhttp://127.0.0.1:19300\nopenrind-compat\n/opt/openrind/browser/agent-browser-policy.json\n');
  assert.match(run({ AGENT_BROWSER_PROVIDER: 'wrong' }).stdout, /^wrong\n/);
});

test('Docker context includes the browser-pod image assets', async () => {
  const ignore = (await readFile(new URL('.dockerignore', root), 'utf8')).replace(/\r/g, '');
  for (const path of ['package.json', 'package-lock.json', 'src/**', 'bin/**', 'native/**', 'packaging/**']) {
    assert.ok(ignore.split('\n').includes(`!openrind-desktop/packages/browser-pods/${path}`), path);
  }
});
