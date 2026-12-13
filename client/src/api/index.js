const jsonHeaders = { 'Content-Type': 'application/json' };

/** Listeners notified when any API call comes back 401 (expired or missing session). */
const unauthorizedListeners = new Set();
export function onUnauthorized(fn) {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

async function request(url, options = {}) {
  const res = await fetch(url, { credentials: 'include', ...options });
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    unauthorizedListeners.forEach((fn) => fn());
  }
  return res;
}

export async function login(employeeId, password) {
  return request('/api/auth/login', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ employee_id: employeeId, password }),
  });
}

export async function register(employeeId, fullName, email, password) {
  return request('/api/auth/register', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ employee_id: employeeId, full_name: fullName, email, password }),
  });
}

export async function logout() {
  return request('/api/auth/logout', { method: 'POST' });
}

export async function getSession() {
  return request('/api/auth/me');
}

export async function fetchDashboardAll() {
  return request('/api/dashboard/all');
}

export async function fetchDashboard(productId, { platform, weekRange } = {}) {
  const q = new URLSearchParams();
  if (platform) q.set('platform', platform);
  if (weekRange) q.set('week_range', String(weekRange));
  const qs = q.toString();
  const url = `/api/dashboard/${encodeURIComponent(productId)}${qs ? `?${qs}` : ''}`;
  return request(url);
}

export async function fetchReviews(productId, { page = 1, limit = 15, feature, sentiment, platform } = {}) {
  const q = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (feature) q.set('feature', feature);
  if (sentiment) q.set('sentiment', sentiment);
  if (platform) q.set('platform', platform);
  return request(`/api/reviews/${encodeURIComponent(productId)}?${q}`);
}

export async function fetchAlerts() {
  return request('/api/alerts');
}

export async function generateReport(productId, platform = 'all') {
  return request('/api/reports/generate', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ product_id: productId, platform }),
  });
}

export async function runDemoPipeline(review, { signal } = {}) {
  return request('/api/demo/run', {
    method: 'POST',
    signal,
    headers: jsonHeaders,
    body: JSON.stringify({ review }),
  });
}

export async function setGeminiKey(apiKey) {
  return request('/api/settings/gemini-key', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ api_key: apiKey }),
  });
}

export async function getGeminiKeyStatus() {
  return request('/api/settings/gemini-key/status');
}

