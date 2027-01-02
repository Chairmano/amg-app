export function buildOrderTimeline(row = {}) {
  const receivedAt = row.created_at || null;
  const processingAt = row.processing_at || null;
  const deliveredAt = row.delivered_at || null;
  return { receivedAt, processingAt, deliveredAt, lastUpdatedAt: deliveredAt || processingAt || receivedAt };
}
