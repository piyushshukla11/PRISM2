/**
 * Allowed browser origins for the API and Socket.io: CORS_ORIGINS (comma-separated) when set,
 * otherwise any origin is reflected (local development: Vite dev server, simulation pages).
 */
function corsOrigin() {
  const list = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list : true;
}

module.exports = { corsOrigin };
