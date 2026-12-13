const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { Review } = require('../models');
const { emitNewReview } = require('../utils/socket');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

const PLATFORMS = ['amazon', 'flipkart', 'jiomart', 'brand'];
const MEDIA_TYPES = ['none', 'image', 'video'];
const MAX_TEXT = 5000;

/** Returns an error message, or null when the ingest payload is valid. */
function validateIngest(body) {
  const { product_id, platform, review_text, transcript, rating, user_id, media_type, timestamp } = body;
  if (!product_id || !platform || rating == null || !user_id) {
    return 'Missing required fields: product_id, platform, rating, user_id';
  }
  if (typeof product_id !== 'string' || !/^[\w-]{1,64}$/.test(product_id)) return 'Invalid product_id';
  if (!PLATFORMS.includes(platform)) return `platform must be one of: ${PLATFORMS.join(', ')}`;
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) return 'rating must be an integer from 1 to 5';
  if (typeof user_id !== 'string' || user_id.length > 200) return 'Invalid user_id';
  for (const [name, value] of [['review_text', review_text], ['transcript', transcript]]) {
    if (value != null && (typeof value !== 'string' || value.length > MAX_TEXT)) {
      return `${name} must be a string of at most ${MAX_TEXT} characters`;
    }
  }
  if (!(review_text || '').trim() && !(transcript || '').trim()) {
    return 'Either review_text or transcript is required';
  }
  if (media_type != null && !MEDIA_TYPES.includes(media_type)) return `media_type must be one of: ${MEDIA_TYPES.join(', ')}`;
  if (timestamp != null && Number.isNaN(new Date(timestamp).getTime())) return 'Invalid timestamp';
  return null;
}

/**
 * POST /api/reviews/ingest
 * Called by simulation pages when a user submits a review (no auth).
 * Stores the review and runs the pipeline asynchronously.
 */
router.post('/ingest', async (req, res) => {
  try {
    const body = req.body || {};
    const error = validateIngest(body);
    if (error) return res.status(400).json({ error });

    const { product_id, platform, review_text, transcript, user_id, email, media_type = 'none', timestamp } = body;
    const rating = Number(body.rating);

    const review = await Review.create({
      id: uuidv4(),
      product_id,
      platform,
      review_text: review_text || null,
      transcript: transcript || null,
      rating,
      user_id,
      media_type,
      timestamp: timestamp ? new Date(timestamp) : new Date(),
      status: 'queued',
    });

    // Emit real-time new review event for Demo Center alerts
    emitNewReview({
      review_id: review.id,
      product_id,
      platform,
      rating,
      preview_text: (review_text || transcript || '').slice(0, 120),
      timestamp: review.timestamp,
    });

    // Trigger pipeline asynchronously — don't block the response
    const runPipeline = require('../pipeline');
    runPipeline(review.id, {
      fromIngest: true,
      respondentEmail: typeof email === 'string' ? email.trim() : null,
    }).catch(err => {
      console.error(`Pipeline error for review ${review.id}:`, err.message);
    });

    return res.status(201).json({
      review_id: review.id,
      status: 'queued',
      pipeline_triggered: true,
    });
  } catch (err) {
    console.error('Ingest error:', err);
    return res.status(500).json({ error: 'Failed to ingest review' });
  }
});

function toPublicReview(r) {
  let features = null;
  try { features = r.features ? JSON.parse(r.features) : null; } catch { features = null; }
  return {
    id: r.id,
    product_id: r.product_id,
    platform: r.platform,
    review_text: r.review_text,
    transcript: r.transcript,
    normalized_text: r.normalized_text,
    detected_language: r.detected_language,
    rating: r.rating,
    media_type: r.media_type,
    timestamp: r.timestamp,
    status: r.status,
    flag_reason: r.flag_reason,
    features,
  };
}

/**
 * GET /api/reviews/:productId?page&limit&feature&sentiment&platform
 * Paginated reviews for the dashboard drill-down (auth required: reviews carry customer data).
 * Feature/sentiment filters are applied before paginating so `total` and pages are correct.
 */
router.get('/:productId', authMiddleware, async (req, res) => {
  try {
    const { productId } = req.params;
    const { feature, sentiment, platform } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const where = { product_id: productId };
    if (platform) {
      if (!PLATFORMS.includes(platform)) return res.status(400).json({ error: 'Invalid platform' });
      where.platform = platform;
    }

    if (!feature) {
      const { count, rows } = await Review.findAndCountAll({
        where,
        order: [['timestamp', 'DESC']],
        limit,
        offset: (page - 1) * limit,
      });
      return res.json({ reviews: rows.map(toPublicReview), total: count, page, limit });
    }

    // Features are stored as JSON text: filter in the app, then paginate.
    const rows = await Review.findAll({ where: { ...where, status: 'processed' }, order: [['timestamp', 'DESC']] });
    const matching = rows.map(toPublicReview).filter((r) => {
      const f = r.features && r.features[feature];
      return f && (!sentiment || f.sentiment === sentiment);
    });
    return res.json({
      reviews: matching.slice((page - 1) * limit, page * limit),
      total: matching.length,
      page,
      limit,
    });
  } catch (err) {
    console.error('Reviews fetch error:', err);
    return res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

module.exports = router;
module.exports.validateIngest = validateIngest;
