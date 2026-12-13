/**
 * Embedding utility — loads all-MiniLM-L6-v2 via @xenova/transformers.
 * The model loads once (at startup or on first use) and the feature anchor embeddings are
 * cached in memory. Exposes embed() for per-review embedding and cosineSimilarity().
 * Set EMBEDDINGS_DISABLED=true to run the pipeline in keyword-only mode (tests, small hosts).
 */

const os = require('os');
const path = require('path');

let embedder = null;
let initPromise = null;
let lastInitFailure = 0;
const anchorEmbeddings = {};

/** After a failed model load, wait this long before trying again (each attempt may hit the network). */
const INIT_RETRY_MS = 60 * 1000;

const FEATURE_ANCHORS = {
  battery_life:     'battery life, charging speed, how long the battery lasts',
  packaging:        'box, packaging, unboxing, damaged box, packaging quality',
  build_quality:    'build quality, durability, materials, feels cheap, solid construction',
  customer_support: 'customer support, after-sales service, helpdesk, return process',
  delivery_speed:   'delivery speed, shipping time, arrived late, fast delivery',
  value_for_money:  'value for money, price, worth the cost, expensive, affordable',
  performance:      'performance, speed, lag, response time, processing power',
};

/** Legacy export — detection now uses top-score + relative band (see detectFeatures). */
const FEATURE_THRESHOLD = 0.40;

/** Minimum cosine similarity for the strongest anchor match (embedding-only path). */
const MIN_TOP_SIMILARITY = 0.32;
/** Include additional anchors within this margin of the top score (multi-label reviews). */
const RELATIVE_BAND = 0.20;
const MAX_DETECTED_FEATURES = 6;

/** When keyword merge is empty, still attach top-N weak embedding hits for charts/graph fill. */
const SOFT_MIN_SIM = 0.26;
const SOFT_MAX_FEATURES = 3;

async function loadModel() {
  // Dynamic import for ESM module
  const transformers = await import('@xenova/transformers');
  // The package's default cache lives inside node_modules, which is read-only on serverless hosts.
  if (process.env.TRANSFORMERS_CACHE) {
    transformers.env.cacheDir = process.env.TRANSFORMERS_CACHE;
  } else if (process.env.VERCEL || process.env.VERCEL_ENV) {
    transformers.env.cacheDir = path.join(os.tmpdir(), 'transformers-cache');
  }
  const model = await transformers.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');

  // Pre-compute anchor embeddings
  for (const [feature, text] of Object.entries(FEATURE_ANCHORS)) {
    const output = await model(text, { pooling: 'mean', normalize: true });
    anchorEmbeddings[feature] = Array.from(output.data);
  }
  embedder = model;
  console.log(`[Embeddings] Cached ${Object.keys(anchorEmbeddings).length} feature anchors`);
}

/**
 * Load the model once. Concurrent callers share the same load; a failed load is retried at
 * most once per INIT_RETRY_MS so an offline server does not stall every review.
 */
function initialize() {
  if (embedder) return Promise.resolve();
  if (process.env.EMBEDDINGS_DISABLED === 'true') {
    return Promise.reject(new Error('Embedding model disabled (EMBEDDINGS_DISABLED=true)'));
  }
  if (!initPromise) {
    if (Date.now() - lastInitFailure < INIT_RETRY_MS) {
      return Promise.reject(new Error('Embedding model unavailable (last load failed recently)'));
    }
    initPromise = loadModel().catch((err) => {
      lastInitFailure = Date.now();
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function isReady() {
  return !!embedder;
}

async function embed(text) {
  if (!embedder) await initialize();
  const output = await embedder(text, { pooling: 'mean', normalize: true });
  return Array.from(output.data);
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Competitive feature detection: score all anchors, keep the best match(es) in a tight band.
 * A single low global threshold caused many reviews to spuriously match `battery_life` first
 * (generic product language sitting close to that anchor in embedding space).
 */
function detectFeatures(reviewEmbedding) {
  const scored = [];
  for (const [feature, anchorEmb] of Object.entries(anchorEmbeddings)) {
    const sim = cosineSimilarity(reviewEmbedding, anchorEmb);
    scored.push({ feature, sim });
  }
  scored.sort((a, b) => b.sim - a.sim);

  const topSim = scored[0]?.sim ?? 0;
  if (topSim < MIN_TOP_SIMILARITY) {
    return {};
  }

  const floor = Math.max(MIN_TOP_SIMILARITY * 0.92, topSim - RELATIVE_BAND);
  const matches = {};
  let n = 0;
  for (const { feature, sim } of scored) {
    if (sim < floor) break;
    if (n >= MAX_DETECTED_FEATURES) break;
    matches[feature] = { similarity: sim };
    n++;
  }
  return matches;
}

/**
 * Fallback: always take a few strongest anchors so sparse reviews still populate dashboards.
 */
function softTopFeatures(reviewEmbedding) {
  const scored = [];
  for (const [feature, anchorEmb] of Object.entries(anchorEmbeddings)) {
    const sim = cosineSimilarity(reviewEmbedding, anchorEmb);
    scored.push({ feature, sim });
  }
  scored.sort((a, b) => b.sim - a.sim);
  const matches = {};
  for (let i = 0; i < Math.min(SOFT_MAX_FEATURES, scored.length); i++) {
    if (scored[i].sim < SOFT_MIN_SIM) break;
    matches[scored[i].feature] = { similarity: scored[i].sim };
  }
  return matches;
}

function getAnchorEmbeddings() {
  return anchorEmbeddings;
}

function getFeatureAnchors() {
  return FEATURE_ANCHORS;
}

module.exports = {
  initialize,
  isReady,
  embed,
  cosineSimilarity,
  detectFeatures,
  softTopFeatures,
  getAnchorEmbeddings,
  getFeatureAnchors,
  FEATURE_THRESHOLD,
};
