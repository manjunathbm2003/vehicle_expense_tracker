// Postgres everywhere. With DATABASE_URL it is a real server (Neon, Render, your own).
// Without it, an embedded Postgres (PGlite) keeps the data in a folder, for development and tests.
import { mkdirSync } from 'node:fs';

// Each entry runs once, in order. To change the tables later, add a new entry. Never edit an old one.
const MIGRATIONS = [
  `CREATE TABLE users (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    google_sub TEXT UNIQUE,
    password TEXT,
    name TEXT,
    marketing BOOLEAN, -- null: not asked yet
    marketing_at TIMESTAMPTZ, -- when they last answered
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (google_sub IS NOT NULL OR password IS NOT NULL)
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  );
  CREATE INDEX sessions_by_user ON sessions (user_id);
  CREATE INDEX sessions_by_expiry ON sessions (expires_at);
  -- One row per bike, petrol fill, service, odometer reading, reminder or wish.
  CREATE TABLE items (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,
    bike TEXT,
    date DATE,
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE feedback (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX feedback_by_user ON feedback (user_id, created_at);
  CREATE INDEX feedback_by_date ON feedback (created_at);`,
  `ALTER TABLE users
    ADD COLUMN remind_email BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN reminded_at TIMESTAMPTZ, -- the last weekly reminder
    ADD COLUMN unsub UUID NOT NULL DEFAULT gen_random_uuid(); -- in the link that stops reminder emails
  -- Browsers that asked for notifications.
  CREATE TABLE devices (
    endpoint TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX devices_by_user ON devices (user_id);
  CREATE TABLE settings (name TEXT PRIMARY KEY, value JSONB NOT NULL);`,
  // auth_id is the person's id in Neon Auth, for email and password accounts.
  `ALTER TABLE users ADD COLUMN auth_id UUID UNIQUE;
  ALTER TABLE users DROP CONSTRAINT users_check;
  ALTER TABLE users ADD CONSTRAINT users_check CHECK (google_sub IS NOT NULL OR password IS NOT NULL OR auth_id IS NOT NULL);`,
];

async function migrate(run, exec) {
  await exec('CREATE TABLE IF NOT EXISTS migrations (n INTEGER PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = (await run('SELECT coalesce(max(n), 0) AS n FROM migrations')).rows[0].n;
  for (let n = done + 1; n <= MIGRATIONS.length; n++) {
    await exec(MIGRATIONS[n - 1]);
    await run('INSERT INTO migrations (n) VALUES ($1)', [n]);
  }
}

/** Returns { query(sql, params) -> rows, close() }. */
export async function openDb({ url, dir, onError = console.error } = {}) {
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 15_000 });
    // A dropped idle connection must not stop the server.
    pool.on('error', onError);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(727201)'); // two servers starting together take turns
      await migrate((q, p) => c.query(q, p), (q) => c.query(q));
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
    return { query: async (q, p) => (await pool.query(q, p)).rows, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  await lite.transaction((t) => migrate((q, p) => t.query(q, p), (q) => t.exec(q)));
  return { query: async (q, p) => (await lite.query(q, p)).rows, close: () => lite.close() };
}
