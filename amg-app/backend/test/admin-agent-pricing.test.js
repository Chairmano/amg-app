import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

async function source(relativePath) {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

function inlineScripts(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
}

test('DataMart provider wallet card uses the documented GET /balance endpoint', async () => {
  const client = await source('../lib/datamart.js');
  const admin = await source('../routes/admin.js');
  const dashboard = await source('../../frontend/admin/index.html');

  assert.ok(client.includes('${BASE}${endpoint}'));
  assert.ok(client.includes("requestBalance('/balance')"));
  assert.ok(client.includes("requestBalance('/api/developer/balance')"));
  assert.ok(client.includes("if (direct.status !== 404)"));
  assert.ok(admin.includes("result.data?.status !== 'success'"));
  assert.ok(admin.includes('Neither tested route exists on that host.'));
  assert.ok(admin.includes('result.host || \'configured provider host\''));
  assert.ok(admin.includes("router.get('/provider-balance'"));
  assert.ok(admin.includes('lowBalanceThreshold'));
  assert.ok(dashboard.includes('Data Provider Wallet Balance'));
  assert.ok(dashboard.includes('/admin/provider-balance'));
  assert.ok(dashboard.includes('No cached amount is shown'));
});

test('agent resale prices are stored per agent and remain separate from AMG wholesale prices', async () => {
  const db = await source('../lib/db.js');
  const transactions = await source('../routes/transactions.js');
  const page = await source('../../frontend/agent-pricing.html');

  assert.ok(db.includes('CREATE TABLE IF NOT EXISTS agent_resale_prices'));
  assert.ok(db.includes('UNIQUE(agent_id, product_id)'));
  assert.ok(transactions.includes("router.get('/resale-prices', authRequired, agentRequired"));
  assert.ok(transactions.includes("router.put('/resale-prices/:id', authRequired, agentRequired"));
  assert.ok(!transactions.includes('if (resalePrice < agentCost)'));
  assert.ok(transactions.includes('ON CONFLICT (agent_id, product_id)'));
  assert.ok(page.toLowerCase().includes('resale price'));
  assert.ok(page.includes('AMG agent cost'));
  assert.ok(page.includes('/transactions/resale-prices'));
});

test('customer and agent wallet purchases use their separate admin-controlled catalogue prices', async () => {
  const transactions = await source('../routes/transactions.js');

  assert.ok(transactions.includes("const isAgent = req.user.role === 'agent'"));
  assert.ok(transactions.includes("THEN COALESCE(r.resale_price, p.agent_price)"));
  assert.ok(transactions.includes("walletPrice: Number(isAgent ? row.agent_price : row.quick_price)"));
  assert.ok(transactions.includes("req.user.role === 'agent' ? product.agent_price : product.quick_price"));
  const dashboard = await source('../../frontend/dashboard.html');
  assert.ok(dashboard.includes("const purchaseAmount=Number(selected.walletPrice??selected.price)"));
  assert.ok(dashboard.includes('AMG wallet charge'));
  assert.ok(dashboard.includes("selected.priceType==='agent resale'"));
  assert.ok(transactions.includes("router.get('/prices', authRequired, async"));
  assert.ok(transactions.includes("router.post('/buy', authRequired, async"));
});

test('agent promotions and demotions change the server-side role', async () => {
  const admin = await source('../routes/admin.js');
  const users = await source('../../frontend/admin/users.html');
  const agents = await source('../../frontend/admin/agents.html');

  assert.ok(admin.includes("SET role = 'agent'"));
  assert.ok(admin.includes("SET role = 'user', agent_tier = 'bronze'"));
  assert.ok(users.includes('promoteUser(id,email)'));
  assert.ok(agents.includes('demoteAgent(id,email)'));
  assert.ok(agents.includes("u.role||'').toLowerCase()==='agent'"));
});

test('admin wallet adjustment UI explicitly previews add and deduct operations', async () => {
  const admin = await source('../routes/admin.js');
  const users = await source('../../frontend/admin/users.html');
  const agents = await source('../../frontend/admin/agents.html');

  assert.ok(admin.includes("Adjustment type must be add or subtract"));
  assert.ok(admin.includes('Insufficient wallet balance for this deduction.'));
  assert.ok(admin.includes('Enter a clear reason for this wallet adjustment.'));
  for (const html of [users, agents]) {
    assert.ok(html.includes('Add funds · increase balance'));
    assert.ok(html.includes('Deduct funds · decrease balance'));
    assert.ok(html.includes('adjustmentBefore'));
    assert.ok(html.includes('adjustmentAfter'));
    for (const [index, script] of inlineScripts(html).entries()) {
      assert.doesNotThrow(
        () => new Script(script, { filename: 'admin balance page inline script ' + (index + 1) }),
        'admin balance adjustment JavaScript should parse'
      );
    }
  }
});

test('Agent resale pricing page and dashboard navigation JavaScript parse', async () => {
  const page = await source('../../frontend/agent-pricing.html');
  const dashboard = await source('../../frontend/dashboard.html');
  for (const [index, script] of inlineScripts(page).entries()) {
    assert.doesNotThrow(
      () => new Script(script, { filename: 'agent-pricing.html inline script ' + (index + 1) }),
      'agent resale pricing JavaScript should parse'
    );
  }
  for (const [index, script] of inlineScripts(dashboard).entries()) {
    assert.doesNotThrow(
      () => new Script(script, { filename: 'dashboard.html inline script ' + (index + 1) }),
      'customer dashboard JavaScript should parse'
    );
  }
  assert.ok(dashboard.includes('id="agentPricingNav"'));
  assert.ok(dashboard.includes("navigateTo('agentPricing')"));
  assert.ok(dashboard.includes("agentPricing:'agent-pricing.html'"));
});

test('admin wallet total is clearly labelled as customer balances', async () => {
  const dashboard = await source('../../frontend/admin/index.html');
  assert.ok(dashboard.includes('TOTAL CUSTOMER WALLET BALANCE'));
  assert.ok(dashboard.includes('Customer funds held in AMG wallets'));
});

test('reported Agent Mbaku and admin interaction regressions are guarded', async () => {
  const mbakuHtml = await source('../../frontend/agent-mbaku.html');
  const mbakuJs = await source('../../frontend/js/agent-mbaku.js');
  const prices = await source('../../frontend/admin/prices.html');
  const users = await source('../../frontend/admin/users.html');
  const agents = await source('../../frontend/admin/agents.html');
  const shell = await source('../../frontend/admin/admin-shell.js');
  const services = await source('../../frontend/admin/services.html');
  const complaints = await source('../../frontend/admin/complaints.html');

  assert.ok(mbakuHtml.includes('.mbaku-modal[hidden]{display:none!important}'));
  assert.ok(!mbakuJs.includes("mbakuModalButton').addEventListener('click'"));
  for (const page of [users, agents]) {
    assert.ok(page.includes('${Number(u.balance||0)}'));
    assert.ok(!page.includes('Number(u.balance||0))'));
    for (const [index, script] of inlineScripts(page).entries()) {
      assert.doesNotThrow(() => new Script(script), 'admin page inline script ' + (index + 1) + ' should parse');
    }
  }
  assert.ok(prices.includes('amg-price-control-compact'));
  assert.ok(prices.includes('.price-product-card{padding:8px!important'));
  assert.ok(shell.includes('.top > .back'));
  assert.ok(shell.includes('.price-topbar > .back-link'));
  assert.ok(services.includes('class="amg-admin-page"'));
  assert.ok(complaints.includes('class="amg-admin-page"'));
});

test('Agent Mbaku mobile page can scroll and keeps gameplay controls reachable', async () => {
  const page = await source('../../frontend/agent-mbaku.html');
  const styles = await source('../../frontend/css/agent-mbaku.css');
  const sharedGames = await source('../../frontend/css/amg-games.css');

  // Shared game CSS still locks every arcade game to one viewport; Mbaku must override it.
  assert.ok(sharedGames.includes('overflow:hidden;'));
  assert.ok(styles.includes('html:has(body.amg-game-viewport.mbaku-game-body)'));
  assert.ok(styles.includes('overflow-y:auto!important'));
  assert.ok(styles.includes('body.amg-game-viewport.mbaku-game-body .games-shell:not(:has(.games-grid))'));
  assert.ok(styles.includes('position:fixed!important'));
  assert.ok(styles.includes('bottom:calc(env(safe-area-inset-bottom,0px) + 8px)!important'));
  assert.ok(styles.includes('max-width:300px!important'));
  assert.ok(styles.includes('touch-action:pan-y!important'));
  assert.ok(page.includes('id="mbakuAttack"'));
  assert.ok(page.includes('id="mbakuCrouch"'));
});

test('Agent Mbaku mobile mode overrides locked arcade viewport and exposes controls', async () => {
  const styles = await source('../../frontend/css/agent-mbaku.css');
  const sharedGames = await source('../../frontend/css/amg-games.css');
  const page = await source('../../frontend/agent-mbaku.html');

  assert.ok(sharedGames.includes('overflow:hidden;'), 'shared arcade viewport remains locked for other games');
  assert.ok(styles.includes('html:has(body.amg-game-viewport.mbaku-game-body)'));
  assert.ok(styles.includes('overflow-y:auto!important'));
  assert.ok(styles.includes('body.amg-game-viewport.mbaku-game-body .games-shell:not(:has(.games-grid))'));
  assert.ok(styles.includes('position:fixed!important'));
  assert.ok(styles.includes('bottom:calc(env(safe-area-inset-bottom,0px) + 8px)!important'));
  assert.ok(styles.includes('max-width:300px!important'));
  assert.ok(styles.includes('touch-action:pan-y!important'));
  assert.ok(page.includes('id="mbakuAttack"'));
  assert.ok(page.includes('id="mbakuCrouch"'));
});
