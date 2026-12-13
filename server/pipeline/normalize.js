/**
 * Stage 1 — Normalize
 * Calls Sarvam AI API to normalize multilingual/noisy review text to clean English.
 * Without a key (or when the API fails) the text is cleaned locally and its script is
 * used to guess the language; non-Latin text is kept, not stripped.
 */
const axios = require('axios');

/** Sarvam's mayura model accepts up to 1000 characters per request. */
const SARVAM_MAX_CHARS = 1000;

const SCRIPT_LANGUAGES = [
  [/[ऀ-ॿ]/, 'hi-IN'], // Devanagari
  [/[ঀ-৿]/, 'bn-IN'], // Bengali
  [/[਀-੿]/, 'pa-IN'], // Gurmukhi
  [/[઀-૿]/, 'gu-IN'], // Gujarati
  [/[଀-୿]/, 'od-IN'], // Odia
  [/[஀-௿]/, 'ta-IN'], // Tamil
  [/[ఀ-౿]/, 'te-IN'], // Telugu
  [/[ಀ-೿]/, 'kn-IN'], // Kannada
  [/[ഀ-ൿ]/, 'ml-IN'], // Malayalam
];

function guessLanguage(text) {
  for (const [re, code] of SCRIPT_LANGUAGES) {
    if (re.test(text)) return code;
  }
  return 'en';
}

function sarvamKey() {
  const key = (process.env.SARVAM_API_KEY || '').trim();
  if (!key || key.startsWith('your-')) return null;
  return key;
}

async function normalize(review) {
  // `transcript` holds the English transcript/translation when the platform provides one.
  const inputText = review.transcript || review.review_text;

  if (!inputText || inputText.trim().length === 0) {
    return { normalized_text: '', detected_language: 'unknown' };
  }

  const key = sarvamKey();
  if (key) {
    try {
      const response = await axios.post(
        'https://api.sarvam.ai/translate',
        {
          input: inputText.slice(0, SARVAM_MAX_CHARS),
          source_language_code: 'auto',
          target_language_code: 'en-IN',
          mode: 'formal',
          model: 'mayura:v1',
          enable_preprocessing: true,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'API-Subscription-Key': key,
          },
          timeout: 10000,
        }
      );

      return {
        normalized_text: basicCleanup(response.data.translated_text || inputText),
        detected_language: response.data.source_language_code || guessLanguage(inputText),
      };
    } catch (err) {
      console.warn(`[Stage 1] Sarvam API failed, using raw text: ${err.message}`);
    }
  }

  return {
    normalized_text: basicCleanup(inputText),
    detected_language: guessLanguage(review.review_text || inputText),
  };
}

/** Collapse whitespace and drop symbols/emoji, keeping letters and combining marks of any script. */
function basicCleanup(text) {
  return String(text)
    .replace(/[^\p{L}\p{M}\p{N}\s.,!?'’-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { process: normalize, basicCleanup, guessLanguage };
