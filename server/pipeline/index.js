/**
 * Pipeline Orchestrator
 * Runs all 7 stages sequentially on a review by ID.
 * Called asynchronously after review ingestion.
 */
const { Review } = require('../models');
const { Alert } = require('../models');
const { v4: uuidv4 } = require('uuid');
const { emitAlert, emitReviewProcessed } = require('../utils/socket');
const { invalidateProduct } = require('../utils/dashboardCache');
const { getWeekString } = require('../utils/weeks');

const normalize = require('./normalize');
const trust = require('./trust');
const extract = require('./extract');
const graph = require('./graph');
const timeseries = require('./timeseries');
const confidence = require('./confidence');
const feedback = require('./feedback');

async function runPipelineNow(reviewId, options = {}) {
  const review = await Review.findByPk(reviewId);
  if (!review) throw new Error(`Review ${reviewId} not found`);

  console.log(`[Pipeline] Starting for review ${reviewId}`);
  await review.update({ status: 'processing' });

  try {
    // Stage 1 — Normalize
    const normalizeResult = await normalize.process(review.toJSON());
    await review.update({
      normalized_text: normalizeResult.normalized_text,
      detected_language: normalizeResult.detected_language,
    });
    console.log(`[Pipeline] Stage 1 done — lang: ${normalizeResult.detected_language}`);

    // Stage 2 — Trust Filter
    const trustResult = await trust.process({
      ...review.toJSON(),
      normalized_text: normalizeResult.normalized_text,
    });
    await review.update({ text_hash: trustResult.hash });

    if (!trustResult.pass) {
      await review.update({ status: 'flagged', flag_reason: trustResult.reason });
      console.log(`[Pipeline] Review flagged: ${trustResult.reason}`);
      // Still send adaptive survey for ingest (user expects email) unless exact duplicate spam
      const dupExact = (trustResult.reason || '').includes('Exact duplicate');
      if (options.fromIngest && !dupExact) {
        const respondentEmail = feedback.pickRespondentEmail(review.user_id, options.respondentEmail);
        if (respondentEmail) {
          feedback.runAdaptiveFeedback({
            review: { ...review.toJSON(), normalized_text: normalizeResult.normalized_text },
            normalizedText: normalizeResult.normalized_text,
            features: {},
            productName: feedback.getProductName(review.product_id),
            respondentEmail,
          });
          console.log(`[Pipeline] Stage 7 scheduled (post-flag) — survey email to ${respondentEmail}`);
        }
      }
      await invalidateProduct(review.product_id).catch(() => {});
      emitReviewProcessed({ review_id: reviewId, product_id: review.product_id, status: 'flagged', reason: trustResult.reason });
      return;
    }
    console.log(`[Pipeline] Stage 2 done — passed trust filter`);

    // Stage 3 — Feature Extraction
    const extractResult = await extract.process(normalizeResult.normalized_text, review.rating, review.product_id);
    await review.update({
      features: JSON.stringify(extractResult.features),
      embedding: extractResult.embedding ? JSON.stringify(extractResult.embedding) : null,
      status: 'processed',
    });
    console.log(`[Pipeline] Stage 3 done — features: ${Object.keys(extractResult.features).join(', ') || 'none'}`);

    // Stage 4 — Graph Integration
    const graphResult = await graph.process(review.toJSON(), extractResult);
    console.log(`[Pipeline] Stage 4 done — ${graphResult.edges_created} edges created`);

    // Stage 5 — Time-Series Analysis
    const tsResult = await timeseries.process(review.product_id);
    console.log(`[Pipeline] Stage 5 done — ${tsResult.spikes.length} spikes detected`);

    // Alert when the current week crosses the spike threshold (docs/INSIGHTS.md). Backfilled
    // reviews for past weeks update the trends but do not raise live alerts.
    const currentWeek = getWeekString(new Date());
    for (const spike of tsResult.spikes.filter((s) => s.week === currentWeek)) {
      const existingAlert = await Alert.findOne({
        where: { product_id: review.product_id, feature: spike.feature },
        order: [['triggered_at', 'DESC']],
      });

      // Don't re-alert within the same week
      if (!existingAlert || existingAlert.triggered_at < new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)) {
        const severity = spike.negative_rate > 0.80 ? 'high' : spike.negative_rate > 0.70 ? 'medium' : 'low';
        const alert = await Alert.create({
          id: uuidv4(),
          product_id: review.product_id,
          feature: spike.feature,
          severity,
          message: `${spike.feature.replace(/_/g, ' ')} negative sentiment spiked to ${Math.round(spike.negative_rate * 100)}% in week ${spike.week}`,
          triggered_at: new Date(),
        });
        emitAlert(alert.toJSON());
        console.log(`[Pipeline] Alert created: ${alert.message}`);
      }
    }

    // Stage 6 — Confidence Scoring
    const confResult = await confidence.process(review.product_id);
    console.log(`[Pipeline] Stage 6 done — ${confResult.insights_updated} insights updated`);

    // Stage 7 — Adaptive Feedback (ingest only; async, non-blocking)
    if (options.fromIngest) {
      const respondentEmail = feedback.pickRespondentEmail(review.user_id, options.respondentEmail);
      if (respondentEmail) {
        feedback.runAdaptiveFeedback({
          review: review.toJSON(),
          normalizedText: normalizeResult.normalized_text,
          features: extractResult.features,
          productName: feedback.getProductName(review.product_id),
          respondentEmail,
        });
        console.log(`[Pipeline] Stage 7 scheduled — adaptive feedback email to ${respondentEmail}`);
      } else {
        console.log(`[Pipeline] Stage 7 skipped — no respondent email`);
      }
    }

    console.log(`[Pipeline] Complete for review ${reviewId}`);

    // Rebuild dashboard cache for this product (before the next queued review starts)
    await invalidateProduct(review.product_id).catch(() => {});

    // Emit real-time processed event for Demo Center
    emitReviewProcessed({
      review_id: reviewId,
      product_id: review.product_id,
      status: 'processed',
    });
  } catch (err) {
    console.error(`[Pipeline] Error at review ${reviewId}:`, err);
    await review.update({ status: 'processed' }); // Don't block on pipeline errors
    // Still invalidate cache on error so stale data doesn't linger
    invalidateProduct(review.product_id).catch(() => {});
  }
}

/**
 * Reviews are processed one at a time: stages 4–6 read and rewrite the whole product graph,
 * so concurrent runs would race (lost edges, stale clusters, an older cache rebuild
 * overwriting a newer one).
 */
let queue = Promise.resolve();
function runPipeline(reviewId, options = {}) {
  const run = queue.then(() => runPipelineNow(reviewId, options));
  queue = run.catch(() => {});
  return run;
}

module.exports = runPipeline;
