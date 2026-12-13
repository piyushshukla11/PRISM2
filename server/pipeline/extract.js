/**
 * Stage 3 — Feature Extraction & Sentiment
 * Hybrid: keyword/regex signals ∪ embedding anchors (see featureSignals.js) + per-feature sentiment.
 *
 * Each detected feature is scored on the clause of the review that talks about it, so
 * "great sound but the battery dies in 3 hours" is positive for performance and negative
 * for battery life. When the model is unavailable, detection falls back to keywords only.
 */
const embeddings = require('./embeddings');
const featureSignals = require('./featureSignals');

// Lightweight lexicon (VADER-style). Tokens are lower-cased words without punctuation.
const POSITIVE_WORDS = new Set([
  'good', 'great', 'excellent', 'amazing', 'awesome', 'fantastic', 'love', 'loved', 'loving',
  'perfect', 'best', 'wonderful', 'brilliant', 'superb', 'impressive', 'happy', 'nice',
  'fast', 'quick', 'quickly', 'smooth', 'solid', 'sturdy', 'reliable', 'durable', 'worth',
  'affordable', 'premium', 'beautiful', 'comfortable', 'satisfied', 'recommend', 'recommended',
  'outstanding', 'exceptional', 'pleased', 'delighted', 'efficient', 'decent', 'helpful',
  'responsive', 'snappy', 'crisp', 'clear', 'bright', 'vibrant', 'flawless', 'secure',
  'intact', 'genuine', 'prompt', 'resolved', 'polite', 'friendly', 'fine', 'okay', 'ok',
  'value', 'bargain', 'steal', 'quiet', 'silent', 'lasts', 'cool', 'cools', 'fresh',
  'accurate', 'precise', 'tight', 'clicky',
]);

const NEGATIVE_WORDS = new Set([
  'bad', 'terrible', 'awful', 'worst', 'horrible', 'hate', 'hated', 'poor', 'poorly',
  'cheap', 'cheaply', 'broken', 'broke', 'damaged', 'slow', 'slowly', 'lag', 'lags', 'laggy',
  'lagging', 'useless', 'waste', 'disappointed', 'disappointing', 'frustrating', 'defective',
  'flimsy', 'overpriced', 'expensive', 'costly', 'pricey', 'issue', 'issues', 'problem',
  'problems', 'complaint', 'refund', 'return', 'returned', 'fail', 'failed', 'fails', 'crash',
  'crashes', 'dead', 'weak', 'missing', 'delayed', 'delay', 'delays', 'late', 'pathetic',
  'regret', 'worse', 'forever', 'crushed', 'dented', 'torn', 'cracked', 'scratched', 'leaking',
  'leaks', 'noisy', 'overheats', 'overheating', 'drains', 'draining', 'dies', 'died',
  'stopped', 'faulty', 'unresponsive', 'rude', 'ignored', 'unhelpful', 'drift', 'drifting',
  'stuck', 'mushy', 'flicker', 'flickering', 'bleed', 'bleeding', 'buzz', 'buzzing',
  'crackling', 'static', 'hiss', 'disconnects', 'disconnecting', 'wobbly', 'loose', 'fake',
  'scam', 'mediocre', 'annoying', 'unusable', 'garbage', 'trash', 'junk', 'sucks', 'shoddy',
  'bent', 'smashed', 'wrong', 'unacceptable', 'sluggish', 'stutter', 'stutters', 'stuttering',
  'ghosting', 'meh', 'lousy', 'leak', 'hot', 'heats', 'freezes', 'hangs',
]);

const NEGATION_WORDS = new Set([
  'not', 'no', 'never', 'neither', 'nor', 'hardly', 'barely', 'without',
  "don't", "doesn't", "didn't", "won't", "wouldn't", "can't", 'cannot', "isn't", "wasn't",
  "aren't", "weren't", "couldn't", "shouldn't", 'dont', 'doesnt', 'didnt', 'wont', 'cant',
  'isnt', 'wasnt',
]);

/** A negation flips the next sentiment word within this many tokens ("not very good"). */
const NEGATION_WINDOW = 3;

