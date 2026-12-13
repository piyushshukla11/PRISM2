/**
 * PDF Report Generator
 * Renders a consulting-style PDF report for a product using inline HTML.
 * Renders to PDF with Puppeteer when it is installed; otherwise the HTML report is served
 * as-is (it prints cleanly to PDF from the browser).
 *
 * Structure:
 * 1. Cover page — product name, date, platform scope
 * 2. Executive summary — health score, top 3 issues
 * 3. Feature-level analysis — sentiment bars per feature
 * 4. Product-level summary — Steam-style summary string
 * 5. Issue deep-dives — type, confidence, affected %, timeline
 * 6. Recommendations — full priority list with actions
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Review, Insight } = require('../models');
const { getProductName } = require('./productCatalog');

const {
  computeFeatureSentiment,
  computeHealthScore,
  buildProductSummary,
  rankIssues,
} = require('./metrics');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Where reports are written and served from (/reports). Serverless hosts only allow the temp dir. */
function reportsDir() {
  if (process.env.REPORTS_DIR) return process.env.REPORTS_DIR;
  if (process.env.VERCEL || process.env.VERCEL_ENV) return path.join(os.tmpdir(), 'prism-reports');
  return path.join(__dirname, '..', 'reports');
}

/**
 * Generates the HTML content for the PDF report.
 */
