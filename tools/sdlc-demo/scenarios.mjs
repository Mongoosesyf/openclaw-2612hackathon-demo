import { artifactBytes } from './delivery.mjs';
import { exhibitBase, getRepo, git, load, record, reportStamp, save } from './runtime.mjs';

export const feedbackSamples = [
  { id: 'FB-01', source: '用户反馈', title: '国际电话脱敏不一致', detail: '历史合成样例保留了国际电话原文。', reproduction: 'INTERNATIONAL-PHONE', tag: '缺陷', priority: 'P1', reason: '涉及输出隐私。' },
  { id: 'FB-02', source: '自动化测试', title: '批量处理变慢', detail: '合成样例反馈处理耗时增加。', tag: '稳定性', priority: 'P2', reason: '影响处理体验。' },
  { id: 'FB-03', source: '观众建议', title: '希望补充字段说明', detail: '希望快速理解标签与优先级字段。', tag: '文档', priority: 'P3', reason: '属于可读性改进。' },
];

export function feedback() {
  const release = load('release.json');
  if (!release) throw new Error('请先发布一个本机版本。');
  const report = { ...reportStamp(), digest: release.digest, kind: 'rules', items: feedbackSamples };
  save('feedback.json', report);
  record('feedback', 'passed', '规则已为合成反馈打标');
  return report;
}

export function draftNotes() {
  const repo = getRepo();
  const stamp = reportStamp();
  const candidate = load('build.json');
  const tested = load('package-tests.json');
  if (candidate?.hash !== stamp.hash || candidate?.head !== stamp.head ||
      tested?.digest !== candidate.digest || tested.failed || tested.total < 1 || tested.passed !== tested.total) {
    throw new Error('请先验收当前产物，再起草 Changelog。');
  }
  artifactBytes(candidate);
  const base = [exhibitBase, 'origin/' + exhibitBase].find((ref) => git(['rev-parse', '--verify', ref + '^{commit}']).code === 0);
  if (!base) throw new Error('请先获取展台基线分支。');
  const diff = git(['diff', '--name-only', base, '--', 'tools/sdlc-demo/']);
  if (diff.code) throw new Error('无法读取观众分支差异。');
  const paths = diff.stdout.trim().split(/\r?\n/).filter(Boolean);
  const commits = git(['log', '-6', '--format=%h %s', base + '..HEAD', '--', 'tools/sdlc-demo/']).stdout.trim();
  const lines = ['## ' + repo.branch, '', '工作区提交 ' + (repo.head ?? '未提交'), '验收 ' + tested.passed + '/' + tested.total];
  if (repo.dirty) lines.push('当前快照含未提交改动。');
  if (commits) lines.push('', '### 提交', ...commits.split(/\r?\n/).map((line) => '- ' + line));
  if (paths.length) lines.push('', '### 改动文件', ...paths.map((path) => '- ' + path));
  const report = {
    ...stamp, branch: repo.branch, digest: candidate.digest, text: lines.join('\n'), kind: 'template',
    transcript: ['$ git diff --name-only · 读取分支改动', '载入包内验收结果 · ' + tested.passed + '/' + tested.total, '已生成可编辑的 Changelog 草稿'],
  };
  save('notes.json', report);
  record('docs', 'passed', '基于版本和测试证据生成 Changelog 草稿');
  return report;
}

export function saveReleaseNotes(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 7000) throw new Error('请输入 1 到 7000 字符的 Changelog。');
  const report = { ...reportStamp(), branch: getRepo().branch, text: text.trim() };
  save('operator-notes.json', report);
  return report;
}
