'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { plan } = require('../mobile-scope');

const pr = (action, files, label) => plan({ event: 'pull_request', action, label }, files);

test('an app change builds Android only; the Mac is for iPhone files', () => {
  assert.deepEqual(pr('opened', ['mobile/www/start.js']), { android: true, iphone: false, phone: false });
  assert.deepEqual(pr('opened', ['mobile/ios/App/App/Info.plist']), { android: true, iphone: true, phone: false });
  assert.deepEqual(pr('synchronize', ['mobile/shell-plugin/ios/Sources/ShellPlugin/ShellPlugin.swift']), { android: true, iphone: true, phone: false });
});
test('a push that touches no app file builds nothing', () => {
  assert.deepEqual(pr('synchronize', ['admin/lib/api.ts', 'mobile/README.md']), { android: false, iphone: false, phone: false });
});
test('a label builds just what it names', () => {
  assert.deepEqual(pr('labeled', ['mobile/ios/x'], 'phone-test'), { android: false, iphone: false, phone: true });
  assert.deepEqual(pr('labeled', null, 'iphone-build'), { android: false, iphone: true, phone: false });
  assert.deepEqual(pr('labeled', ['mobile/ios/x'], 'bug'), { android: false, iphone: false, phone: false });
});
test('main never spends Mac minutes, and an unknown change never does', () => {
  assert.deepEqual(plan({ event: 'push' }, ['mobile/ios/x']), { android: true, iphone: false, phone: false });
  assert.deepEqual(pr('opened', null), { android: true, iphone: false, phone: false });
});
test('Run workflow builds what was ticked', () => {
  assert.deepEqual(plan({ event: 'workflow_dispatch', inputs: { iphone: 'true', phone: 'false' } }, null), { android: true, iphone: true, phone: false });
});
