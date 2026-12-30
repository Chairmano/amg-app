import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPublicPrivacyGuardReply } from '../routes/monaz.js';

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
