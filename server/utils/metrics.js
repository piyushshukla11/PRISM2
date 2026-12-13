/**
 * Dashboard / report metrics shared by dashboardCache.js and pdf.js (see docs/INSIGHTS.md).
 */

const FEATURE_WEIGHTS = {
  performance: 0.20,
  battery_life: 0.18,
  build_quality: 0.15,
  value_for_money: 0.15,
  customer_support: 0.12,
  delivery_speed: 0.10,
  packaging: 0.10,
};
const FEATURE_KEYS = Object.keys(FEATURE_WEIGHTS);

function parseFeatures(field) {
  if (!field) return null;
  if (typeof field !== 'string') return field;
  try { return JSON.parse(field); } catch { return null; }
}

/** Per-feature share of positive / negative mentions: { feature: { positive, negative, count } }. */
function computeFeatureSentiment(reviews) {
  const stats = {};
  for (const r of reviews) {
    const feats = parseFeatures(r.features);
    if (!feats) continue;
    for (const [f, d] of Object.entries(feats)) {
      if (!stats[f]) stats[f] = { positive: 0, negative: 0, count: 0 };
      stats[f].count++;
      if (d && d.sentiment === 'positive') stats[f].positive++;
      else stats[f].negative++;
    }
  }
  const result = {};
  for (const [f, s] of Object.entries(stats)) {
    result[f] = {
      positive: s.count > 0 ? +(s.positive / s.count).toFixed(2) : 0,
      negative: s.count > 0 ? +(s.negative / s.count).toFixed(2) : 0,
      count: s.count,
    };
  }
  return result;
}

/**
 * health = Σ(positive_rate × weight) / Σ(weight) over the features that have mentions, × 100.
 * Normalising by the weights present keeps a product that is never discussed in, say,
 * packaging from being penalised as if every packaging mention were negative.
 */
function computeHealthScore(featureSentiment) {
  let score = 0;
  let weight = 0;
  for (const [f, w] of Object.entries(FEATURE_WEIGHTS)) {
    const s = featureSentiment[f];
    if (!s || !s.count) continue;
    score += s.positive * w;
    weight += w;
  }
  return weight > 0 ? Math.round((score / weight) * 100) : 0;
}

function getSentimentLabel(pct) {
  if (pct >= 0.80) return 'Overwhelmingly Positive';
  if (pct >= 0.65) return 'Mostly Positive';
  if (pct >= 0.50) return 'Moderately Positive';
  if (pct >= 0.35) return 'Mixed';
  return 'Mostly Negative';
}

/** Steam-style summary string, e.g. "Mixed (48% positive, 120 reviews), driven by battery life (61%) issues". */
function buildProductSummary(featureSentiment, reviewCount) {
  const values = Object.values(featureSentiment);
  const totalPos = values.reduce((s, f) => s + f.positive * f.count, 0);
  const totalCnt = values.reduce((s, f) => s + f.count, 0);
  const posPct = totalCnt > 0 ? totalPos / totalCnt : 0;
  const topIssues = Object.entries(featureSentiment)
    .filter(([, v]) => v.negative > 0.3)
    .sort((a, b) => b[1].negative - a[1].negative)
    .slice(0, 2)
    .map(([f, d]) => `${f.replace(/_/g, ' ')} (${Math.round(d.negative * 100)}%)`)
    .join(' and ');
  let summary = `${getSentimentLabel(posPct)} (${Math.round(posPct * 100)}% positive, ${reviewCount} reviews)`;
  if (topIssues) summary += `, driven by ${topIssues} issues`;
  return summary;
}

const SEVERITY_WEIGHTS = { high: 3, medium: 2, low: 1 };

/** Rank issues by confidence × severity weight (docs/INSIGHTS.md, Recommendations Panel). */
function rankIssues(issues) {
  return [...issues].sort(
    (a, b) =>
      (b.confidence || 0) * (SEVERITY_WEIGHTS[b.severity] || 1) -
      (a.confidence || 0) * (SEVERITY_WEIGHTS[a.severity] || 1)
  );
}

module.exports = {
  FEATURE_WEIGHTS,
  FEATURE_KEYS,
  SEVERITY_WEIGHTS,
  parseFeatures,
  computeFeatureSentiment,
  computeHealthScore,
  getSentimentLabel,
  buildProductSummary,
  rankIssues,
};
