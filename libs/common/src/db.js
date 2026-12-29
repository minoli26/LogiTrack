"use strict";
const { Pool } = require("pg");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => UUID.test(value);

const toCamel = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const toSnake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camelRow = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [toCamel(k), v]));

/** Wrap a pool or a transaction client. Column names become camelCase properties. */
const queries = (runner) => {
  const rows = async (sql, params) => (await runner.query(sql, params)).rows.map(camelRow);
  return {
    rows,
    one: async (sql, params) => (await rows(sql, params))[0] ?? null,
    exec: async (sql) => { await runner.query(sql); }, // several statements, no result
  };
};

/**
 * Turn an object into "col = $n, …" for an UPDATE. Keys must come from our own
 * code, never from a request; values are always passed as parameters.
 */
function assignments(set, params) {
  return Object.entries(set).map(([key, value]) => {
    if (!/^[a-zA-Z]+$/.test(key)) throw new Error(`Invalid column: ${key}`);
    return `${toSnake(key)} = $${params.push(value)}`;
  }).join(", ");
}

/** PostgreSQL access for one service. */
function createDb(url, name, { max = 10 } = {}) {
  const pool = new Pool({ connectionString: url, max, connectionTimeoutMillis: 10_000, application_name: name });
  pool.on("error", (err) => console.error(`[${name}] database connection lost: ${err.message}`));

  /** Run fn inside a transaction; any error rolls everything back. */
  async function tx(fn) {
    const client = await pool.connect();
    let broken;
    try {
      await client.query("BEGIN");
      const result = await fn(queries(client));
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch((rollbackError) => { broken = rollbackError; });
      throw err;
    } finally {
      client.release(broken);
    }
  }

  /** Create missing tables. The lock keeps parallel instances from doing it twice. */
  async function migrate(schema) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await tx(async (t) => {
          await t.exec("SELECT pg_advisory_xact_lock(4711)");
          await t.exec(schema);
        });
      } catch (err) {
        if (attempt === 10) throw err;
        console.warn(`[${name}] database not ready: ${err.message}`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  return { ...queries(pool), tx, migrate, close: () => pool.end() };
}

module.exports = { createDb, assignments, isUuid };
