// End-to-end pipeline run on an in-memory DB, keyword-only (no model download, no API keys).
process.env.SQLITE_PATH = ':memory:';
process.env.SEED_DEMO_DB = 'false';
process.env.EMBEDDINGS_DISABLED = 'true';
process.env.SARVAM_API_KEY = '';
process.env.GEMINI_API_KEY = '';

const test = require('node:test');
const assert = require('node:assert/strict');
const { v4: uuidv4 } = require('uuid');

const sequelize = require('../config/db');
const { Review, Insight, GraphNode, Alert } = require('../models');
const runPipeline = require('../pipeline');
const confidence = require('../pipeline/confidence');
const { buildDashboard } = require('../utils/dashboardCache');

const PRODUCT = 'prod_001';
const now = Date.now();

async function ingest(text, rating, daysAgo = 0, platform = 'amazon') {
  const review = await Review.create({
    id: uuidv4(),
    product_id: PRODUCT,
    platform,
    review_text: text,
    rating,
    user_id: `tester${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date(now - daysAgo * 86400000),
    status: 'queued',
  });
  await runPipeline(review.id);
  return Review.findByPk(review.id);
}

test.before(async () => {
  await sequelize.sync();
});

test('pipeline scores features per clause and builds negative issues without duplicates', async () => {
  const battery = [
    'The battery dies within two hours, very disappointed',
    'Battery drains fast even on standby mode here',
    'Charging takes ages and the battery barely lasts a day',
    'Terrible battery backup, it is dead by lunch time',
  ];
  for (const t of battery) await ingest(t, 1);
  const mixed = await ingest('Sound is great but the battery is weak. Delivery was quick.', 3);

  const features = JSON.parse(mixed.features);
  assert.equal(features.battery_life.sentiment, 'negative');
  assert.equal(features.delivery_speed.sentiment, 'positive');

  await ingest('Delivery was fast and the packaging was secure.', 5);

  const insights = await Insight.findAll({ where: { product_id: PRODUCT } });
  const keys = insights.map((i) => `${i.feature}|${i.cluster_id}`);
  assert.equal(new Set(keys).size, keys.length, 'one insight per feature and cluster');
  const batteryIssue = insights.find((i) => i.feature === 'battery_life');
  assert.ok(batteryIssue, 'battery complaints become an issue');
  assert.ok(!insights.some((i) => i.feature === 'delivery_speed'), 'praised features are not issues');

  // Re-running the confidence stage updates in place.
  await confidence.process(PRODUCT);
  await confidence.process(PRODUCT);
  assert.equal(await Insight.count({ where: { product_id: PRODUCT } }), insights.length);

  // Every graph node carries a stable cluster id.
  const nodes = await GraphNode.findAll({ where: { product_id: PRODUCT } });
  assert.ok(nodes.every((n) => n.cluster_id && n.cluster_type));
});

test('exact duplicates and low-effort reviews are flagged', async () => {
  const first = await ingest('The controller has stick drift after one week of use', 2);
  assert.equal(first.status, 'processed');
  const dup = await ingest('The controller has stick drift after one week of use', 2);
  assert.equal(dup.status, 'flagged');
  assert.match(dup.flag_reason, /Exact duplicate/);
  const generic = await ingest('Nice.', 5);
  assert.equal(generic.status, 'flagged');
});

test('alerts fire for the week of the incoming review only, with enough mentions', async () => {
  // Old week with a burst of complaints: evaluated now, but not the current week → no alert.
  for (let i = 0; i < 3; i++) await ingest(`Packaging box was crushed and torn on arrival, order ${i}`, 1, 70);
  const oldAlerts = await Alert.count({ where: { product_id: PRODUCT, feature: 'packaging' } });
  assert.equal(oldAlerts, 0);

  for (let i = 0; i < 3; i++) await ingest(`Box arrived crushed, packaging damaged badly, order ${i}`, 1, 0);
  const alerts = await Alert.findAll({ where: { product_id: PRODUCT, feature: 'packaging' } });
  assert.equal(alerts.length, 1, 'one alert, not one per review');
});

test('dashboard reflects negative sentiment and ranks issues', async () => {
  const dash = await buildDashboard(PRODUCT);
  assert.ok(dash.health_score < 100);
  assert.ok(dash.feature_sentiment.battery_life.negative > 0.5);
  assert.ok(dash.issues.length > 0);
  assert.ok(dash.flagged_count >= 2);
  assert.match(dash.product_summary, /driven by/);
});
