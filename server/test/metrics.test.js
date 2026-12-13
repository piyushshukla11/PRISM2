const test = require('node:test');
const assert = require('node:assert/strict');

const { getWeekString, weekDistance } = require('../utils/weeks');
const { computeFeatureSentiment, computeHealthScore, buildProductSummary, rankIssues } = require('../utils/metrics');

test('ISO weeks, including year boundaries', () => {
  assert.equal(getWeekString('2026-01-01T12:00:00Z'), '2026-W01'); // Thursday
  assert.equal(getWeekString('2027-01-01T12:00:00Z'), '2026-W53'); // Friday of week 53
  assert.equal(getWeekString('2024-12-30T00:00:00Z'), '2025-W01'); // Monday of 2025-W01
  assert.equal(weekDistance('2026-W52', '2027-W01'), 2); // 2026 has 53 ISO weeks
  assert.equal(weekDistance('2026-W10', '2026-W10'), 0);
});

test('health score is normalised over the features that have mentions', () => {
  const fs = computeFeatureSentiment([
    { features: JSON.stringify({ battery_life: { sentiment: 'positive' } }) },
    { features: JSON.stringify({ battery_life: { sentiment: 'positive' }, packaging: { sentiment: 'negative' } }) },
  ]);
  assert.deepEqual(fs.battery_life, { positive: 1, negative: 0, count: 2 });
  assert.deepEqual(fs.packaging, { positive: 0, negative: 1, count: 1 });
  // (1.0 × 0.18 + 0 × 0.10) / (0.18 + 0.10) = 64
  assert.equal(computeHealthScore(fs), 64);
  assert.equal(computeHealthScore({}), 0);
  assert.equal(computeHealthScore({ performance: { positive: 1, negative: 0, count: 3 } }), 100);
});

test('summary names the biggest complaint', () => {
  const summary = buildProductSummary(
    { battery_life: { positive: 0.2, negative: 0.8, count: 10 }, packaging: { positive: 1, negative: 0, count: 10 } },
    25
  );
  assert.equal(summary, 'Moderately Positive (60% positive, 25 reviews), driven by battery life (80%) issues');
});

test('issues rank by confidence × severity weight', () => {
  const ranked = rankIssues([
    { id: 'a', confidence: 0.9, severity: 'low' },
    { id: 'b', confidence: 0.5, severity: 'high' },
    { id: 'c', confidence: 0.6, severity: 'medium' },
  ]);
  assert.deepEqual(ranked.map((i) => i.id), ['b', 'c', 'a']);
});
