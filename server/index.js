require('dotenv').config();
const http = require('http');

const { createApp, ensureDatabase } = require('./app');

const app = createApp();

if (process.env.VERCEL) {
  // Serverless: Vercel invokes the app per request (Socket.io is not available there).
  module.exports = app;
} else {
  const { initSocket } = require('./utils/socket');
  const server = http.createServer(app);
  initSocket(server);

  const PORT = process.env.PORT || 5000;

  (async function start() {
    try {
      await ensureDatabase();
      console.log('[DB] Database synced');

      // Pre-load embedding model (async, non-blocking)
      const embeddings = require('./pipeline/embeddings');
      embeddings.initialize().then(() => {
        console.log('[Embeddings] Model loaded and anchor embeddings cached');
      }).catch(err => {
        console.warn('[Embeddings] Model unavailable, using keyword-only feature detection:', err.message);
      });

      // Warm dashboard cache (preprocess all review data)
      const { warmAll } = require('./utils/dashboardCache');
      warmAll().catch(err => {
        console.warn('[Cache] Dashboard cache warmup failed (will compute on demand):', err.message);
      });

      server.listen(PORT, () => {
        console.log(`[Server] PRISM backend running on http://localhost:${PORT}`);
      });
    } catch (err) {
      console.error('[Server] Failed to start:', err);
      process.exit(1);
    }
  })();
}
