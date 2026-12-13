/**
 * Stage 4 — Graph Integration
 * Creates graph nodes for reviews, draws weighted edges to existing nodes,
 * classifies clusters (systemic / batch / isolated).
 */
const { v4: uuidv4 } = require('uuid');
const { GraphNode, GraphEdge } = require('../models');
const embeddings = require('./embeddings');
const { getWeekString, weekDistance } = require('../utils/weeks');

/**
 * Edge weight formula:
 *   edge_weight = (feature_overlap × 0.5) + (sentiment_match × 0.3) + (week_proximity × 0.2)
 * Bonus of +0.06…+0.14 for close embeddings; reviews that share topics but disagree on all
 * of them are never linked. Threshold: edge_weight > 0.30.
 */
const EDGE_THRESHOLD = 0.30;

function featureKeysBySimilarity(extractResult) {
  return Object.entries(extractResult.features || {})
    .sort(
      (a, b) =>
        (b[1].similarity_score ?? b[1].score ?? 0) -
        (a[1].similarity_score ?? a[1].score ?? 0)
    )
    .map(([k]) => k);
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

/**
 * Edge weight between a new review `a` ({ features[], sentiments{}, week, embedding[] })
 * and a stored GraphNode `b` (JSON columns). Returns 0 when the two should not be linked.
 */
function edgeWeightBetween(a, b) {
  const features = a.features || [];
  const sentiments = a.sentiments || {};
  const existFeatures = parseJson(b.features, []);
  const existSentiments = parseJson(b.sentiments, {});

  // Feature overlap
  const sharedFeatures = features.filter(f => existFeatures.includes(f));
  const allFeatures = new Set([...features, ...existFeatures]);
  const featureOverlap = allFeatures.size > 0 ? sharedFeatures.length / allFeatures.size : 0;

  // Sentiment match on shared features
  let sentimentMatch = 0;
  if (sharedFeatures.length > 0) {
    const matches = sharedFeatures.filter(f => sentiments[f] === existSentiments[f]);
    sentimentMatch = matches.length / sharedFeatures.length;
    // Opposite opinions about the same topics are not the same issue: no edge.
    if (sentimentMatch === 0) return 0;
  }

  // Week proximity (1.0 if same week, 0.0 at 4+ week gap)
  const weekProximity = Math.max(0, 1 - weekDistance(a.week, b.week) / 4);

  let edgeWeight = (featureOverlap * 0.5) + (sentimentMatch * 0.3) + (weekProximity * 0.2);

  // Semantic neighbours: link reviews that are close in embedding space (issue overlap optional)
  const existEmb = a.embedding ? parseJson(b.embedding, null) : null;
  if (a.embedding && existEmb) {
    const sim = embeddings.cosineSimilarity(a.embedding, existEmb);
    if (sim > 0.78) {
      edgeWeight = Math.min(1.0, edgeWeight + 0.14);
    } else if (sim > 0.62) {
      edgeWeight = Math.min(1.0, edgeWeight + 0.10);
    } else if (sim > 0.52) {
      edgeWeight = Math.min(1.0, edgeWeight + 0.06);
    }
    // Pure semantic edge when little feature overlap but same-week + similar text
    if (featureOverlap === 0 && sim > 0.55 && weekProximity >= 0.5) {
      edgeWeight = Math.max(edgeWeight, sim * 0.42 + weekProximity * 0.18);
    }
  }

  return edgeWeight;
}

async function processGraph(review, extractResult) {
  const features = featureKeysBySimilarity(extractResult);
  const sentiments = {};
  for (const [f, data] of Object.entries(extractResult.features || {})) {
    sentiments[f] = data.sentiment;
  }

  const week = getWeekString(review.timestamp || new Date());

  // Create graph node
  const node = await GraphNode.create({
    id: uuidv4(),
    review_id: review.id,
    product_id: review.product_id,
    platform: review.platform,
    features: JSON.stringify(features),
    sentiments: JSON.stringify(sentiments),
    week,
    embedding: extractResult.embedding ? JSON.stringify(extractResult.embedding) : null,
  });

  // Find existing nodes for this product and compute edges
  const existingNodes = await GraphNode.findAll({
    where: { product_id: review.product_id },
  });

  const newEdges = [];
  const candidate = { features, sentiments, week, embedding: extractResult.embedding || null };
  for (const existing of existingNodes) {
    if (existing.id === node.id) continue;
    const edgeWeight = edgeWeightBetween(candidate, existing);
    if (edgeWeight > EDGE_THRESHOLD) {
      newEdges.push({
        id: uuidv4(),
        source_node_id: node.id,
        target_node_id: existing.id,
        weight: +edgeWeight.toFixed(3),
        product_id: review.product_id,
      });
    }
  }
  if (newEdges.length) await GraphEdge.bulkCreate(newEdges);

  // Classify clusters
  await classifyClusters(review.product_id);
  await node.reload();

  return {
    node_id: node.id,
    edges_created: newEdges.length,
    cluster_id: node.cluster_id,
    cluster_type: node.cluster_type,
  };
}

async function classifyClusters(productId) {
  const nodes = await GraphNode.findAll({ where: { product_id: productId } });
  const edges = await GraphEdge.findAll({ where: { product_id: productId } });

  // Build adjacency list
  const adj = {};
  for (const n of nodes) adj[n.id] = [];
  for (const e of edges) {
    if (adj[e.source_node_id]) adj[e.source_node_id].push(e.target_node_id);
    if (adj[e.target_node_id]) adj[e.target_node_id].push(e.source_node_id);
  }

  // Connected components via BFS
  const visited = new Set();
  const clusters = [];

  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const component = [];
    const queue = [n.id];
    while (queue.length > 0) {
      const curr = queue.shift();
      if (visited.has(curr)) continue;
      visited.add(curr);
      component.push(curr);
      for (const neighbor of (adj[curr] || [])) {
        if (!visited.has(neighbor)) queue.push(neighbor);
      }
    }
    clusters.push(component);
  }

  // Classify each cluster
  const nodeMap = {};
  for (const n of nodes) nodeMap[n.id] = n;

  for (const component of clusters) {
    const clusterNodes = component.map(id => nodeMap[id]).filter(Boolean);
    const weeks = new Set(clusterNodes.map(n => n.week));
    // Stable id: the smallest node id in the component. It survives re-classification, so
    // insights keyed on cluster_id are updated in place instead of duplicated on every review.
    const clusterId = [...component].sort()[0];
    const clusterType = classifyCluster(clusterNodes.length, weeks.size);

    for (const n of clusterNodes) {
      if (n.cluster_id !== clusterId || n.cluster_type !== clusterType) {
        await n.update({ cluster_id: clusterId, cluster_type: clusterType });
      }
    }
  }
}

