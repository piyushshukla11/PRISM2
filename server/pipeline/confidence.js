/**
 * Stage 6 — Confidence Scoring & Ranking
 * Applies ambiguity penalty, computes confidence per cluster/issue,
 * maps to green/yellow/red levels, generates recommendations.
 */
const { v4: uuidv4 } = require('uuid');
const { Op } = require('sequelize');
const { GraphNode, Insight, Review } = require('../models');
const embeddings = require('./embeddings');
const { classifyCluster } = require('./graph');

// Confidence formula weights
// confidence = (frequency × 0.40) + (cluster_density × 0.35) + (sentiment_consistency × 0.25)

// Severity weights for ranking
const SEVERITY_WEIGHTS = { high: 3, medium: 2, low: 1 };

// Recommendation action map
const RECOMMENDATIONS = {
  battery_life: {
    systemic: 'Investigate battery component supplier. Consider hardware revision for next production batch.',
    batch: 'Check recent production batch for battery assembly defects. Isolate affected units.',
    isolated: 'Monitor battery complaints. May be usage-specific. Gather more data.',
  },
  packaging: {
    systemic: 'Overhaul packaging design and materials. Current packaging consistently fails in transit.',
    batch: 'Check packaging line for recent batches. Possible supplier or process change.',
    isolated: 'Likely transit damage. Monitor carrier performance.',
  },
  build_quality: {
    systemic: 'Review manufacturing quality control process. Consistent build quality complaints suggest design issue.',
    batch: 'Inspect recent production batch for material or assembly deviations.',
    isolated: 'Individual defect. Standard warranty process applies.',
  },
  customer_support: {
    systemic: 'Retrain support team. Review SLA and response protocols. Systemic dissatisfaction detected.',
    batch: 'Spike in support complaints. Check staffing levels and recent process changes.',
    isolated: 'Individual support experience. No systemic action needed.',
  },
  delivery_speed: {
    systemic: 'Review logistics partner performance. Consider switching carriers for affected regions.',
    batch: 'Recent delivery delays detected. Check warehouse capacity and carrier schedules.',
    isolated: 'Single delivery issue. No pattern detected.',
  },
  value_for_money: {
    systemic: 'Review pricing strategy. Customers consistently perceive product as overpriced for its category.',
    batch: 'Recent value perception drop. May correlate with competitor pricing changes.',
    isolated: 'Individual perception. No broad pricing action needed.',
  },
  performance: {
    systemic: 'Investigate performance bottlenecks. May require firmware/software update or hardware revision.',
    batch: 'Recent performance complaints. Check for software update issues or batch-specific hardware.',
    isolated: 'Individual performance issue. Standard troubleshooting applies.',
  },
};

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

/**
 * An issue is a feature that is talked about negatively inside one connected cluster of the
 * review graph. Lone reviews (single-node clusters) are pooled per feature into one
 * "isolated" issue so scattered one-off complaints do not flood the list.
 */
function collectIssueGroups(nodes) {
  const clusters = {};
  for (const node of nodes) {
    const cid = node.cluster_id || node.id;
    (clusters[cid] = clusters[cid] || []).push(node);
  }

  const groups = [];
  const isolated = {};
  for (const [clusterId, clusterNodes] of Object.entries(clusters)) {
    const byFeature = {};
    for (const node of clusterNodes) {
      const features = parseJson(node.features, []);
      const sentiments = parseJson(node.sentiments, {});
      for (const f of features) {
        const entry = (byFeature[f] = byFeature[f] || { negative: [], positive: 0 });
        if (sentiments[f] === 'negative') entry.negative.push(node);
        else entry.positive++;
      }
    }
    for (const [feature, { negative, positive }] of Object.entries(byFeature)) {
      if (negative.length === 0 || negative.length < positive) continue;
      if (clusterNodes.length === 1) {
        const pooled = (isolated[feature] = isolated[feature] || { negative: [], positive: 0 });
        pooled.negative.push(...negative);
        pooled.positive += positive;
        continue;
      }
      groups.push({ clusterId, feature, nodes: negative, positive, type: null });
    }
  }
  for (const [feature, { negative, positive }] of Object.entries(isolated)) {
    groups.push({ clusterId: 'isolated', feature, nodes: negative, positive, type: 'isolated' });
  }
  return groups;
}

