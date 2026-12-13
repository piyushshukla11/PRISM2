// API tests against the real app on an ephemeral port and an in-memory DB.
process.env.SQLITE_PATH = ':memory:';
process.env.SEED_DEMO_DB = 'false';
process.env.EMBEDDINGS_DISABLED = 'true';
process.env.SARVAM_API_KEY = '';
process.env.GEMINI_API_KEY = '';
process.env.SMTP_USER = '';
process.env.REPORTS_DIR = require('path').join(require('os').tmpdir(), `prism-test-reports-${process.pid}`);

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');

let server;
let base;
let cookie;

async function api(path, { method = 'GET', body, auth = true, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

test('health check', async () => {
  const r = await api('/api/health', { auth: false });
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'ok');
});

test('login, session, wrong credentials and logout', async () => {
  const bad = await api('/api/auth/login', { method: 'POST', body: { employee_id: 'x', password: 'y' } });
  assert.equal(bad.status, 401);
  assert.ok(bad.json.error);

  const missing = await api('/api/auth/login', { method: 'POST', body: {} });
  assert.equal(missing.status, 400);

  const ok = await api('/api/auth/login', { method: 'POST', body: { employee_id: 'npd570', password: 'notre570' } });
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /token=.*HttpOnly/i);
  cookie = setCookie.split(';')[0];

  const me = await api('/api/auth/me');
  assert.equal(me.json.employee_id, 'npd570');
  assert.equal((await api('/api/auth/me', { auth: false })).status, 401);

  const out = await api('/api/auth/logout', { method: 'POST' });
  assert.match(out.headers.get('set-cookie'), /token=;/);
});

test('registration validates input and signs in', async () => {
  const badEmail = await api('/api/auth/register', {
    method: 'POST',
    body: { employee_id: 'emp1', full_name: 'Test User', email: 'not-an-email', password: 'secret123' },
  });
  assert.equal(badEmail.status, 400);
  const r = await api('/api/auth/register', {
    method: 'POST',
    body: { employee_id: 'emp1', full_name: 'Test User', email: 'test@example.com', password: 'secret123' },
  });
  assert.equal(r.status, 201);
  const login = await api('/api/auth/login', { method: 'POST', body: { employee_id: 'emp1', password: 'secret123' } });
  assert.equal(login.status, 200);
});

test('protected routes require a session', async () => {
  for (const path of ['/api/dashboard/all', '/api/alerts', '/api/reviews/prod_001', '/api/settings/gemini-key/status']) {
    assert.equal((await api(path, { auth: false })).status, 401, path);
  }
  assert.equal((await api('/api/demo/run', { method: 'POST', body: {}, auth: false })).status, 401);
});

test('ingest validates payloads', async () => {
  const cases = [
    {},
    { product_id: 'prod_001', platform: 'ebay', rating: 3, user_id: 'u', review_text: 'fine product here' },
    { product_id: 'prod_001', platform: 'amazon', rating: 9, user_id: 'u', review_text: 'fine product here' },
    { product_id: 'prod_001', platform: 'amazon', rating: 3, user_id: 'u' },
    { product_id: '../etc', platform: 'amazon', rating: 3, user_id: 'u', review_text: 'x y z' },
  ];
  for (const body of cases) {
    assert.equal((await api('/api/reviews/ingest', { method: 'POST', body, auth: false })).status, 400, JSON.stringify(body));
  }
  const malformed = await api('/api/reviews/ingest', { method: 'POST', body: '{"oops', auth: false });
  assert.equal(malformed.status, 400);
});

test('ingested reviews are processed and listed with filters', async () => {
  await api('/api/auth/login', { method: 'POST', body: { employee_id: 'npd570', password: 'notre570' } })
    .then((r) => { cookie = r.headers.get('set-cookie').split(';')[0]; });

  const texts = [
    ['The battery dies within two hours of use', 1],
    ['Delivery was quick and the box was intact', 5],
    ['Battery drains fast even on standby here', 2],
  ];
  for (const [review_text, rating] of texts) {
    const r = await api('/api/reviews/ingest', {
      method: 'POST',
      auth: false,
      body: { product_id: 'prod_001', platform: 'amazon', review_text, rating, user_id: 'buyer@example.com' },
    });
    assert.equal(r.status, 201);
  }
  assert.ok(await waitFor(async () => (await api('/api/reviews/prod_001?limit=10')).json.reviews.every((r) => r.status === 'processed')));

  const all = await api('/api/reviews/prod_001?limit=2');
  assert.equal(all.json.total, 3);
  assert.equal(all.json.reviews.length, 2);
  assert.ok(!('user_id' in all.json.reviews[0]), 'customer ids are not exposed');
  assert.ok(!('embedding' in all.json.reviews[0]));

  const negBattery = await api('/api/reviews/prod_001?feature=battery_life&sentiment=negative&limit=1');
  assert.equal(negBattery.json.total, 2, 'filtering happens before pagination');
  assert.equal(negBattery.json.reviews.length, 1);

  const dash = await api('/api/dashboard/prod_001');
  assert.equal(dash.status, 200);
  assert.ok(dash.json.issues.some((i) => i.feature === 'battery_life'));
});

test('report generation escapes input and serves the file', async () => {
  const bad = await api('/api/reports/generate', { method: 'POST', body: { product_id: 'prod_001', platform: '<script>' } });
  assert.equal(bad.status, 400);
  const r = await api('/api/reports/generate', { method: 'POST', body: { product_id: 'prod_001' } });
  assert.equal(r.status, 200);
  const file = await api(r.json.report_url, { auth: false });
  assert.equal(file.status, 200);
  assert.match(file.text, /PRISM Intelligence Report/);
  assert.match(file.text, /Paralink Nord 3 Pro/);
});

test('demo run streams all seven stages and returns an answerable survey', async () => {
  const r = await api('/api/demo/run', {
    method: 'POST',
    body: { review: { product_id: 'prod_001', platform: 'amazon', rating: 2, review_text: 'Sound is great but the battery dies in 3 hours. Box arrived crushed.' } },
  });
  assert.equal(r.status, 200);
  const events = r.text.trim().split('\n\n').map((block) => {
    const [ev, data] = block.split('\n');
    return { event: ev.slice(7), data: JSON.parse(data.slice(6)) };
  });
  const done = events.filter((e) => e.event === 'stage' && e.data.status !== 'running');
  assert.deepEqual(done.map((e) => e.data.stage), [1, 2, 3, 4, 5, 6, 7]);
  assert.ok(!r.text.includes('"embedding"'), 'embeddings are not streamed');
  const s3 = done[2].data;
  assert.equal(s3.features.battery_life.sentiment, 'negative');
  assert.equal(typeof done[5].data.result.health_score, 'number');
  const s7 = done[6].data;
  assert.equal(s7.delivery, 'link');
  assert.equal(events.at(-1).event, 'done');

  const form = await api(s7.survey_url, { auth: false });
  assert.match(form.text, /<form method="post" action="\/api\/survey\/respond\//);
  const answer = await fetch(`${base}/api/survey/respond/${s7.survey_id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'q0=about+3+hours&q1=Yes&q2=two+weeks&q3=2',
  });
  assert.equal(answer.status, 200);
  const again = await fetch(`${base}/api/survey/respond/${s7.survey_id}`, { method: 'POST', body: '' });
  assert.equal(again.status, 409);
});

test('unknown API routes return JSON 404', async () => {
  const r = await api('/api/nope');
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'Not found');
});
