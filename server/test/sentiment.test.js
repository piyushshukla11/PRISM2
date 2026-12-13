const test = require('node:test');
const assert = require('node:assert/strict');

const { scoreSentiment, splitClauses, tokenize, detectAmbiguity } = require('../pipeline/extract');
const { basicCleanup, guessLanguage } = require('../pipeline/normalize');

test('negative seed phrases score negative (punctuation and phrases)', () => {
  for (const [text, rating] of [
    ['Delivery took forever. [ref:d0hh]', 1],
    ['Customer support never replied.', 2],
    ['Packaging was crushed on arrival.', 1],
    ['Performance is laggy.', 2],
    ['Not worth the price.', 1],
    ['Packing was not good.', 2],
    ['Delivery was very late.', 2],
    ['battery lasts only 2 hours', 3],
    ['It stopped working after a week', 3],
  ]) {
    assert.equal(scoreSentiment(text, rating).sentiment, 'negative', text);
  }
});

test('positive seed phrases score positive', () => {
  for (const [text, rating] of [
    ['Battery life is quite decent.', 5],
    ['Build quality is solid.', 4],
    ['Good value for money.', 5],
    ['Delivery was fast and packaging was secure.', 5],
    ['Battery backup is very good.', 5],
    ['Not bad at all', 4],
    ['no issues so far, works great', 5],
  ]) {
    assert.equal(scoreSentiment(text, rating).sentiment, 'positive', text);
  }
});

test('no lexical evidence falls back to the star rating', () => {
  assert.equal(scoreSentiment('It arrived on a Tuesday', 1).sentiment, 'negative');
  assert.equal(scoreSentiment('It arrived on a Tuesday', 5).sentiment, 'positive');
  assert.equal(scoreSentiment('It arrived on a Tuesday', null).sentiment, 'positive');
});

test('clauses split on sentence ends and contrastive conjunctions', () => {
  assert.deepEqual(
    splitClauses('Sound is great but battery dies in 3 hours. Box arrived crushed!'),
    ['Sound is great', 'battery dies in 3 hours', 'Box arrived crushed']
  );
});

test('tokenizer keeps non-Latin scripts and drops punctuation', () => {
  assert.deepEqual(tokenize('Laggy!!! (really)'), ['laggy', 'really']);
  assert.ok(tokenize('ಡೆಲಿವರಿ ತುಂಬಾ ತಡವಾಯಿತು.').length === 3);
});

test('rating fallback is not reported as sarcasm', () => {
  const s = scoreSentiment('Arrived in the box it came in', 1);
  assert.equal(detectAmbiguity('Arrived in the box it came in', s, 1), null);
});

test('local cleanup keeps Indic text and guesses the language from the script', () => {
  assert.equal(basicCleanup('ಡೆಲಿವರಿ ತುಂಬಾ ತಡವಾಯಿತು. 👎'), 'ಡೆಲಿವರಿ ತುಂಬಾ ತಡವಾಯಿತು.');
  assert.equal(basicCleanup('  great   phone!! ★★★ '), 'great phone!!');
  assert.equal(guessLanguage('ಡೆಲಿವರಿ ತುಂಬಾ ತಡವಾಯಿತು'), 'kn-IN');
  assert.equal(guessLanguage('बैटरी जल्दी खत्म'), 'hi-IN');
  assert.equal(guessLanguage('battery dies fast'), 'en');
});
