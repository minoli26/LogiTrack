"use strict";
/** User accounts. */
const { createDb, requireEnv } = require("@logitrack/common");

const db = createDb(requireEnv("DATABASE_URL"), "api-gateway");

module.exports = {
  migrate: () => db.migrate(`
    CREATE TABLE IF NOT EXISTS users (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name          text NOT NULL,
      email         text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      role          text NOT NULL CHECK (role IN ('client', 'driver')),
      client_id     text UNIQUE,
      company_name  text,
      driver_id     text UNIQUE,
      vehicle_id    text,
      created_at    timestamptz NOT NULL DEFAULT now()
    );`),

  findByEmail: (email) => db.one("SELECT * FROM users WHERE email = $1", [email]),

  /** Returns null if the email address is already registered. */
  create: (u) => db.one(
    `INSERT INTO users (name, email, password_hash, role, client_id, company_name, driver_id, vehicle_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (email) DO NOTHING RETURNING id`,
    [u.name, u.email, u.passwordHash, u.role, u.clientId, u.companyName, u.driverId, u.vehicleId]),

  remove: (id) => db.rows("DELETE FROM users WHERE id = $1", [id]),
  ping: () => db.one("SELECT 1 AS up").then(() => true, () => false),
  close: () => db.close(),
};
