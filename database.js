import pg from 'pg';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { prizes } from './catalog.js';

export const schema = `
  CREATE TABLE IF NOT EXISTS campaign (
    singleton boolean PRIMARY KEY CHECK (singleton),
    winner_phone text, drawn_at timestamptz
  );
  ALTER TABLE campaign ADD COLUMN IF NOT EXISTS invalidated_draws jsonb NOT NULL DEFAULT '[]'::jsonb;
  INSERT INTO campaign (singleton) VALUES (true) ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS inventory (
    shop integer NOT NULL CHECK (shop IN (1, 2)),
    prize text NOT NULL,
    initial integer NOT NULL,
    remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND initial),
    PRIMARY KEY (shop, prize)
  );
  CREATE TABLE IF NOT EXISTS participants (
    phone text PRIMARY KEY, name text NOT NULL, shop integer NOT NULL CHECK (shop IN (1, 2)),
    prize text, consent text NOT NULL, request_id uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (shop, prize) REFERENCES inventory (shop, prize)
  );
`;

function postgresPool(url) {
  const connection = new URL(url);
  const isSupabase = connection.hostname.endsWith('.pooler.supabase.com') ||
    connection.hostname.endsWith('.supabase.co');
  const config = { connectionString: url, max: 3, connectionTimeoutMillis: 5000 };
  if (isSupabase) {
    for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) connection.searchParams.delete(key);
    config.connectionString = connection.toString();
    config.ssl = {
      ca: readFileSync(new URL('./supabase/prod-ca-2021.crt', import.meta.url), 'utf8'),
      rejectUnauthorized: true
    };
  }
  return new pg.Pool(config);
}

export function openDatabase({ url, directory = '.data', production }) {
  if (production && !url) throw new Error('DATABASE_URL em falta.');
  const local = url ? null : new PGlite(directory);
  const pool = url ? postgresPool(url) : null;

  async function transaction(work) {
    if (local) return local.transaction(work);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path TO roleta, pg_catalog');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  let initialized;
  function ready() {
    if (!local) return;
    initialized ??= transaction(async tx => {
      await tx.exec(schema);
      for (const [id, , , first, second] of prizes) {
        await tx.query(
          'INSERT INTO inventory VALUES (1,$1,$2,$2),(2,$1,$3,$3) ON CONFLICT DO NOTHING',
          [id, first, second]
        );
      }
    }).catch(error => {
      initialized = undefined;
      throw error;
    });
    return initialized;
  }

  return {
    async query(sql, params) {
      await ready();
      return local ? local.query(sql, params) : transaction(tx => tx.query(sql, params));
    },
    async transaction(work) {
      await ready();
      return transaction(work);
    },
    close: () => local ? local.close() : pool.end()
  };
}
