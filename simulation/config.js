// Where the simulation pages send reviews and link to the dashboard.
// Served by the PRISM server (or the Vite dev proxy): same origin. Opened from disk: local backend.
(function () {
  var served = location.protocol === 'http:' || location.protocol === 'https:';
  window.PRISM_API_BASE = (served ? location.origin : 'http://localhost:5000') + '/api';
  // The backend on :5000 does not serve the React app; in development that is Vite on :5173.
  window.PRISM_DASHBOARD_URL = !served || location.port === '5000' ? 'http://localhost:5173' : location.origin + '/';
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('a.prism-footer-link').forEach(function (a) { a.href = window.PRISM_DASHBOARD_URL; });
  });
})();
