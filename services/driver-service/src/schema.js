"use strict";
const { OUTBOX_SCHEMA } = require("@logitrack/common");

module.exports = `
  CREATE TABLE IF NOT EXISTS drivers (
    driver_id  text PRIMARY KEY,
    name       text NOT NULL,
    vehicle_id text NOT NULL,
    available  boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS deliveries (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id        uuid NOT NULL UNIQUE,
    driver_id       text NOT NULL REFERENCES drivers,
    client_id       text NOT NULL,
    package_id      text NOT NULL,
    pickup_address  text NOT NULL DEFAULT '',
    address         text NOT NULL,
    recipient_name  text NOT NULL,
    recipient_phone text NOT NULL DEFAULT '',
    weight          text NOT NULL DEFAULT '',
    notes           text NOT NULL DEFAULT '',
    priority        text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'HIGH')),
    sequence        integer NOT NULL,
    eta_minutes     integer,
    location        jsonb,
    manifest_date   text NOT NULL,                     -- YYYY-MM-DD in the operating time zone
    status          text NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'FAILED')),
    proof_type      text CHECK (proof_type IN ('signature', 'photo')),
    failure_reason  text,
    completed_at    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS deliveries_by_driver ON deliveries (driver_id, manifest_date);
  CREATE INDEX IF NOT EXISTS deliveries_open ON deliveries (driver_id)
    WHERE status IN ('PENDING', 'PICKED_UP', 'IN_TRANSIT');

  -- Images are kept apart so that manifests stay small
  CREATE TABLE IF NOT EXISTS proofs (
    order_id    uuid PRIMARY KEY REFERENCES deliveries (order_id),
    client_id   text NOT NULL,
    type        text NOT NULL,
    mime        text NOT NULL,
    data        bytea NOT NULL,
    captured_at timestamptz NOT NULL DEFAULT now()
  );

  -- The current optimised route of each driver
  CREATE TABLE IF NOT EXISTS routes (
    driver_id               text PRIMARY KEY REFERENCES drivers,
    ros_route_id            text NOT NULL,
    total_distance_km       double precision,
    total_estimated_minutes integer,
    stops                   jsonb NOT NULL,
    updated_at              timestamptz NOT NULL DEFAULT now()
  );
  ${OUTBOX_SCHEMA}`;