function generateReportHTML(data) {
  const { productId, productName = productId, platform, healthScore, reviewCount, flaggedCount,
    featureSentiment, summary, issues, generatedAt } = data;

  const featureBarsHTML = Object.entries(featureSentiment)
    .sort((a, b) => b[1].count - a[1].count)
    .map(([feature, stats]) => {
      const posWidth = Math.round(stats.positive * 100);
      const negWidth = Math.round(stats.negative * 100);
      return `
        <div style="margin-bottom: 12px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
            <span style="font-weight: 600; text-transform: capitalize;">${escapeHtml(feature.replace(/_/g, ' '))}</span>
            <span style="color: #94a3b8; font-size: 12px;">${stats.count} reviews</span>
          </div>
          <div style="display: flex; height: 24px; border-radius: 4px; overflow: hidden; background: #334155;">
            <div style="width: ${posWidth}%; background: #22c55e; display: flex; align-items: center; justify-content: center; font-size: 11px; color: white; font-weight: 600;">${posWidth}%</div>
            <div style="width: ${negWidth}%; background: #ef4444; display: flex; align-items: center; justify-content: center; font-size: 11px; color: white; font-weight: 600;">${negWidth}%</div>
          </div>
        </div>`;
    }).join('');

  const issuesHTML = issues.slice(0, 10).map((issue, idx) => {
    const confColor = issue.confidence_level === 'green' ? '#22c55e' : issue.confidence_level === 'yellow' ? '#eab308' : '#ef4444';
    const sevColor = issue.severity === 'high' ? '#ef4444' : issue.severity === 'medium' ? '#eab308' : '#22c55e';
    return `
      <div style="background: #1e293b; border-radius: 8px; padding: 16px; margin-bottom: 12px; border-left: 4px solid ${sevColor};">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <h4 style="margin: 0; text-transform: capitalize; color: #f1f5f9;">${escapeHtml((issue.feature || '').replace(/_/g, ' '))}</h4>
          <div style="display: flex; gap: 8px; align-items: center;">
            <span style="background: ${sevColor}22; color: ${sevColor}; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; text-transform: uppercase;">${escapeHtml(issue.severity)}</span>
            <span style="background: ${confColor}22; color: ${confColor}; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600;">${escapeHtml(issue.issue_type)}</span>
          </div>
        </div>
        <div style="display: flex; gap: 24px; margin-bottom: 8px; font-size: 13px; color: #94a3b8;">
          <span>Confidence: <strong style="color: ${confColor};">${Math.round((issue.confidence || 0) * 100)}%</strong></span>
          <span>Affected: <strong>${Math.round((issue.affected_pct || 0) * 100)}%</strong> of reviews</span>
        </div>
        <p style="margin: 0; font-size: 13px; color: #cbd5e1; line-height: 1.5;">${escapeHtml(issue.recommendation || 'No recommendation available.')}</p>
      </div>`;
  }).join('');

  const topIssues = issues.slice(0, 3);
  const execSummaryItems = topIssues.map(i =>
    `<li style="margin-bottom: 6px;"><strong style="text-transform: capitalize;">${escapeHtml((i.feature || '').replace(/_/g, ' '))}</strong> — ${escapeHtml(i.severity)} severity, ${escapeHtml(i.issue_type)} issue (${Math.round((i.confidence || 0) * 100)}% confidence)</li>`
  ).join('');

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, sans-serif;
      background: #0f172a;
      color: #e2e8f0;
      padding: 40px;
      line-height: 1.6;
    }
    .page-break { page-break-before: always; }
    h1 { font-size: 28px; color: #f1f5f9; margin-bottom: 8px; }
    h2 { font-size: 20px; color: #f1f5f9; margin-bottom: 16px; border-bottom: 2px solid #334155; padding-bottom: 8px; }
    h3 { font-size: 16px; color: #f1f5f9; margin-bottom: 12px; }
    .section { margin-bottom: 32px; }
    .card { background: #1e293b; border-radius: 12px; padding: 24px; margin-bottom: 16px; }
    .score-badge {
      display: inline-flex; align-items: center; justify-content: center;
      width: 80px; height: 80px; border-radius: 50%;
      background: linear-gradient(135deg, #22c55e, #16a34a);
      color: white; font-size: 32px; font-weight: 700;
    }
    .meta { color: #94a3b8; font-size: 13px; }
  </style>
</head>
<body>

  <!-- Section 1: Cover -->
  <div class="section" style="text-align: center; padding: 60px 0;">
    <h1 style="font-size: 36px; margin-bottom: 16px;">PRISM Intelligence Report</h1>
    <p style="font-size: 18px; color: #94a3b8; margin-bottom: 8px;">Product: <strong style="color: #f1f5f9; text-transform: capitalize;">${escapeHtml(productName)}</strong></p>
    <p style="font-size: 14px; color: #64748b;">Platform: ${escapeHtml(platform)} | Generated: ${escapeHtml(generatedAt)}</p>
    <div style="margin-top: 40px;">
      <div class="score-badge" style="margin: 0 auto; width: 120px; height: 120px; font-size: 48px;">${healthScore}</div>
      <p style="margin-top: 12px; color: #94a3b8;">Health Score</p>
    </div>
  </div>

  <!-- Section 2: Executive Summary -->
  <div class="page-break"></div>
  <div class="section">
    <h2>Executive Summary</h2>
    <div class="card">
      <p style="font-size: 15px; margin-bottom: 16px;">${escapeHtml(summary)}</p>
      <div style="display: flex; gap: 32px; margin-bottom: 16px;">
        <div><span class="meta">Total Reviews</span><br><strong style="font-size: 24px;">${reviewCount}</strong></div>
        <div><span class="meta">Flagged</span><br><strong style="font-size: 24px; color: #ef4444;">${flaggedCount}</strong></div>
        <div><span class="meta">Health Score</span><br><strong style="font-size: 24px; color: #22c55e;">${healthScore}/100</strong></div>
      </div>
      ${topIssues.length > 0 ? `
        <h3>Top Issues</h3>
        <ol style="padding-left: 20px; color: #cbd5e1; font-size: 14px;">
          ${execSummaryItems}
        </ol>
      ` : '<p class="meta">No significant issues detected.</p>'}
    </div>
  </div>

  <!-- Section 3: Feature Analysis -->
  <div class="section">
    <h2>Feature-Level Sentiment Analysis</h2>
    <div class="card">
      ${featureBarsHTML || '<p class="meta">No feature data available.</p>'}
    </div>
  </div>

  <!-- Section 4: Product Summary -->
  <div class="page-break"></div>
  <div class="section">
    <h2>Product Summary</h2>
    <div class="card" style="text-align: center; padding: 32px;">
      <p style="font-size: 18px; font-style: italic; color: #f1f5f9;">"${escapeHtml(summary)}"</p>
    </div>
  </div>

  <!-- Section 5: Issue Deep-Dives -->
  <div class="section">
    <h2>Issue Analysis & Recommendations</h2>
    ${issuesHTML || '<div class="card"><p class="meta">No issues to report.</p></div>'}
  </div>

  <!-- Footer -->
  <div style="text-align: center; padding: 24px 0; border-top: 1px solid #334155; margin-top: 32px;">
    <p class="meta">Generated by PRISM — Customer Review Intelligence Platform</p>
    <p class="meta">${generatedAt}</p>
  </div>

</body>
</html>`;
}

/**
 * Generate a PDF report for a product.
 * @param {string} productId - Product ID to report on
 * @param {string} platform - Platform filter ('all' for all platforms)
 * @param {string} reportId - UUID for the report file
 * @returns {object} - { filePath, reportUrl }
 */
async function generatePDF(productId, platform, reportId) {
  // Gather data
  const where = { product_id: productId, status: 'processed' };
  if (platform && platform !== 'all') where.platform = platform;

  const reviews = await Review.findAll({ where });
  const allForProduct = await Review.findAll({ where: { product_id: productId } });
  const flaggedCount = allForProduct.filter(r => r.status === 'flagged').length;
  const reviewCount = allForProduct.length;

  const featureSentiment = computeFeatureSentiment(reviews);
  const healthScore = computeHealthScore(featureSentiment);
  const summary = buildProductSummary(featureSentiment, reviewCount);

  // Issues, in the same priority order as the dashboard
  const issues = rankIssues(
    (await Insight.findAll({ where: { product_id: productId } })).map((i) => i.toJSON())
  );

  const generatedAt = new Date().toISOString().split('T')[0];

  const html = generateReportHTML({
    productId,
    productName: getProductName(productId),
    platform: platform || 'all',
    healthScore,
    reviewCount,
    flaggedCount,
    featureSentiment,
    summary,
    issues,
    generatedAt,
  });

  const dir = reportsDir();
  fs.mkdirSync(dir, { recursive: true });

  // The HTML report is always written; it opens in the browser and prints to PDF.
  const htmlPath = path.join(dir, `${reportId}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');

  // Render a real PDF when Puppeteer is installed (optional dependency).
  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch {
    return { filePath: htmlPath, reportUrl: `/reports/${reportId}.html` };
  }

  let browser;
  try {
    browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    const pdfPath = path.join(dir, `${reportId}.pdf`);
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      margin: { top: '20px', right: '20px', bottom: '20px', left: '20px' },
    });
    fs.unlinkSync(htmlPath);
    return { filePath: pdfPath, reportUrl: `/reports/${reportId}.pdf` };
  } catch (err) {
    console.warn(`[PDF] PDF rendering failed, serving HTML report: ${err.message}`);
    return { filePath: htmlPath, reportUrl: `/reports/${reportId}.html` };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

module.exports = { generatePDF, generateReportHTML, reportsDir, escapeHtml };
