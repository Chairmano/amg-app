export function buildGuidedReply(message, orders = [], user = {}) {
  const q = String(message || '').toLowerCase();
  const has = (...terms) => terms.some(term => q.includes(term));

  if (has('wallet', 'balance', 'funds', 'money')) {
    return `Your current AMG wallet balance is GH₵ ${Number(user.balance || 0).toFixed(2)}. You can also check your Wallet page for the latest balance and transaction history.`;
  }

  if (has('order', 'purchase', 'delivery', 'transaction', 'reference', 'status', 'history')) {
    if (!orders.length) {
      return 'I cannot see any recent transactions on your account yet. Check Transactions in your dashboard after making a purchase. If you have a reference number, AMG Support can help verify it.';
    }
    const lines = orders.slice(0, 5).map(order =>
      `${order.service}: ${String(order.status || 'unknown').toUpperCase()} — ${order.reference || 'No reference'}`
    );
    return `Here are your latest transactions, ${user.full_name || 'there'}: ${lines.join(' | ')}. If an order is pending or processing, please do not place it again yet. Contact AMG Support on WhatsApp at +233241895999 for help.`;
  }

  if (has('support', 'human', 'agent', 'whatsapp', 'contact')) {
    return 'You can reach the AMG support team on WhatsApp at +233241895999. I can also help with your wallet balance and recent transaction status.';
  }

  if (has('data', 'bundle', 'airtime', 'electricity', 'exam', 'checker', 'service', 'snake', 'sokoban', 'game')) {
    return 'AMG currently offers data bundles and WAEC/BECE exam checkers. Explore the Services page to see live services and the AMG Games section for a quick break. Wallet, payments and recent transaction help are also available here.';
  }

  return 'I’m MONAZ, your AMG account guide. I can check your wallet balance, summarize recent transactions, explain available AMG services, or direct you to customer support. What would you like help with?';
}
