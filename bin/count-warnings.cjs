/**
 * Sums up ESLint's warnings by rule. `pnpm lint` allows as many as there were
 * when they were counted last; lower that number as they are fixed.
 */
module.exports = (results) => {
  const counts = new Map();
  for (const { messages } of results) {
    for (const { ruleId } of messages) counts.set(ruleId, (counts.get(ruleId) ?? 0) + 1);
  }
  const lines = [...counts]
    .sort(([, a], [, b]) => b - a)
    .map(([rule, count]) => `${String(count).padStart(6)}  ${rule}`);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return [`${total} warnings`, ...lines, ''].join('\n');
};
