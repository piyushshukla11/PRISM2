const express = require('express');
const axios = require('axios');
const { Survey, Review } = require('../models');
const { buildSurveyFormHtml } = require('../utils/mailer');
const { getProductName } = require('../utils/productCatalog');
const { emitSurveySummary } = require('../utils/socket');

const router = express.Router();

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

async function geminiSummarize(normalizedText, productName, qaLines) {
  const prompt = `Original product review for "${productName}":
"${normalizedText}"

The customer answered these follow-up survey questions:
${qaLines}

Write a 2-sentence summary of what the customer confirmed about their experience 
and one specific actionable recommendation for the company.
Be direct and specific. No filler phrases.`;

  const fallback = `Customer answers: ${qaLines.replace(/\n+/g, ' ').slice(0, 600)}. Recommendation: review these responses with the ${productName} team.`;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fallback;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
    const response = await axios.post(
      url,
      { contents: [{ parts: [{ text: prompt }] }] },
      { timeout: 30000, headers: { 'x-goog-api-key': key } }
    );
    return (response.data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim() || fallback;
  } catch (err) {
    // A Gemini outage must not lose the customer's answers.
    console.warn('[Survey] Gemini summary failed:', err.message);
    return fallback;
  }
}

function page(title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body style="font-family:sans-serif;padding:24px">${body}</body></html>`;
}

router.get('/:surveyId', async (req, res) => {
  try {
    const survey = await Survey.findByPk(req.params.surveyId);
    if (!survey) {
      return res.status(404).send('Survey not found');
    }
    const productName = getProductName(survey.product_id);
    if (survey.status === 'responded') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(page('Thanks', 'You have already answered this survey. Thank you!'));
    }
    const html = buildSurveyFormHtml(survey.survey_id, productName, survey.questions, { baseUrl: '' });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (err) {
    console.error('[Survey GET]', err);
    return res.status(500).send('Error loading survey');
  }
});

router.post('/respond/:surveyId', async (req, res) => {
  try {
    const survey = await Survey.findByPk(req.params.surveyId);
    if (!survey) {
      return res.status(404).send('Survey not found');
    }
    if (survey.status === 'responded') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(409).send(page('Thanks', 'You have already answered this survey. Thank you!'));
    }

    const body = req.body || {};
    const answers = [body.q0, body.q1, body.q2, body.q3].map((a) =>
      a == null ? '' : String(a).slice(0, 1000)
    );
    const questions = survey.questions || [];

    const review = await Review.findByPk(survey.review_id);
    const normalizedText = review?.normalized_text || review?.review_text || '';
    const productName = getProductName(survey.product_id);

    const qaLines = questions.map((q, i) => `Q: ${q.question}\nA: ${answers[i] || '(no answer)'}`).join('\n\n');

    const summary = await geminiSummarize(normalizedText, productName, qaLines);

    await survey.update({
      responses: answers,
      status: 'responded',
      summary,
    });

    emitSurveySummary({
      survey_id: survey.survey_id,
      review_id: survey.review_id,
      product_id: survey.product_id,
      summary,
      respondent_email: survey.respondent_email,
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(page('Thanks', 'Thanks for your feedback. You can close this tab.'));
  } catch (err) {
    console.error('[Survey POST]', err);
    return res.status(500).send('Error saving response');
  }
});

module.exports = router;
