/**
 * Dashboard Pre-computation Cache
 * Warms all product dashboards on server boot, serves from memory,
 * and invalidates per-product when new reviews flow through the pipeline.
 */
const { Op } = require('sequelize');

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes stale threshold

const store = {}; // { productId: { data, platform: { data }, ts } }
let warming = false;

const {
  FEATURE_KEYS,
  computeFeatureSentiment,
  computeHealthScore,
  buildProductSummary,
  rankIssues,
} = require('./metrics');
const { getWeekString, weekDistance } = require('./weeks');

const TREND_WINDOW_WEEKS = 4;
const TREND_MIN_MENTIONS = 3;
const { getProductName, NAMES } = require('./productCatalog');

function buildTimeseriesVisualHints(weeklyTrends) {
  const hints = [];
  for (const f of FEATURE_KEYS) {
    const series = weeklyTrends
      .map((w) => ({ week: w.week, neg: w[`${f}_negative`] }))
      .filter((x) => x.neg !== null && x.neg !== undefined);
    if (series.length < 4) continue;
    for (let i = 1; i < series.length - 1; i++) {
      const prev = series[i - 1].neg;
      const cur = series[i].neg;
      const next = series[i + 1].neg;
      if (prev < 0.32 && cur > 0.52 && next < 0.42) {
        hints.push({
          feature: f, week: series[i].week, pattern: 'batch_spike',
          label: 'Batch / logistics-type spike',
          detail: `${f.replace(/_/g, ' ')} complaints surged in one week then eased — typical of a bad shipment run or carrier glitch.`,
        });
        break;
      }
    }
    let climbRun = 0;
    for (let i = 1; i < series.length; i++) {
      if (series[i].neg > series[i - 1].neg + 0.025) {
        climbRun++;
        if (climbRun >= 3) {
          hints.push({
            feature: f, week: series[i].week, pattern: 'design_creep',
            label: 'Design / sustained issue',
            detail: `${f.replace(/_/g, ' ')} negative share climbed across several weeks — typical of a hardware or UX design problem rather than a single bad batch.`,
          });
          break;
        }
      } else {
        climbRun = 0;
      }
    }
  }
  return hints;
}

function parseReviewFeaturesForPrimary(featuresField) {
  if (!featuresField) return null;
  let f;
  try { f = typeof featuresField === 'string' ? JSON.parse(featuresField) : featuresField; } catch { return null; }
  const entries = Object.entries(f || {});
  if (!entries.length) return null;
  entries.sort((a, b) => {
    const sa = Number(a[1]?.similarity_score ?? a[1]?.score ?? 0);
    const sb = Number(b[1]?.similarity_score ?? b[1]?.score ?? 0);
    return sb - sa;
  });
  return { primary: entries[0][0], orderedKeys: entries.map(([k]) => k) };
}

