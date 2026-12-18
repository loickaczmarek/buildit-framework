'use strict';
// Unit tests for the `## Skills directories` heading and the record parser (src/project.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { configDirs, withConfigDirs, normalizeTarget, validRef, parseRecord } = require('../../src/project');

const H = '## Skills directories';

test('configDirs reads the first non-empty, non-comment line under the heading only', () => {
  assert.equal(configDirs(`# T\n\n${H}\n.claude/skills, .agents/skills\n`), '.claude/skills, .agents/skills');
  assert.equal(configDirs(`${H}\n# comment\n\n  tools/skills  \n\n## Other\nnope\n`), '  tools/skills');
  assert.equal(configDirs(`${H}\n\n## Other\nnope\n`), '');
  assert.equal(configDirs('## Other\nvalue\n'), '');
  assert.equal(configDirs(`${H}\r\n.claude/skills\r\n`), '.claude/skills');
  assert.equal(configDirs(`${H}  \n.claude/skills\n`), '.claude/skills', 'trailing blanks on the heading');
  assert.equal(configDirs(''), '');
});

test('withConfigDirs creates the file when absent', () => {
  assert.equal(withConfigDirs(null, 'a'), `# Project Configuration\n\n${H}\na\n`);
});

test('withConfigDirs appends the heading with a blank separator, whatever the ending', () => {
  assert.equal(withConfigDirs('# C\n\n## Base branch\nmain', 'a'), `# C\n\n## Base branch\nmain\n\n${H}\na\n`);
  assert.equal(withConfigDirs('# C\n## Base branch\nmain\n', 'a'), `# C\n## Base branch\nmain\n\n${H}\na\n`);
  assert.equal(withConfigDirs('# C\n\n', 'a'), `# C\n\n${H}\na\n`);
});

test('withConfigDirs replaces the value in place and keeps other sections byte for byte', () => {
  const before = `# C\n\n## Test command\nbash t.sh\n\n${H}\nold\n\n## Base branch\nmain\n`;
  assert.equal(withConfigDirs(before, 'new'), before.replace('\nold\n', '\nnew\n'));
});

test('withConfigDirs fills an empty heading and keeps comments', () => {
  assert.equal(withConfigDirs(`${H}\n\n## B\nx\n`, 'a'), `${H}\na\n\n## B\nx\n`);
  assert.equal(withConfigDirs(`${H}\n# note\n\n## B\nx\n`, 'a'), `${H}\na\n# note\n\n## B\nx\n`);
});

test('withConfigDirs tolerates CRLF', () => {
  assert.equal(withConfigDirs(`${H}\r\nold\r\n`, 'a'), `${H}\r\na\n`);
});

test('withConfigDirs result is read back by configDirs', () => {
  for (const base of [null, '', '# C\n', `${H}\n`, `${H}\nold\n`, `# C\n\n${H}\n# c\n`]) {
    assert.equal(configDirs(withConfigDirs(base, 'x/y, z')), 'x/y, z', JSON.stringify(base));
  }
});

test('normalizeTarget', () => {
  assert.equal(normalizeTarget('.claude/skills/'), '.claude/skills');
  assert.equal(normalizeTarget('./a//'), 'a');
  assert.equal(normalizeTarget('a/b'), 'a/b');
  for (const bad of ['', '.', './', '/abs', '..', '../x', 'a/../b', 'a/..', 'a,b', 'a\nb', 'a\x07b']) assert.equal(normalizeTarget(bad), null, JSON.stringify(bad));
});

test('validRef', () => {
  for (const ok of ['v0.1.0', 'main', 'feature/x-1', 'a'.repeat(40)]) assert.ok(validRef(ok), ok);
  for (const bad of ['', '-x', '.x', '../x', 'a..b', 'a b', 'a;b', '/x']) assert.ok(!validRef(bad), bad);
});

test('parseRecord accepts tag=none or a release tag with a full sha, nothing else', () => {
  const sha = 'a'.repeat(40);
  assert.deepEqual(parseRecord(`tag=v0.1.0\nsha=${sha}\n`), { tag: 'v0.1.0', sha });
  assert.deepEqual(parseRecord(`tag=none\nsha=${sha}\n`), { tag: 'none', sha });
  assert.equal(parseRecord(`tag=v1.0.0-rc1\nsha=${sha}\n`), null);
  assert.equal(parseRecord('tag=v0.1.0\nsha=abc\n'), null);
  assert.equal(parseRecord(''), null);
  assert.equal(parseRecord(null), null);
});
