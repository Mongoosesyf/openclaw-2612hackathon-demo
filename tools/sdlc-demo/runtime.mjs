import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const kitRoot = realpathSync.native(process.env.SDLC_WORKSPACE
  ? resolve(process.env.SDLC_WORKSPACE, 'tools', 'sdlc-demo')
  : dirname(fileURLToPath(import.meta.url)));
export const repository = 'Mongoosesyf/openclaw-2612hackathon-demo';
export const exhibitBase = 'sdlc/exhibit-public';
export function command(bin, args, options = {}) {
  const result = spawnSync(bin, args, { cwd: kitRoot, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024, ...options });
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.error?.message ?? result.stderr ?? '' };
}
const detected = command('git', ['rev-parse', '--show-toplevel']);
export const repoRoot = detected.code === 0 ? realpathSync.native(detected.stdout.trim()) : null;
export const stateDir = process.env.SDLC_STATE_DIR ? resolve(process.env.SDLC_STATE_DIR) : join(repoRoot ?? kitRoot, '.sdlc-demo');
export function git(args) {
  if (!repoRoot) return { code: 1, stdout: '', stderr: '演示套件尚未接入 Git 仓库。' };
  return command('git', args, { cwd: repoRoot });
}
export function requireGit() {
  if (!repoRoot) throw new Error('需要先将套件接入已克隆的 OpenClaw 仓库。');
}
export function isAudience(repo) {
  return /^demo\/audience-public-[a-z0-9-]+$/.test(repo.branch) &&
    /^(?:https:\/\/github\.com\/|git@github\.com:)Mongoosesyf\/openclaw-2612hackathon-demo(?:\.git)?\/?$/i.test(repo.remote ?? '');
}
export function githubCli() {
  if (process.env.SDLC_GH_BIN) return process.env.SDLC_GH_BIN;
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles;
    if (programFiles) {
      const installed = join(programFiles, 'GitHub CLI', 'gh.exe');
      if (existsSync(installed)) return installed;
    }
  }
  return 'gh';
}
export function pushAudience(branch, head) {
  const targets = git(['remote', 'get-url', '--push', '--all', 'origin']);
  const urls = targets.stdout.trim().split(/\r?\n/);
  if (targets.code || urls.length !== 1 || !isAudience({ branch, remote: urls[0] })) throw new Error('推送地址必须是唯一的指定展台 GitHub 仓库。');
  const cli = githubCli();
  const helper = "!" + "'" + cli.replaceAll('\\', '/').replaceAll("'", "'\\''") + "' auth git-credential";
  return git(['-c', 'credential.helper=', '-c', 'credential.https://github.com.helper=' + helper, 'push', urls[0], head + ':refs/heads/' + branch]);
}
export function getRepo() {
  return {
    branch: git(['branch', '--show-current']).stdout.trim() || (repoRoot ? 'detached HEAD' : '未接入仓库'),
    head: git(['rev-parse', '--verify', 'HEAD']).stdout.trim() || null,
    dirty: Boolean(git(['status', '--porcelain']).stdout.trim()),
    remote: git(['remote', 'get-url', 'origin']).stdout.trim() || null,
  };
}
export function trackedInputs() {
  const walk = (dir) => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]) : [];
  const integration = repoRoot ? [
    ...['.github/workflows/exhibit-public.yml', '.gitignore'].map((name) => join(repoRoot, name)),
  ] : [];
  return [...['src', 'test', 'docs', 'public', 'fixtures'].flatMap((name) => walk(join(kitRoot, name))), ...['AGENTS.md', 'specs.json', 'acceptance.json', 'cli.mjs', 'runtime.mjs', 'delivery.mjs', 'scenarios.mjs', 'operator.mjs', 'server.mjs', 'spec-runner.mjs', 'process-runner.mjs', 'file-runner.mjs'].map((name) => join(kitRoot, name)), ...integration].filter(existsSync).sort();
}
export function contentHash() {
  const hash = createHash('sha256');
  for (const file of trackedInputs()) hash.update(relative(kitRoot, file)).update('\0').update(readFileSync(file));
  return hash.digest('hex');
}
export function save(name, value) {
  mkdirSync(stateDir, { recursive: true });
  const temporary = join(stateDir, randomUUID());
  try {
    writeFileSync(temporary, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n', 'utf8');
    renameSync(temporary, join(stateDir, name));
  } finally {
    rmSync(temporary, { force: true });
  }
}
export function load(name) {
  const file = join(stateDir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}
export function record(stage, status, title, detail = '', evidence = null) {
  const event = { id: randomUUID(), time: new Date().toISOString(), stage, status, title, detail, evidence, head: getRepo().head };
  mkdirSync(stateDir, { recursive: true });
  appendFileSync(join(stateDir, 'events.jsonl'), JSON.stringify(event) + '\n', 'utf8');
  return event;
}
export function getState() {
  const path = join(stateDir, 'events.jsonl');
  const events = existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(-150) : [];
  const currentHash = contentHash();
  const repo = getRepo();
  const repoUrl = 'https://github.com/' + repository;
  if (isAudience(repo)) {
    repo.branchUrl = repoUrl + '/tree/' + repo.branch;
    if (repo.head) repo.commitUrl = repoUrl + '/commit/' + repo.head;
  }
  const fresh = (report) => report ? { ...report, stale: report.hash !== currentHash || report.head !== repo.head || Boolean(report.branch && report.branch !== repo.branch) } : null;
  return {
    repo, workspace: repoRoot, events, ciSyncEnabled: isAudience(repo), operatorEnabled: process.env.SDLC_OPERATOR === '1' && isAudience(repo), spec: (() => {
      const spec = JSON.parse(readFileSync(join(kitRoot, 'specs.json'), 'utf8'));
      return { ...spec, asserts: spec.specs.map((entry) => ({ id: entry.testId, title: entry.spec.split('\n')[0].replace(/^Feature: /, ''), asserts: entry.spec.split('\n').slice(1).map((line) => line.replace(/^Asserts: /, '')) })) };
    })(),
    reports: {
      tests: fresh(load('tests.json')), review: fresh(load('review.json')), commitReview: fresh(load('commit-review.json')),
      reproduction: fresh(load('reproduction.json')), docs: fresh(load('docs.json')),
      build: fresh(load('build.json')), packageTests: fresh(load('package-tests.json')),
      release: fresh(load('release.json')), notes: fresh(load('notes.json')), feedback: fresh(load('feedback.json')),
      issues: load('issues.json'), draft: fresh(load('operator-notes.json')), githubRelease: fresh(load('github-release.json')),
      pushed: fresh(load('push.json')), pullRequest: fresh(load('pull-request.json')),
      ci: (() => { const ci = load('ci.json'); return ci ? { ...ci, stale: ci.head !== repo.head || ci.branch !== repo.branch || repo.dirty } : null; })(),
    },
  };
}
export function reportStamp() {
  return { head: getRepo().head, hash: contentHash(), time: new Date().toISOString() };
}
export function gh(args) {
  const result = command(githubCli(), args, { cwd: repoRoot ?? kitRoot, timeout: 300000 });
  if (result.code !== 0 && /\bENOENT\b/.test(result.stderr)) throw new Error('找不到 GitHub CLI。请安装 gh，或设置 SDLC_GH_BIN 后重启展台。');
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'GitHub CLI 操作失败；请安装 gh 并执行 gh auth login。');
  return result.stdout.trim();
}

export function requireGithubWrite() {
  const permission = gh(['repo', 'view', repository, '--json', 'viewerPermission', '--jq', '.viewerPermission']);
  if (!['WRITE', 'MAINTAIN', 'ADMIN'].includes(permission)) throw new Error('请用具有该仓库写权限的个人账号登录 GitHub CLI。');
}
