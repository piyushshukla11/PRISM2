/**
 * Rebuild server/data/demo.sqlite: run every seed review in simulation/reviews-data.js through
 * the full pipeline into a fresh database, then compact it. The server copies this file to its
 * working DB on first start.
 *
 *   cd server && npm run build:demo-db
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const out = path.join(__dirname, '..', 'data', 'demo.sqlite');
const tmp = `${out}.building`;
fs.rmSync(tmp, { force: true });

execFileSync(process.execPath, [path.join(__dirname, '..', 'bulk-ingest.js'), '--fresh'], {
  stdio: 'inherit',
  env: { ...process.env, SQLITE_PATH: tmp, SEED_DEMO_DB: 'false' },
});

const sqlite3 = require('sqlite3');
const db = new sqlite3.Database(tmp);
db.exec('DELETE FROM surveys; DELETE FROM users; VACUUM;', (err) => {
  db.close(() => {
    if (err) {
      console.error('[demo-db] VACUUM failed:', err.message);
      process.exit(1);
    }
    fs.renameSync(tmp, out);
    console.log(`[demo-db] Wrote ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
  });
});