async function processConfidence(productId) {
  const nodes = await GraphNode.findAll({ where: { product_id: productId } });
  const totalReviews = await Review.count({ where: { product_id: productId, status: 'processed' } });

  const reviewIds = [...new Set(nodes.map((n) => n.review_id).filter(Boolean))];
  const reviewRows = reviewIds.length
    ? await Review.findAll({ where: { id: { [Op.in]: reviewIds } }, attributes: ['id', 'features'] })
    : [];
  const reviewFeatures = {};
  for (const r of reviewRows) reviewFeatures[r.id] = parseJson(r.features, {});

  const existing = await Insight.findAll({ where: { product_id: productId } });
  const existingByKey = new Map(existing.map((i) => [`${i.feature}|${i.cluster_id}`, i]));
  const kept = new Set();
  const insights = [];

  for (const group of collectIssueGroups(nodes)) {
    const { clusterId, feature, nodes: issueNodes, positive } = group;
    const weeks = new Set(issueNodes.map((n) => n.week));
    const clusterType = group.type || classifyCluster(issueNodes.length, weeks.size);

    // confidence = (frequency × 0.40) + (cluster_density × 0.35) + (sentiment_consistency × 0.25)
    const frequencyScore = Math.min(1.0, issueNodes.length / Math.max(totalReviews * 0.3, 1));
    const clusterDensity = Math.min(1.0, issueNodes.length / 8);
    const sentimentConsistency = issueNodes.length / (issueNodes.length + positive);

    // Ambiguity penalty (sarcasm / mixed / vague mentions lower confidence), smoothed toward 1.0
    let ambiguityPenalty = 1.0;
    let ambiguityCount = 0;
    for (const node of issueNodes) {
      const multiplier = reviewFeatures[node.review_id]?.[feature]?.confidence_multiplier;
      if (multiplier) {
        ambiguityPenalty += multiplier;
        ambiguityCount++;
      }
    }
    if (ambiguityCount > 0) ambiguityPenalty = ambiguityPenalty / (ambiguityCount + 1);

    let confidence = ((frequencyScore * 0.40) + (clusterDensity * 0.35) + (sentimentConsistency * 0.25)) * ambiguityPenalty;

    // Embedding coherence bonus for semantically tight issues
    if (issueNodes.length >= 3) {
      const embs = issueNodes.slice(0, 10).map((n) => parseJson(n.embedding, null)).filter(Boolean);
      let coherentPairs = 0;
      let totalPairs = 0;
      for (let i = 0; i < embs.length; i++) {
        for (let j = i + 1; j < embs.length; j++) {
          if (embeddings.cosineSimilarity(embs[i], embs[j]) > 0.70) coherentPairs++;
          totalPairs++;
        }
      }
      if (totalPairs > 0 && coherentPairs / totalPairs > 0.5) {
        confidence = Math.min(1.0, confidence + 0.05);
      }
    }

    confidence = +Math.min(1.0, Math.max(0, confidence)).toFixed(3);

    // Level mapping
    let confidenceLevel;
    if (confidence >= 0.75) confidenceLevel = 'green';
    else if (confidence >= 0.45) confidenceLevel = 'yellow';
    else confidenceLevel = 'red';

    // Severity: by how many reviews report it; scattered one-offs never rank above medium
    let severity;
    if (issueNodes.length >= 8 && clusterType !== 'isolated') severity = 'high';
    else if (issueNodes.length >= 4) severity = 'medium';
    else severity = 'low';

    const affectedPct = totalReviews > 0 ? +Math.min(1, issueNodes.length / totalReviews).toFixed(2) : 0;

    const recommendation = (RECOMMENDATIONS[feature] && RECOMMENDATIONS[feature][clusterType])
      || `Monitor ${feature.replace(/_/g, ' ')} feedback. Cluster type: ${clusterType}.`;

    const values = {
      issue_type: clusterType,
      severity,
      confidence,
      confidence_level: confidenceLevel,
      affected_pct: affectedPct,
      recommendation,
    };
    const key = `${feature}|${clusterId}`;
    kept.add(key);
    const current = existingByKey.get(key);
    if (current) {
      await current.update(values);
    } else {
      await Insight.create({ id: uuidv4(), product_id: productId, feature, cluster_id: clusterId, ...values });
    }

    insights.push({ feature, clusterType, severity, confidence, confidenceLevel });
  }

  // Remove insights whose cluster merged away or whose complaints were outweighed.
  const stale = existing.filter((i) => !kept.has(`${i.feature}|${i.cluster_id}`)).map((i) => i.id);
  if (stale.length) await Insight.destroy({ where: { id: { [Op.in]: stale } } });

  return {
    insights_updated: insights.length,
    insights_removed: stale.length,
    top_issues: insights
      .sort((a, b) => (b.confidence * SEVERITY_WEIGHTS[b.severity]) - (a.confidence * SEVERITY_WEIGHTS[a.severity]))
      .slice(0, 5),
  };
}

async function processDemo(productId) {
  const result = await processConfidence(productId);
  return result;
}

module.exports = { process: processConfidence, processDemo, collectIssueGroups };
