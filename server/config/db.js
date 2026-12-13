const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sequelize } = require('sequelize');
try { require('sqlite3'); } catch (e) {} // Force Vercel to bundle sqlite3

const DATA_DIR = path.join(__dirname, '..', 'data');
/** Pre-processed demo dataset shipped with the repo (seed reviews already run through the pipeline). */
const DEMO_DB = path.join(DATA_DIR, 'demo.sqlite');

function resolveSqliteStorage() {
  if (process.env.SQLITE_PATH) return process.env.SQLITE_PATH;
  // Vercel's filesystem is read-only except for the temp dir.
  if (process.env.VERCEL || process.env.VERCEL_ENV) return path.join(os.tmpdir(), 'prism.sqlite');
  return path.join(DATA_DIR, 'prism.sqlite');
}

/**
 * The working database is not committed. On first start, copy the demo dataset into place
 * so the dashboard has data immediately. Set SEED_DEMO_DB=false to start from an empty DB.
 */
function seedFromDemo(storage) {
  if (storage === ':memory:' || process.env.SEED_DEMO_DB === 'false') return;
  if (fs.existsSync(storage) || !fs.existsSync(DEMO_DB)) return;
  fs.mkdirSync(path.dirname(storage), { recursive: true });
  fs.copyFileSync(DEMO_DB, storage);
  console.log(`[DB] Seeded ${storage} from demo dataset`);
}

let sequelize;

if (process.env.POSTGRES_URL || process.env.DATABASE_URL) {
  const url = process.env.POSTGRES_URL || process.env.DATABASE_URL;
  sequelize = new Sequelize(url, {
    dialect: 'postgres',
    dialectModule: require('pg'),
    logging: false,
    dialectOptions: {
      ssl: {
        require: true,
        rejectUnauthorized: false
      }
    }
  });
} else {
  const storage = resolveSqliteStorage();
  if (storage !== ':memory:') fs.mkdirSync(path.dirname(storage), { recursive: true });
  seedFromDemo(storage);
  sequelize = new Sequelize({
    dialect: 'sqlite',
    storage,
    logging: false,
  });
}

module.exports = sequelize;
