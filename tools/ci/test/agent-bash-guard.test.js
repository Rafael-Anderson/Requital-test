'use strict';
// The PreToolUse guard behind the Haiku helper sub-agents (.claude/agents).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GUARD = path.join(__dirname, '..', '..', '..', '.claude', 'hooks', 'agent-bash-guard.js');
const { check } = require(GUARD);
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('scout allows read-only sweeps', () => {
  for (const c of [
    'grep -rn "trimDecimal" backend/src | head -20',
    'git log --oneline -5 && git show HEAD --stat',
    "sed -n '10,40p' backend/src/main.ts",
    'find storefront -name "*.tsx" -not -path "*/node_modules/*" | wc -l',
    'curl -sL https://noon-docs.noonpartners.dev/llms.txt | head -50',
    'ls backend/src 2>/dev/null',
  ]) assert.strictEqual(check('scout', bash(c)), null, c);
});

test('scout refuses anything that writes or runs code', () => {
  for (const c of [
    'echo x > backend/src/a.ts',
    'sed -i s/a/b/ file.ts',
    'git commit -am x',
    'git push origin main',
    'npm test',
    'rm -rf dist',
    'find . -name x -delete',
    'curl -X POST https://example.com',
    'curl -o out.html https://example.com',
    'node -e "require(\'fs\').writeFileSync(\'x\',\'y\')"',
    'cat $(echo /etc/passwd)',
    'ls | xargs rm',
  ]) assert.notStrictEqual(check('scout', bash(c)), null, c);
});

test('runner allows tests, lint, builds and screenshots', () => {
  for (const c of [
    'cd backend && npm run test:e2e -- url-redirects 2>&1 | tail -40',
    'node tools/check-lint-baseline.js admin',
    'cd storefront && npx vitest run lib/search > /tmp/out.txt 2>&1',
    'cd admin && npx tsc --noEmit',
    'cd e2e && npm ci',
    'node --test tools/ci/test/*.test.js',
  ]) assert.strictEqual(check('runner', bash(c)), null, c);
});

test('runner refuses git writes, remotes, VPS, deploys and edits', () => {
  for (const c of [
    'git commit -m x',
    'git -C /home/user/Requital-test push origin HEAD',
    'git checkout main',
    'gh pr merge 12',
    'ssh root@1.2.3.4 ls',
    'bash tools/deploy/deploy.sh deploy abc',
    'curl -X POST https://api.github.com/repos/x/y/dispatches',
    'npm install left-pad',
    "sed -i 's/a/b/' x.ts",
    'rm -rf backend/dist',
    'sudo -u deploy pm2 restart all',
  ]) assert.notStrictEqual(check('runner', bash(c)), null, c);
});

test('non-Bash tools pass through', () => {
  assert.strictEqual(check('scout', { tool_name: 'Read', tool_input: { file_path: 'x' } }), null);
});

test('the hook exits 2 with a reason when it blocks, 0 otherwise', () => {
  const run = (mode, cmd) => spawnSync('node', [GUARD, mode], { input: JSON.stringify(bash(cmd)), encoding: 'utf8' });
  const blocked = run('scout', 'git push');
  assert.strictEqual(blocked.status, 2);
  assert.match(blocked.stderr, /^Blocked: /);
  assert.strictEqual(run('scout', 'grep -n x README.md').status, 0);
  assert.strictEqual(spawnSync('node', [GUARD, 'scout'], { input: 'not json', encoding: 'utf8' }).status, 2);
});

test('every helper agent is on haiku and wires the guard', () => {
  const dir = path.join(__dirname, '..', '..', '..', '.claude', 'agents');
  for (const [file, mode] of [['scout.md', 'scout'], ['runner.md', 'runner'], ['Explore.md', 'scout']]) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    const front = src.split('---')[1];
    assert.match(front, /^model: haiku$/m, file);
    assert.doesNotMatch(front, /^tools:.*\b(Write|Edit|NotebookEdit|Agent)\b/m, file);
    assert.ok(front.includes(`agent-bash-guard.js" ${mode}`), `${file} uses the ${mode} guard`);
  }
});
