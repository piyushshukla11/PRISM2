/**
 * Express app (no listening, no background work) — used by index.js, the Vercel function and
 * the tests.
 */
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');

const sequelize = require('./config/db');
const authMiddleware = require('./middleware/authMiddleware');
const { corsOrigin } = require('./config/cors');
const { reportsDir } = require('./utils/pdf');

let ready = null;
/** Create tables once per process (serverless cold starts included). */
function ensureDatabase() {
  if (!ready) {
    ready = sequelize.sync().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(cors({ origin: corsOrigin(), credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use(cookieParser());

  // Health check (no DB access)
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api', (req, res, next) => {
    ensureDatabase().then(() => next(), next);
  });

  // Public: login/register, review ingest from the simulation pages, survey forms from email.
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/reviews', require('./routes/reviews'));
  app.use('/api/survey', require('./routes/survey'));

  // Protected routes — require valid JWT
  app.use('/api/dashboard', authMiddleware, require('./routes/dashboard'));
  app.use('/api/alerts', authMiddleware, require('./routes/alerts'));
  app.use('/api/demo', authMiddleware, require('./routes/demo'));
  app.use('/api/reports', authMiddleware, require('./routes/reports'));
  app.use('/api/settings', authMiddleware, require('./routes/settings'));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // Generated reports and the simulation storefronts
  app.use('/reports', express.static(reportsDir()));
  app.use('/simulation', express.static(path.join(__dirname, '..', 'simulation')));

  // Errors: malformed JSON → 400, anything else → 500 without leaking internals
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
    console.error('[Server] Unhandled error:', err);
    if (res.headersSent) return res.end();
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp, ensureDatabase };