/**
 * Threshold-based cluster type (docs/INSIGHTS.md): ≥8 nodes over ≥3 weeks is systemic,
 * ≥5 nodes within ≤2 weeks is a batch, a lone node is isolated.
 */
function classifyCluster(size, weekCount) {
  if (size >= 8 && weekCount >= 3) return 'systemic';
  if (size >= 5 && weekCount <= 2) return 'batch';
  if (size <= 1) return 'isolated';
  return weekCount >= 3 ? 'systemic' : 'batch';
}

/**
 * Demo Center: how this review would connect to the existing graph, without writing anything.
 */
async function processDemo(review, extractResult) {
  const features = featureKeysBySimilarity(extractResult);
  const sentiments = {};
  for (const [f, data] of Object.entries(extractResult.features || {})) sentiments[f] = data.sentiment;
  const candidate = {
    features,
    sentiments,
    week: getWeekString(review.timestamp || new Date()),
    embedding: extractResult.embedding || null,
  };

  const existingNodes = await GraphNode.findAll({ where: { product_id: review.product_id } });
  const linked = [];
  for (const existing of existingNodes) {
    const weight = edgeWeightBetween(candidate, existing);
    if (weight > EDGE_THRESHOLD) linked.push({ node: existing, weight });
  }
  linked.sort((a, b) => b.weight - a.weight);

  // The cluster most of the strongest links point into is where this review would land.
  const clusterVotes = {};
  for (const { node } of linked.slice(0, 20)) {
    const key = node.cluster_id || node.id;
    clusterVotes[key] = clusterVotes[key] || { count: 0, type: node.cluster_type };
    clusterVotes[key].count++;
  }
  const best = Object.values(clusterVotes).sort((a, b) => b.count - a.count)[0];

  return {
    features_detected: features,
    edges_created: linked.length,
    nodes_compared: existingNodes.length,
    strongest_weight: linked[0] ? +linked[0].weight.toFixed(3) : null,
    cluster_type: best ? best.type : 'isolated',
    week: candidate.week,
    preview: true,
  };
}

module.exports = {
  process: processGraph,
  processDemo,
  classifyClusters,
  classifyCluster,
  edgeWeightBetween,
  featureKeysBySimilarity,
  EDGE_THRESHOLD,
};