/** Multi-word cues the word lists cannot see; each counts as one strong signal. */
const NEGATIVE_PHRASES = [
  /\bnever\s+(?:replied|responded|answered|arrived|came|worked|resolved|fixed|delivered|called)\b/,
  /\b(?:not|stopped|stop|doesn'?t|does not|didn'?t|did not|won'?t|isn'?t)\s+(?:work|working|works|charging|charge|connect|connecting|cooling|cool)\b/,
  /\btook\s+(?:forever|ages|too long|weeks|a month)\b/,
  /\bnot\s+worth\b/,
  /\bwaste\s+of\s+(?:money|time)\b/,
  /\bno\s+(?:response|reply|help|support|refund|update)\b/,
  /\b(?:barely|only)\s+(?:lasts?|lasted)\b/,
  /\b(?:lasts?|lasted)\s+(?:only|barely|just)\b/,
  /\btoo\s+(?:slow|expensive|costly|loud|hot|heavy|small|flimsy|pricey)\b/,
  /\bdies\s+(?:in|within|after|fast|quickly)\b/,
  /\bdrains?\s+(?:fast|quickly)\b/,
  /\bfalls?\s+apart\b/,
  /\bcould\s+be\s+better\b/,
];
const POSITIVE_PHRASES = [
  /\bworth\s+(?:every|the)\b/,
  /\bvalue\s+for\s+money\b/,
  /\bworks?\s+(?:great|well|perfectly|fine|flawlessly)\b/,
  /\b(?:lasts?|lasted)\s+(?:all\s+day|long|forever)\b/,
  /\barrived\s+(?:early|on\s*time|quickly|fast)\b/,
  /\bon\s+time\b/,
  /\bno\s+(?:issues?|problems?|complaints?|lag)\b/,
  /\bhighly\s+recommend/,
];

// Ambiguity confidence multipliers
const AMBIGUITY_MULTIPLIERS = {
  none: 1.00,
  vague: 0.85,
  mixed: 0.70,
  sarcasm: 0.55,
};

/** Lower-cased word tokens without punctuation (Unicode letters/digits, inner apostrophes kept). */
function tokenize(text) {
  return (String(text || '').toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}\p{M}\p{N}]+(?:'[\p{L}]+)?/gu) || []);
}

/** Split on sentence ends and contrastive conjunctions so each clause carries one opinion. */
function splitClauses(text) {
  return String(text || '')
    .split(/[.!?;\n]+|\s+(?:but|however|although|though|whereas|while|yet)\s+/i)
    .map((s) => s.trim())
    .filter((s) => tokenize(s).length > 0);
}

/**
 * @param {string} text
 * @param {number|null} [rating] star rating, used only when the text carries no polarity.
 */
