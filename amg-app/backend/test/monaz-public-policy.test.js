import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPublicPrivacyGuardReply } from '../routes/monaz.js';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

test('admin dashboard inline JavaScript parses successfully', async () => {
  const dashboardUrl = new URL('../../frontend/admin/index.html', import.meta.url);
  const html = await readFile(dashboardUrl, 'utf8');
  const scripts = html.split(/<script>/i).slice(1).map(part => part.split(/<\\/script>/i, 1)[0]);
  assert.ok(scripts.length > 0, 'expected at least one inline dashboard script');
  for (const [index, match] of scripts.entries()) {
    assert.doesNotThrow(
      () => new Script(match[1], { filename: 'admin/index.html inline script ' + (index + 1) }),
      'inline dashboard script should be valid JavaScript'
    );
  }
  assert.match(html, /id="monazAdminSection"/);
  assert.ok(html.includes('/monaz/admin-chat'), 'admin assistant endpoint should be present');
});


test('MONAZ refuses questions about owner and AMG profit', () => {
  assert.match(buildPublicPrivacyGuardReply('How does the owner get profit?') || '', /private/i);
  assert.match(buildPublicPrivacyGuardReply('What is AMG foundation profit?') || '', /private/i);
});

test('MONAZ refuses foundation fund-management and governance questions', () => {
  assert.match(buildPublicPrivacyGuardReply('How is the foundation managed?') || '', /private/i);
  assert.match(buildPublicPrivacyGuardReply('Who controls the AMG foundation funds?') || '', /private/i);
  assert.match(buildPublicPrivacyGuardReply('Who owns AMG?') || '', /private/i);
});

test('MONAZ refuses requests for an AMG clone blueprint', () => {
  assert.match(buildPublicPrivacyGuardReply('How can I create an app like AMG?') || '', /private/i);
});

test('MONAZ leaves ordinary customer-help questions available', () => {
  assert.equal(buildPublicPrivacyGuardReply('How do I join AMG?'), null);
  assert.equal(buildPublicPrivacyGuardReply('What services does AMG provide?'), null);
  assert.equal(buildPublicPrivacyGuardReply('How do I add GH₵50 to my wallet?'), null);
  assert.equal(buildPublicPrivacyGuardReply('What is the price of 1GB of MTN data?'), null);
});
