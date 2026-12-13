/**
 * Generates simulation/reviews-data.js — the seed reviews shown on the simulation pages and
 * loaded into the demo database (server: npm run build:demo-db).
 *
 *   node simulation/generate-reviews.js            # timestamps relative to today
 *   SEED_ANCHOR=2026-12-13 node simulation/generate-reviews.js
 *
 * Uses a fixed PRNG seed so the same anchor date always produces the same file.
 * Scenario reviews (spikes, design issues) are written in varied wording by different users so
 * they survive the trust filter on their merits; only the deliberate spam scenarios repeat text.
 */
const fs = require('fs');
const path = require('path');

const PRODUCTS = ['prod_001', 'prod_002', 'prod_003', 'prod_004'];
const PLATFORMS = ['amazon', 'flipkart', 'jiomart', 'brand'];
const NAMES = ['Arjun', 'Priya', 'Rahul', 'Sneha', 'Mohammed', 'Kavitha', 'Vikram', 'Anjali', 'Suresh', 'Divya', 'Raj', 'Meera', 'Arun', 'Pooja', 'Karthik', 'Deepa', 'Amit', 'Shreya', 'Ravi', 'Nisha'];

// mulberry32: small deterministic PRNG
let seed = 0x5eed2026;
function random() {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const anchor = process.env.SEED_ANCHOR ? new Date(process.env.SEED_ANCHOR) : new Date();
anchor.setUTCHours(10, 0, 0, 0);

function daysAgo(d) {
  const t = new Date(anchor);
  t.setUTCDate(t.getUTCDate() - d);
  t.setUTCMinutes(Math.floor(random() * 600));
  return t.toISOString();
}

function randItem(arr) { return arr[Math.floor(random() * arr.length)]; }
function randInt(min, max) { return Math.floor(random() * (max - min + 1)) + min; }
function nonce() { return Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0'); }

const reviews = [];
let uid = 1000;

function addReview(product_id, platform, review_text, transcript, rating, days_ago, media_type = 'none') {
  reviews.push({
    product_id, platform, review_text, transcript, rating,
    user_id: `${randItem(NAMES).toLowerCase()}${uid++}@example.com`,
    media_type, timestamp: daysAgo(days_ago)
  });
}

// 1. BASE REVIEWS: 15 per product/platform spread across 180 days
const POSITIVE_BASE = [
  'Product is okay. Does the job as expected.', 'Battery life is quite decent.', 'Build quality is solid.',
  'Good value for money.', 'Delivery was fast and packaging was secure.',
];
const NEGATIVE_BASE = [
  'Performance is laggy.', 'Customer support never replied.', 'Packaging was crushed on arrival.',
  'Delivery took forever.', 'Not worth the price.',
];
PRODUCTS.forEach(prod => {
  PLATFORMS.forEach(plat => {
    for (let i = 0; i < 15; i++) {
      const isPositive = random() > 0.3;
      const text = randItem(isPositive ? POSITIVE_BASE : NEGATIVE_BASE);
      const r = isPositive ? randInt(4, 5) : randInt(1, 2);
      // Order reference keeps genuinely repeated short phrases distinct for the exact-duplicate check.
      addReview(prod, plat, `${text} [ref:${nonce()}]`, null, r, randInt(1, 180));
    }
  });
});

// 2. KANNADA REVIEWS (transcript = English translation supplied by the platform)
const kannada = [
  { t: 'ಬ್ಯಾಟರಿ ಬ್ಯಾಕಪ್ ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ.', tr: 'Battery backup is very good.', r: 5 },
  { t: 'ಪ್ಯಾಕಿಂಗ್ ಸರಿ ಇರಲಿಲ್ಲ.', tr: 'Packing was not good.', r: 2 },
  { t: 'ಈ ಬೆಲೆಗೆ ಇದು ಉತ್ತಮ ಉತ್ಪನ್ನ.', tr: 'This is a good product for this price.', r: 4 },
  { t: 'ಡೆಲಿವರಿ ತುಂಬಾ ತಡವಾಯಿತು.', tr: 'Delivery was very late.', r: 2 },
];
kannada.forEach(k => {
  addReview('prod_001', 'flipkart', k.t, k.tr, k.r, randInt(10, 50));
  addReview('prod_002', 'amazon', k.t, k.tr, k.r, randInt(10, 50));
});

// 3. AMBIGUOUS & VAGUE REVIEWS
addReview('prod_003', 'amazon', 'It is what it is.', null, 3, 20);
addReview('prod_003', 'jiomart', 'Not sure if I like it or not.', null, 3, 25);
addReview('prod_003', 'flipkart', 'Well...', null, 3, 30);
addReview('prod_003', 'brand', 'Could be better, could be worse.', null, 3, 35);

// 4. SARCASTIC REVIEWS
addReview('prod_001', 'amazon', 'Oh wow, the battery lasts a whole 30 minutes! Truly next-generation technology.', null, 1, 10);
addReview('prod_002', 'flipkart', 'My vegetables love the warm spa treatment this refrigerator provides.', null, 1, 15);
addReview('prod_004', 'brand', 'So glad the monitor came pre-shattered. Saved me the trouble of breaking it myself.', null, 1, 5);

// 5. BOT REVIEWS — trust filter flags these (generic one-word reviews)
for (let i = 0; i < 15; i++) {
  addReview('prod_001', randItem(PLATFORMS), 'good', null, 5, randInt(1, 10));
  addReview('prod_002', randItem(PLATFORMS), 'bad', null, 1, randInt(1, 10));
}

// 6. EXACT DUPLICATES — the same complaint pasted 8 times; trust filter keeps the first
const dupText = 'The customer support is absolutely terrible. They never answer the phone and hung up on me twice.';
for (let i = 0; i < 8; i++) {
  addReview('prod_003', 'amazon', dupText, null, 1, randInt(2, 5));
}

// 7. BATCH SPIKE — prod_001 battery complaints surge in the last week (live alert + batch issue)
const BATTERY_SPIKE = [
  'Battery life is terrible. It drains completely in less than an hour of use.',
  'The earbuds die within an hour even with ANC switched off.',
  'Battery drains fast, I have to charge the case twice a day now.',
  'Got a new unit last week and the battery barely lasts forty minutes.',
  'Charging takes ages and the battery is dead again by lunch.',
  'Right earbud battery drops from full to empty in under an hour.',
  'Battery backup is pathetic on this batch, nowhere near the advertised 30 hours.',
  'The battery stopped holding charge after just three days.',
  'Terrible battery. One movie and they are completely flat.',
  'Case battery drains overnight even when the buds are not in use.',
  'Battery percentage jumps from 80 to 10 within minutes, clearly defective cells.',
  'My replacement pair has the same weak battery problem as the first one.',
];
for (let i = 0; i < 24; i++) {
  addReview('prod_001', randItem(PLATFORMS), `${BATTERY_SPIKE[i % BATTERY_SPIKE.length]}${i >= BATTERY_SPIKE.length ? ` [ref:${nonce()}]` : ''}`, null, 1, randInt(0, 6));
}

// 8. DESIGN ISSUE — prod_004 build-quality complaints climbing over the last 100 days
const BUILD_CREEP = [
  'The build quality feels extremely cheap and plastic-like.',
  'The stand wobbles every time I type, the hinge feels flimsy.',
  'Plastic bezel started creaking within a month of use.',
  'Cheap plastic back panel, it flexes when you adjust the tilt.',
  'The stand joint is loose and the screen keeps sagging forward.',
  'Build quality is poor, there is a visible gap along the bezel.',
  'Buttons on the back feel mushy and cheap.',
  'The VESA mount holes are stripped and the plastic cracked.',
  'Flimsy construction, the whole monitor shakes on the desk.',
  'Stand base scratched immediately and feels like cheap material.',
];
for (let i = 0; i < 30; i++) {
  // Later weeks get more complaints: pick days with a bias toward recent dates.
  const day = Math.floor(100 * Math.sqrt(random()));
  addReview('prod_004', randItem(PLATFORMS), `${BUILD_CREEP[i % BUILD_CREEP.length]}${i >= BUILD_CREEP.length ? ` [ref:${nonce()}]` : ''}`, null, 2, 100 - day);
}

// Output script
const content = `(function() { window.REVIEWS_DATA = ${JSON.stringify(reviews, null, 2)}; })();\n`;
fs.writeFileSync(path.join(__dirname, 'reviews-data.js'), content);
console.log(`reviews-data.js generated with ${reviews.length} reviews (anchor ${anchor.toISOString().slice(0, 10)}).`);
