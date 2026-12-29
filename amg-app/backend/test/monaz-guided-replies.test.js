import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGuidedReply } from '../lib/monaz-guided-replies.js';

test('MONAZ guided mode answers wallet balance using the signed-in customer context', () => {
  const reply = buildGuidedReply('What is my wallet balance?', [], { balance: 12.5 });
  assert.ok(reply.includes('GH₵ 12.50'));
});

test('MONAZ guided mode summarizes recent orders passed for that customer', () => {
  const reply = buildGuidedReply('Check my recent orders', [
    { service: 'MTN Data', status: 'pending', reference: 'AMG-1001' },
    { service: 'WAEC Checker', status: 'success', reference: 'AMG-1002' }
  ], { full_name: 'AMG Customer' });
  assert.ok(reply.includes('MTN Data: PENDING'));
  assert.ok(reply.includes('AMG-1001'));
  assert.ok(reply.includes('WAEC Checker: SUCCESS'));
  assert.ok(reply.includes('do not place it again yet'));
});

test('MONAZ guided mode gives a safe empty-state reply when there are no recent orders', () => {
  const reply = buildGuidedReply('What is my order status?', [], {});
  assert.ok(reply.includes('cannot see any recent transactions'));
});

test('MONAZ guided mode gives AMG support details', () => {
  const reply = buildGuidedReply('Please connect me to support', [], {});
  assert.ok(reply.includes('+233241895999'));
});

test('MONAZ guided mode explains basic service discovery', () => {
  const reply = buildGuidedReply('Tell me about data bundles and games', [], {});
  assert.ok(reply.includes('data bundles'));
  assert.ok(reply.includes('AMG Games'));
});

test('MONAZ guided mode has a helpful response for general questions', () => {
  const reply = buildGuidedReply('Hello MONAZ', [], {});
  assert.ok(reply.includes('your AMG account guide'));
});
