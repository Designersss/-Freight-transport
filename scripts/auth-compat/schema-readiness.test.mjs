import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { parseApiConfig } from "../../apps/api/dist/config/api-config.js";
import { createApp } from "../../apps/api/dist/create-app.js";
import { parseAuthConfig } from "../../packages/auth/dist/runtime.js";
import { authMigrations } from "../../packages/auth/dist/schema-readiness.js";

test("auth readiness manifest covers the current auth migrations", async () => {
  const entries = await readdir(
    new URL("../../packages/database/prisma/migrations/", import.meta.url),
    { withFileTypes: true },
  );
  const actual = entries
    .filter(
      (entry) =>
        entry.isDirectory() && entry.name >= "20261126030000_auth_foundation",
    )
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(authMigrations, actual);
});

test("readiness rejects partial auth schema without changing liveness", async () => {
  const databaseUrl = process.env.AUTH_READINESS_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_readiness");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  let app;
  let foundation;
  try {
    const config = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: databaseUrl,
    });
    app = await createApp(
      config,
      parseAuthConfig({
        NODE_ENV: "test",
        AUTH_BASE_URL: "http://127.0.0.1:4000",
        AUTH_WEB_ORIGIN: "http://127.0.0.1:3000",
        AUTH_SECRET: randomBytes(32).toString("hex"),
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
        SMTP_SECURITY: "local",
        SMTP_FROM: "auth@movaro.test",
      }),
    );
    foundation = await createApp(config);
    await app.init();
    await foundation.init();
    const get = (instance, path) =>
      instance
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: "GET",
          url: `/api/v1/health${path}`,
        });
    const ready = async (instance) => {
      const response = await get(instance, "/ready");
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { status: "ready" });
    };
    const unavailable = async (instance) => {
      const response = await get(instance, "/ready");
      assert.equal(response.statusCode, 503);
      const { error } = response.json();
      assert.equal(error.code, "SERVICE_UNAVAILABLE");
      assert.equal(typeof error.requestId, "string");
      assert.deepEqual(Object.keys(error).sort(), ["code", "requestId"]);
      assert.deepEqual(Object.keys(response.json()), ["error"]);
      const live = await get(instance, "");
      assert.equal(live.statusCode, 200);
      assert.deepEqual(live.json(), { status: "ok" });
    };
    await ready(app);
    await ready(foundation);

    // All DDL is confined to the separate, disposable readiness DB.
    // Restore each mutation before the next scenario, including on failure.
    for (const [remove, restore] of [
      [
        "ALTER TABLE localities RENAME TO readiness_missing_localities",
        "ALTER TABLE readiness_missing_localities RENAME TO localities",
      ],
      [
        "ALTER INDEX equipment_categories_name_ru_uidx RENAME TO readiness_missing_category_index",
        "ALTER INDEX readiness_missing_category_index RENAME TO equipment_categories_name_ru_uidx",
      ],
      [
        "ALTER TABLE company_regions RENAME CONSTRAINT company_regions_region_fkey TO readiness_missing_region_fk",
        "ALTER TABLE company_regions RENAME CONSTRAINT readiness_missing_region_fk TO company_regions_region_fkey",
      ],
      [
        "ALTER TABLE equipment_drivers RENAME CONSTRAINT equipment_drivers_equipment_fkey TO readiness_missing_equipment_fk",
        "ALTER TABLE equipment_drivers RENAME CONSTRAINT readiness_missing_equipment_fk TO equipment_drivers_equipment_fkey",
      ],
      [
        "ALTER TABLE admin_rate_limits RENAME TO readiness_missing_admin_limits",
        "ALTER TABLE readiness_missing_admin_limits RENAME TO admin_rate_limits",
      ],
      [
        "ALTER INDEX admin_rate_limits_key_uidx RENAME TO readiness_missing_admin_limit_index",
        "ALTER INDEX readiness_missing_admin_limit_index RENAME TO admin_rate_limits_key_uidx",
      ],
      [
        "ALTER TABLE registration_email_proofs RENAME TO readiness_missing_proofs",
        "ALTER TABLE readiness_missing_proofs RENAME TO registration_email_proofs",
      ],
      [
        'ALTER TABLE "account" RENAME COLUMN "registrationProofHash" TO readiness_missing_proof',
        'ALTER TABLE "account" RENAME COLUMN readiness_missing_proof TO "registrationProofHash"',
      ],
      [
        'ALTER TABLE "account" DISABLE TRIGGER account_finalize_email_registration',
        'ALTER TABLE "account" ENABLE TRIGGER account_finalize_email_registration',
      ],
      [
        "ALTER INDEX user_username_uidx RENAME TO readiness_missing_username_index",
        "ALTER INDEX readiness_missing_username_index RENAME TO user_username_uidx",
      ],
      [
        "ALTER TABLE telegram_bot_requests RENAME COLUMN registration_draft_id TO readiness_missing_draft_id",
        "ALTER TABLE telegram_bot_requests RENAME COLUMN readiness_missing_draft_id TO registration_draft_id",
      ],
      [
        "ALTER TABLE telegram_bot_requests RENAME CONSTRAINT telegram_bot_requests_registration_recovery_check TO readiness_missing_recovery_check",
        "ALTER TABLE telegram_bot_requests RENAME CONSTRAINT readiness_missing_recovery_check TO telegram_bot_requests_registration_recovery_check",
      ],
      [
        "ALTER TABLE equipment_occupancies RENAME CONSTRAINT equipment_occupancies_no_overlap TO readiness_missing_equipment_exclusion",
        "ALTER TABLE equipment_occupancies RENAME CONSTRAINT readiness_missing_equipment_exclusion TO equipment_occupancies_no_overlap",
      ],
      [
        "ALTER TABLE equipment_occupancies RENAME CONSTRAINT equipment_occupancies_maintenance_fkey TO readiness_missing_maintenance_fk",
        "ALTER TABLE equipment_occupancies RENAME CONSTRAINT readiness_missing_maintenance_fk TO equipment_occupancies_maintenance_fkey",
      ],
      [
        "ALTER TABLE equipment_maintenance RENAME CONSTRAINT equipment_maintenance_state_check TO readiness_missing_maintenance_state",
        "ALTER TABLE equipment_maintenance RENAME CONSTRAINT readiness_missing_maintenance_state TO equipment_maintenance_state_check",
      ],
      [
        "ALTER TABLE company_documents RENAME CONSTRAINT company_documents_subject_check TO readiness_missing_document_subject",
        "ALTER TABLE company_documents RENAME CONSTRAINT readiness_missing_document_subject TO company_documents_subject_check",
      ],
      [
        "ALTER TABLE company_documents RENAME CONSTRAINT company_documents_maintenance_fkey TO readiness_missing_document_work",
        "ALTER TABLE company_documents RENAME CONSTRAINT readiness_missing_document_work TO company_documents_maintenance_fkey",
      ],
      [
        "ALTER INDEX company_documents_storage_key_uidx RENAME TO readiness_missing_document_key",
        "ALTER INDEX readiness_missing_document_key RENAME TO company_documents_storage_key_uidx",
      ],
      [
        "ALTER INDEX service_orders_creation_request_uidx RENAME TO readiness_missing_creation_request",
        "ALTER INDEX readiness_missing_creation_request RENAME TO service_orders_creation_request_uidx",
      ],
      [
        "ALTER TABLE service_orders RENAME COLUMN creation_request_id TO readiness_missing_creation_id",
        "ALTER TABLE service_orders RENAME COLUMN readiness_missing_creation_id TO creation_request_id",
      ],
      [
        "ALTER TABLE service_orders RENAME COLUMN draft_payload TO readiness_missing_draft_payload",
        "ALTER TABLE service_orders RENAME COLUMN readiness_missing_draft_payload TO draft_payload",
      ],
      [
        "ALTER TABLE service_orders RENAME CONSTRAINT service_orders_draft_payload_check TO readiness_missing_draft_check",
        "ALTER TABLE service_orders RENAME CONSTRAINT readiness_missing_draft_check TO service_orders_draft_payload_check",
      ],
      [
        "ALTER TABLE service_orders RENAME CONSTRAINT service_orders_company_owner_fkey TO readiness_missing_order_owner",
        "ALTER TABLE service_orders RENAME CONSTRAINT readiness_missing_order_owner TO service_orders_company_owner_fkey",
      ],
      [
        "ALTER TABLE service_order_templates RENAME COLUMN snapshot TO readiness_missing_template_snapshot",
        "ALTER TABLE service_order_templates RENAME COLUMN readiness_missing_template_snapshot TO snapshot",
      ],
      [
        "ALTER TABLE service_orders RENAME CONSTRAINT service_orders_template_fkey TO readiness_missing_template_fk",
        "ALTER TABLE service_orders RENAME CONSTRAINT readiness_missing_template_fk TO service_orders_template_fkey",
      ],
      [
        "ALTER TABLE service_order_series RENAME COLUMN next_check_at TO readiness_missing_series_check_at",
        "ALTER TABLE service_order_series RENAME COLUMN readiness_missing_series_check_at TO next_check_at",
      ],
      [
        "ALTER INDEX service_order_occurrences_date_uidx RENAME TO readiness_missing_occurrence_date",
        "ALTER INDEX readiness_missing_occurrence_date RENAME TO service_order_occurrences_date_uidx",
      ],
      [
        "ALTER TABLE service_orders RENAME CONSTRAINT service_orders_occurrence_fkey TO readiness_missing_occurrence_fk",
        "ALTER TABLE service_orders RENAME CONSTRAINT readiness_missing_occurrence_fk TO service_orders_occurrence_fkey",
      ],
      [
        "ALTER TABLE service_order_attachments RENAME COLUMN storage_key TO readiness_missing_attachment_key",
        "ALTER TABLE service_order_attachments RENAME COLUMN readiness_missing_attachment_key TO storage_key",
      ],
      [
        "ALTER TABLE service_order_attachments RENAME CONSTRAINT service_order_attachments_order_fkey TO readiness_missing_attachment_fk",
        "ALTER TABLE service_order_attachments RENAME CONSTRAINT readiness_missing_attachment_fk TO service_order_attachments_order_fkey",
      ],
      [
        "ALTER TABLE service_order_notes RENAME COLUMN body TO readiness_missing_note_body",
        "ALTER TABLE service_order_notes RENAME COLUMN readiness_missing_note_body TO body",
      ],
      [
        "ALTER TABLE service_order_notes RENAME CONSTRAINT service_order_notes_body_check TO readiness_missing_note_check",
        "ALTER TABLE service_order_notes RENAME CONSTRAINT readiness_missing_note_check TO service_order_notes_body_check",
      ],
      [
        "ALTER TABLE service_order_history RENAME COLUMN kind TO readiness_missing_history_kind",
        "ALTER TABLE service_order_history RENAME COLUMN readiness_missing_history_kind TO kind",
      ],
      [
        "ALTER TABLE service_order_history RENAME CONSTRAINT service_order_history_kind_check TO readiness_missing_history_check",
        "ALTER TABLE service_order_history RENAME CONSTRAINT readiness_missing_history_check TO service_order_history_kind_check",
      ],
      [
        "ALTER TABLE service_order_lines RENAME CONSTRAINT service_order_lines_tariff_check TO readiness_missing_tariff_check",
        "ALTER TABLE service_order_lines RENAME CONSTRAINT readiness_missing_tariff_check TO service_order_lines_tariff_check",
      ],
      [
        "ALTER TABLE driver_bookings RENAME CONSTRAINT driver_bookings_no_overlap TO readiness_missing_driver_exclusion",
        "ALTER TABLE driver_bookings RENAME CONSTRAINT readiness_missing_driver_exclusion TO driver_bookings_no_overlap",
      ],
      [
        "ALTER TABLE user_profiles RENAME COLUMN time_zone TO readiness_missing_time_zone",
        "ALTER TABLE user_profiles RENAME COLUMN readiness_missing_time_zone TO time_zone",
      ],
      [
        "ALTER TABLE user_profiles RENAME CONSTRAINT user_profiles_time_zone_check TO readiness_missing_zone_check",
        "ALTER TABLE user_profiles RENAME CONSTRAINT readiness_missing_zone_check TO user_profiles_time_zone_check",
      ],
      [
        "ALTER TABLE user_profiles RENAME CONSTRAINT user_profiles_birth_date_check TO readiness_missing_birth_check",
        "ALTER TABLE user_profiles RENAME CONSTRAINT readiness_missing_birth_check TO user_profiles_birth_date_check",
      ],
    ]) {
      await pool.query(remove);
      try {
        await unavailable(app);
        await ready(foundation);
      } finally {
        await pool.query(restore);
      }
      await ready(app);
    }
    const migration = authMigrations.at(-1);
    const renamed = "readiness_missing_migration";
    const changed = await pool.query(
      "UPDATE _prisma_migrations SET migration_name = $2 WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL",
      [migration, renamed],
    );
    try {
      assert.equal(changed.rowCount, 1);
      await unavailable(app);
      await ready(foundation);
    } finally {
      await pool.query(
        "UPDATE _prisma_migrations SET migration_name = $2 WHERE migration_name = $1",
        [renamed, migration],
      );
    }
    await ready(app);

    await pool.query(
      "ALTER TABLE user_event_invalidations RENAME TO readiness_missing_events",
    );
    try {
      await unavailable(app);
      await unavailable(foundation);
    } finally {
      await pool.query(
        "ALTER TABLE readiness_missing_events RENAME TO user_event_invalidations",
      );
    }
    await ready(app);
    await ready(foundation);
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        await foundation?.close();
      } finally {
        await pool.end();
      }
    }
  }
});