/* ── Build dashboard for one product (optionally platform-filtered) ── */
async function buildDashboard(productId, platformFilter) {
  const { Review, GraphNode, GraphEdge, Insight } = require('../models');

  const where = { product_id: productId, status: 'processed' };
  if (platformFilter) where.platform = platformFilter;

  const reviews = await Review.findAll({ where });
  const allForProduct = await Review.findAll({ where: { product_id: productId } });

  const flaggedCount = allForProduct.filter(r => r.status === 'flagged').length;
  const reviewCount = allForProduct.length;
  const fs = computeFeatureSentiment(reviews);
  const healthScore = computeHealthScore(fs);

  const summary = buildProductSummary(fs, reviewCount);

  // Issues
  const issues = rankIssues(
    (await Insight.findAll({ where: { product_id: productId } })).map((i) => i.toJSON())
  );

  // Weekly trends
  const byWeek = {};
  for (const r of reviews) { const w = getWeekString(r.timestamp); if (!byWeek[w]) byWeek[w] = []; byWeek[w].push(r); }
  const allWeeks = Object.keys(byWeek).sort();
  const sortedWeeks = allWeeks.slice(-24);
  // Each point is a trailing window of TREND_WINDOW_WEEKS weeks: single weeks hold one or two
  // mentions per feature, which made every line jump between 0% and 100%.
  const weeklyTrends = sortedWeeks.map(w => {
    const windowReviews = allWeeks
      .filter((x) => x <= w && weekDistance(x, w) < TREND_WINDOW_WEEKS)
      .flatMap((x) => byWeek[x]);
    const wfs = computeFeatureSentiment(windowReviews);
    const entry = { week: w };
    for (const f of FEATURE_KEYS) {
      const enough = wfs[f] && wfs[f].count >= TREND_MIN_MENTIONS;
      entry[f] = enough ? wfs[f].positive : null;
      entry[`${f}_negative`] = enough ? wfs[f].negative : null;
      entry[`${f}_count`] = wfs[f] ? wfs[f].count : 0;
    }
    return entry;
  });
  const timeseries_visual = {
    hints: buildTimeseriesVisualHints(weeklyTrends),
    legend: {
      window: `Each point covers the ${TREND_WINDOW_WEEKS} weeks ending that week (${TREND_MIN_MENTIONS}+ mentions)`,
      positive_rate: 'Share of mentions scored positive (health view)',
      negative_rate: 'Share of mentions scored negative (complaints view)',
      batch_spike: 'Short sharp surge — often batch, carrier, or packaging wave',
      design_creep: 'Gradual climb — often core product design or durability',
    },
  };

  // What changed
  const whatChanged = {};
  if (sortedWeeks.length >= 2) {
    const cfs = computeFeatureSentiment(byWeek[sortedWeeks[sortedWeeks.length - 1]]);
    const pfs = computeFeatureSentiment(byWeek[sortedWeeks[sortedWeeks.length - 2]]);
    for (const f of FEATURE_KEYS) {
      const d = (cfs[f]?.positive ?? 0) - (pfs[f]?.positive ?? 0);
      whatChanged[f] = d > 0.05 ? 'up' : d < -0.05 ? 'down' : 'stable';
    }
  }

  // Graph data
  const nodes = await GraphNode.findAll({ where: { product_id: productId } });
  const nodeIds = nodes.map((n) => n.id);
  const reviewIds = [...new Set(nodes.map((n) => n.review_id).filter(Boolean))];
  const reviewRows = reviewIds.length > 0
    ? await Review.findAll({ where: { id: { [Op.in]: reviewIds } }, attributes: ['id', 'features'] })
    : [];
  const reviewFeatureMap = {};
  for (const r of reviewRows) reviewFeatureMap[r.id] = r.features;

  const edges = nodeIds.length > 0
    ? await GraphEdge.findAll({ where: { product_id: productId, source_node_id: { [Op.in]: nodeIds } } })
    : [];

  // Platform comparison
  const platformComp = {};
  for (const p of ['amazon', 'flipkart', 'jiomart', 'brand']) {
    const pr = reviews.filter(r => r.platform === p);
    if (pr.length > 0) {
      const pfs = computeFeatureSentiment(pr);
      platformComp[p] = { health_score: computeHealthScore(pfs), feature_sentiment: pfs };
    }
  }

  return {
    product_id: productId,
    health_score: healthScore,
    review_count: reviewCount,
    flagged_count: flaggedCount,
    feature_sentiment: fs,
    product_summary: summary,
    issues,
    weekly_trends: weeklyTrends,
    timeseries_visual,
    what_changed_this_week: whatChanged,
    graph_data: {
      nodes: nodes.map((n) => {
        let primary = null;
        let featureList = [];
        const fromReview = parseReviewFeaturesForPrimary(reviewFeatureMap[n.review_id]);
        if (fromReview) {
          primary = fromReview.primary;
          featureList = fromReview.orderedKeys;
        } else {
          try {
            featureList = n.features ? JSON.parse(n.features) : [];
            primary = featureList[0] || null;
          } catch {
            featureList = [];
          }
        }
        let sentiments = {};
        try { sentiments = n.sentiments ? JSON.parse(n.sentiments) : {}; } catch { sentiments = {}; }
        const sentiment = primary && sentiments[primary] != null
          ? sentiments[primary]
          : Object.values(sentiments)[0] || null;
        return { id: n.id, feature: primary, features: featureList, sentiment, week: n.week };
      }),
      edges: edges.map((e) => ({
        source: e.source_node_id, target: e.target_node_id, weight: e.weight,
      })),
    },
    platform_comparison: platformComp,
  };
}

/* ── Build leaderboard ───────────────────────────────────────────── */
async function buildLeaderboard() {
  const { Review } = require('../models');
  const reviews = await Review.findAll({ where: { status: 'processed' } });
  const byProduct = {};
  for (const r of reviews) {
    if (!byProduct[r.product_id]) byProduct[r.product_id] = [];
    byProduct[r.product_id].push(r);
  }
  return Object.entries(byProduct).map(([pid, prs]) => {
    const fs = computeFeatureSentiment(prs);
    return { product_id: pid, name: getProductName(pid), health_score: computeHealthScore(fs) };
  }).sort((a, b) => b.health_score - a.health_score);
}

/* ── Public API ──────────────────────────────────────────────────── */

async function warmAll() {
  warming = true;
  const t0 = Date.now();
  const products = Object.keys(NAMES);

  for (const pid of products) {
    try {
      const data = await buildDashboard(pid);
      store[pid] = { data, ts: Date.now() };
    } catch (err) {
      console.warn(`[Cache] Failed to warm ${pid}:`, err.message);
    }
  }

  try {
    store._leaderboard = { data: await buildLeaderboard(), ts: Date.now() };
  } catch (err) {
    console.warn('[Cache] Failed to warm leaderboard:', err.message);
  }

  warming = false;
  console.log(`[Cache] Dashboard cache warmed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

function getCache(productId) {
  const entry = store[productId];
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) return null; // stale
  return entry.data;
}

function setCache(productId, data) {
  store[productId] = { data, ts: Date.now() };
}

function setLeaderboardCache(data) {
  store._leaderboard = { data, ts: Date.now() };
}

function getLeaderboardCache() {
  const entry = store._leaderboard;
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) return null;
  return entry.data;
}

async function invalidateProduct(productId) {
  // Rebuild this product's cache in the background
  try {
    const data = await buildDashboard(productId);
    store[productId] = { data, ts: Date.now() };

    // Also refresh leaderboard
    store._leaderboard = { data: await buildLeaderboard(), ts: Date.now() };
  } catch (err) {
    console.warn(`[Cache] Invalidation rebuild failed for ${productId}:`, err.message);
    // Remove stale entry so next request falls through to live computation
    delete store[productId];
    delete store._leaderboard;
  }
}

module.exports = {
  warmAll,
  getCache,
  getLeaderboardCache,
  setCache,
  setLeaderboardCache,
  invalidateProduct,
  buildDashboard,
  buildLeaderboard,
  isWarming: () => warming,
};