function scoreSentiment(text, rating = null) {
  const lower = String(text || '').toLowerCase().replace(/[’`]/g, "'");
  const words = tokenize(lower);
  let positiveScore = 0;
  let negativeScore = 0;
  let negateFor = 0;

  for (const word of words) {
    if (NEGATION_WORDS.has(word)) {
      negateFor = NEGATION_WINDOW;
      continue;
    }
    const isPos = POSITIVE_WORDS.has(word);
    const isNeg = NEGATIVE_WORDS.has(word);
    if (isPos || isNeg) {
      const positive = negateFor > 0 ? isNeg : isPos;
      if (positive) positiveScore++;
      else negativeScore++;
      negateFor = 0;
    } else if (negateFor > 0) {
      negateFor--;
    }
  }

  for (const re of NEGATIVE_PHRASES) if (re.test(lower)) negativeScore += 2;
  for (const re of POSITIVE_PHRASES) if (re.test(lower)) positiveScore += 2;

  const total = positiveScore + negativeScore;
  if (total === 0 || positiveScore === negativeScore) {
    // No (or balanced) lexical evidence: fall back to the star rating.
    const sentiment = rating != null && rating <= 2 ? 'negative' : 'positive';
    return { sentiment, confidence: 0.5, positive: positiveScore, negative: negativeScore };
  }

  const sentiment = positiveScore > negativeScore ? 'positive' : 'negative';
  const confidence = Math.max(positiveScore, negativeScore) / total;
  return { sentiment, confidence: +confidence.toFixed(2), positive: positiveScore, negative: negativeScore };
}

function detectAmbiguity(text, sentimentResult, rating) {
  const words = tokenize(text).filter((w) => w.length > 2);

  // Vague: low lexical density (< 4 content words)
  if (words.length < 4) {
    return 'vague';
  }

  // Mixed: both positive and negative signals present with close scores
  const posCount = sentimentResult.positive ?? words.filter((w) => POSITIVE_WORDS.has(w)).length;
  const negCount = sentimentResult.negative ?? words.filter((w) => NEGATIVE_WORDS.has(w)).length;
  if (posCount > 0 && negCount > 0 && Math.abs(posCount - negCount) <= 1) {
    return 'mixed';
  }

  // Sarcasm: contradiction between rating and text sentiment
  if (rating !== null && rating !== undefined && posCount + negCount > 0) {
    if (rating >= 4 && sentimentResult.sentiment === 'negative') return 'sarcasm';
    if (rating <= 2 && sentimentResult.sentiment === 'positive') return 'sarcasm';
  }

  return null;
}

async function safeEmbed(text) {
  try {
    return await embeddings.embed(text);
  } catch (err) {
    return null;
  }
}

async function extract(normalizedText, rating, productId) {
  if (!normalizedText || normalizedText.trim().length === 0) {
    return { features: {}, embedding: null };
  }

  // Review embedding (null when the model is unavailable → keyword-only detection)
  const reviewEmbedding = await safeEmbed(normalizedText);

  const embeddingMatches = reviewEmbedding ? embeddings.detectFeatures(reviewEmbedding) : {};
  const keywordMatches = featureSignals.detectKeywordFeatures(normalizedText, productId);
  let featureMatches = featureSignals.mergeFeatureMatches(embeddingMatches, keywordMatches, 6);

  if (Object.keys(featureMatches).length === 0 && reviewEmbedding) {
    featureMatches = embeddings.softTopFeatures(reviewEmbedding);
  }

  if (Object.keys(featureMatches).length === 0) {
    return { features: {}, embedding: reviewEmbedding };
  }

  const clauses = splitClauses(normalizedText);
  const anchors = embeddings.getFeatureAnchors();
  const anchorEmbs = embeddings.getAnchorEmbeddings();

  // Embed each clause once (not once per feature × clause).
  const clauseEmbs = [];
  if (clauses.length > 1 && reviewEmbedding) {
    for (const clause of clauses) clauseEmbs.push(await safeEmbed(clause));
  }

  const features = {};
  const sortedMatches = Object.entries(featureMatches).sort(
    (a, b) => b[1].similarity - a[1].similarity
  );

  for (const [feature, match] of sortedMatches) {
    // Score sentiment on the clause that talks about this feature: a keyword hit wins,
    // then the clause closest to the feature anchor. Single-clause reviews use the whole text.
    let bestClause = normalizedText;
    if (clauses.length > 1) {
      let bestScore = -Infinity;
      clauses.forEach((clause, i) => {
        let score = featureSignals.matchesFeature(clause, feature, productId) ? 1 : 0;
        if (clauseEmbs[i] && anchorEmbs[feature]) {
          score += embeddings.cosineSimilarity(clauseEmbs[i], anchorEmbs[feature]);
        }
        if (score > bestScore) {
          bestScore = score;
          bestClause = clause;
        }
      });
    }

    const sentimentResult = scoreSentiment(bestClause, rating ?? null);
    const ambiguity = detectAmbiguity(bestClause, sentimentResult, rating ?? null);

    features[feature] = {
      sentiment: sentimentResult.sentiment,
      score: +match.similarity.toFixed(3),
      similarity_score: +match.similarity.toFixed(3),
      anchor: anchors[feature],
      evidence: bestClause.slice(0, 200),
      ambiguity: ambiguity,
      confidence_multiplier: AMBIGUITY_MULTIPLIERS[ambiguity || 'none'],
    };
  }

  return { features, embedding: reviewEmbedding };
}

module.exports = {
  process: extract,
  scoreSentiment,
  detectAmbiguity,
  tokenize,
  splitClauses,
  AMBIGUITY_MULTIPLIERS,
};
