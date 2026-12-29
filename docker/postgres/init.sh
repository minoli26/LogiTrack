#!/bin/sh
# Runs once, when the database volume is created.
# Every service gets its own database and an account that can only reach that database.
set -eu
for entry in "auth:$AUTH_DB_PASSWORD" "orders:$ORDERS_DB_PASSWORD" "drivers:$DRIVERS_DB_PASSWORD" "tracking:$TRACKING_DB_PASSWORD"; do
  name="${entry%%:*}"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v name="$name" -v password="${entry#*:}" <<'SQL'
CREATE ROLE :"name" LOGIN PASSWORD :'password';
CREATE DATABASE :"name" OWNER :"name";
REVOKE CONNECT, TEMPORARY ON DATABASE :"name" FROM PUBLIC;
SQL
done
