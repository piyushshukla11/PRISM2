const express = require('express');
const { validateIngest } = require('./reviews');
const { Review } = require('../models');
const { computeFeatureSentiment, computeHealthScore } = require('../utils/metrics');

const router = express.Router();

/** Drop 384-float embeddings and hashes from stage results before streaming them. */
function lean(result) {
  if (!result || typeof result !== 'object') return result;
  const { embedding, hash, ...rest } = result;
  return rest;
}

async function currentHealthScore(productId) {
  const reviews = await Review.findAll({
    where: { product_id: productId, status: 'processed' },
    attributes: ['features'],
  });
  return computeHealthScore(computeFeatureSentiment(reviews));
}

/**
 * POST /api/demo/run
 * Demo Center endpoint. Receives a review, runs the pipeline stage-by-stage against the live
 * data without storing the review, and streams results back via Server-Sent Events (SSE).
 * Stage 7 stores a follow-up survey so it can be answered from the link it returns.
 */
router.post('/run', async (req, res) => {
  const input = req.body?.review;
  if (!input || typeof input !== 'object') {
    return res.status(400).json({ error: 'Review object is required' });
  }
  const review = { media_type: 'none', timestamp: new Date().toISOString(), user_id: 'demo_user', ...input };
  const invalid = validateIngest(review);
  if (invalid) return res.status(400).json({ error: invalid });
  review.rating = Number(review.rating);

  // Set up SSE
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  let closed = false;
  res.on('close', () => { closed = true; });

  const sendEvent = (event, data) => {
    if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const stage = async (n, name, fn) => {
    if (closed) throw new Error('client disconnected');
    sendEvent('stage', { stage: n, name, status: 'running' });
    const result = await fn();
    sendEvent('stage', { stage: n, name, status: 'done', ...result });
    await delay(400);
    return result;
  };

  try {
    const normalize = require('../pipeline/normalize');
    const trust = require('../pipeline/trust');
    const extract = require('../pipeline/extract');
    const graphStage = require('../pipeline/graph');
    const timeseries = require('../pipeline/timeseries');
    const confidence = require('../pipeline/confidence');
    const feedback = require('../pipeline/feedback');
    const embeddings = require('../pipeline/embeddings');

    const healthBefore = await currentHealthScore(review.product_id);

    const normalizeResult = await stage(1, 'Normalization', async () => {
      const r = await normalize.process(review);
      return { result: r };
    }).then((x) => x.result);

    const trustResult = await stage(2, 'Trust Filter', async () => {
      const r = await trust.process({ ...review, normalized_text: normalizeResult.normalized_text });
      return { result: lean(r) };
    }).then((x) => x.result);

    if (!trustResult.pass) {
      sendEvent('done', { filtered: true, reason: trustResult.reason, insight_delta: { health_score: healthBefore } });
      return res.end();
    }

    let extractResult;
    await stage(3, 'Feature Extraction', async () => {
      extractResult = await extract.process(normalizeResult.normalized_text, review.rating, review.product_id);
      return {
        method: embeddings.isReady()
          ? 'pre-trained sentence embeddings (all-MiniLM-L6-v2) + keyword signals'
          : 'keyword signals (embedding model unavailable)',
        features: extractResult.features,
      };
    });

    await stage(4, 'Graph Integration', async () => ({ result: await graphStage.processDemo(review, extractResult) }));
    await stage(5, 'Time-Series Analysis', async () => ({ result: await timeseries.processDemo(review.product_id) }));

    // What the health score would become with this review included.
    const reviews = await Review.findAll({ where: { product_id: review.product_id, status: 'processed' }, attributes: ['features'] });
    const healthAfter = computeHealthScore(computeFeatureSentiment([...reviews, { features: extractResult.features }]));

    await stage(6, 'Confidence Scoring', async () => {
      const r = await confidence.processDemo(review.product_id);
      return { result: { ...r, health_score: healthAfter, health_before: healthBefore } };
    });

    if (closed) return;
    sendEvent('stage', { stage: 7, name: 'Adaptive Feedback', status: 'running' });
    const stage7Payload = await feedback.buildDemoStage7Payload(review, normalizeResult, extractResult);
    sendEvent('stage', stage7Payload);

    sendEvent('done', { insight_delta: { health_score: healthAfter, health_before: healthBefore } });
  } catch (err) {
    if (!closed) {
      console.error('Demo run error:', err);
      sendEvent('error', { message: 'Pipeline demo failed' });
    }
  }

  res.end();
});

module.exports = router;
