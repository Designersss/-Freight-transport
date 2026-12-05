import type { Pool } from "pg";

// Keep this deployment contract in sync with auth migrations. The integration
// suite checks the manifest against the actual migration directories.
export const authMigrations = [
  "20261126030000_auth_foundation",
  "20261126040000_auth_mail_limits",
  "20261127060000_registration_draft_username",
  "20261127070000_username_change_cooldown",
  "20261127080000_profile_photo_key",
  "20261127090000_profile_photo_cleanup",
  "20261127100000_profile_photo_scan",
  "20261127110000_telegram_account_identity",
  "20261127120000_telegram_token_minimization",
  "20261127130000_telegram_link_fence",
  "20261127140000_permanent_telegram_binding",
  "20261127150000_pending_email_change",
  "20261127160000_email_change_auth_fence",
  "20261127170000_admin_session_scope",
  "20261127180000_account_deactivation_fence",
  "20261128000000_credential_login_fence",
  "20261128010000_credential_rotation_proof",
  "20261128020000_credential_lock_order",
  "20261128030000_registration_email_proof",
  "20261128040000_registration_finalize",
  "20261128050000_remove_registration_draft",
  "20261128060000_birth_date_validation",
  "20261128070000_admin_rate_limits",
  "20261128080000_telegram_bot_requests",
  "20261128090000_telegram_bot_session_fence",
  "20261128100000_telegram_registration_drafts",
  "20261128110000_telegram_registration_contact",
  "20261128120000_telegram_bot_first_registration",
  "20261128130000_telegram_registration_completion",
  "20261128140000_telegram_browser_return_proof",
  "20261128150000_telegram_registration_recovery",
  "20261128160000_registration_browser_password",
  "20261128170000_profile_locale",
  "20261128180000_registration_final_locale",
  "20261129100000_telegram_registration_login",
  "20261129200000_geography_foundation",
  "20261129220000_geonames_seed",
  "20261130100000_equipment_categories",
  "20261130110000_equipment_categories_seed",
  "20261130120000_companies_foundation",
  "20261130130000_company_registration_foundation",
  "20261130140000_registration_company_regions",
  "20261130150000_remove_profile_company_name",
  "20261130190000_driver_equipment_foundation",
  "20261130200000_driver_invitations_rates",
  "20261201110000_calendar_reservations",
  "20261201210000_profile_time_zone",
  "20261202164000_equipment_maintenance_foundation",
  "20261202182000_maintenance_rules",
  "20261203080000_company_documents",
  "20261203081500_document_cleanup",
  "20261203091000_document_expiry_reminders",
  "20261203141500_service_orders_foundation",
  "20261203173000_service_order_draft_identity",
  "20261203175000_service_order_draft_snapshot",
  "20261203192000_service_order_history",
  "20261203224500_service_order_notes",
  "20261203231000_service_order_note_lifecycle",
  "20261203235000_service_order_labels",
  "20261204064000_service_order_attachments",
  "20261204092000_service_order_archive",
  "20261204110500_service_order_duplicates",
  "20261205110000_service_order_templates",
] as const;

const columns = {
  user: [
    "id",
    "name",
    "email",
    "emailVerified",
    "image",
    "username",
    "username_changed_at",
    "telegramLinkRevision",
    "credentialRevision",
    "createdAt",
    "updatedAt",
  ],
  account: [
    "id",
    "accountId",
    "providerId",
    "userId",
    "accessToken",
    "refreshToken",
    "idToken",
    "accessTokenExpiresAt",
    "refreshTokenExpiresAt",
    "scope",
    "linkSessionId",
    "linkRevision",
    "registrationProofHash",
    "registrationBrowserHash",
    "registrationProfile",
    "rotationUserId",
    "rotationEmail",
    "rotationRevision",
    "password",
    "createdAt",
    "updatedAt",
  ],
  session: [
    "id",
    "expiresAt",
    "token",
    "createdAt",
    "updatedAt",
    "ipAddress",
    "userAgent",
    "telegramAccountId",
    "telegramBotRequestId",
    "telegramBotBrowserHash",
    "emailLoginProof",
    "emailLoginRevision",
    "adminSession",
    "userId",
  ],
  verification: [
    "id",
    "identifier",
    "value",
    "resetEmail",
    "resetRevision",
    "expiresAt",
    "createdAt",
    "updatedAt",
  ],
  rateLimit: ["id", "key", "count", "lastRequest"],
  admin_rate_limits: ["id", "key", "count", "lastRequest"],
  user_profiles: [
    "user_id",
    "first_name",
    "last_name",
    "role",
    "status",
    "birth_date",
    "telegram_phone_number",
    "locale",
    "time_zone",
    "photo_key",
    "created_at",
    "updated_at",
  ],
  pending_email_change: [
    "user_id",
    "session_id",
    "old_email",
    "new_email",
    "token_hash",
    "stage",
    "locale",
    "expires_at",
  ],
  registration_email_proofs: [
    "token_hash",
    "email",
    "browser_hash",
    "password_hash",
    "expires_at",
  ],
  telegram_bot_requests: [
    "id",
    "browser_hash",
    "deep_link_hash",
    "return_hash",
    "registration_draft_id",
    "intent",
    "locale",
    "status",
    "display_code",
    "created_at",
    "expires_at",
    "telegram_user_id",
    "first_name",
    "last_name",
    "phone_number",
    "link_user_id",
    "link_session_id",
    "link_revision",
  ],
  telegram_registration_drafts: [
    "id",
    "browser_hash",
    "telegram_user_id",
    "locale",
    "channel",
    "revision",
    "created_at",
    "expires_at",
    "phone_number",
    "first_name",
    "last_name",
    "role",
    "birth_date",
    "company_name",
    "region_ids",
    "username",
  ],
  regions: ["id", "country_code", "active", "name", "source", "source_id"],
  localities: ["id", "region_id", "active", "name", "source", "source_id"],
  equipment_categories: ["id", "name_ru", "name_en", "active"],
  companies: ["id", "owner_user_id", "name", "status"],
  company_regions: ["company_id", "region_id"],
  company_drivers: ["company_id", "driver_user_id", "joined_at", "ended_at"],
  company_equipment: [
    "id",
    "company_id",
    "category_id",
    "brand",
    "model",
    "registration_number",
    "status",
    "created_at",
    "updated_at",
  ],
  driver_invitations: [
    "id",
    "company_id",
    "token_hash",
    "created_at",
    "expires_at",
    "revoked_at",
    "accepted_at",
    "accepted_by_user_id",
  ],
  driver_category_rates: [
    "company_id",
    "driver_user_id",
    "category_id",
    "hourly_rate",
    "updated_at",
  ],
  equipment_drivers: [
    "company_id",
    "driver_user_id",
    "equipment_id",
    "assigned_at",
    "ended_at",
  ],
  equipment_occupancies: [
    "id",
    "company_id",
    "equipment_id",
    "kind",
    "start_at",
    "end_at",
    "time_zone",
    "reason",
    "created_at",
    "released_at",
    "maintenance_id",
  ],
  equipment_maintenance: [
    "id",
    "company_id",
    "equipment_id",
    "kind",
    "status",
    "revision",
    "title",
    "description",
    "actual_start_at",
    "actual_end_at",
    "time_zone",
    "cancelled_at",
    "cancellation_reason",
    "cost_rub",
    "created_at",
    "updated_at",
  ],
  equipment_maintenance_rules: [
    "id",
    "company_id",
    "equipment_id",
    "title",
    "unit",
    "interval",
    "warning",
    "due_date",
    "due_value",
    "time_zone",
    "revision",
    "cycle",
    "last_maintenance_id",
    "warned_at",
    "notified_due_at",
    "archived_at",
    "next_check_at",
    "created_at",
  ],
  company_documents: [
    "id",
    "company_id",
    "equipment_id",
    "driver_user_id",
    "maintenance_id",
    "kind",
    "title",
    "document_number",
    "issued_on",
    "expires_on",
    "time_zone",
    "storage_key",
    "content_type",
    "byte_size",
    "created_at",
    "ready_at",
    "archived_at",
    "cleanup_after",
    "cleanup_attempts",
    "cleanup_completed_at",
    "expiry_warned_at",
    "expiry_notified_at",
  ],
  service_orders: [
    "id",
    "source",
    "status",
    "author_user_id",
    "creation_request_id",
    "duplicate_source_id",
    "duplicate_source_revision",
    "template_id",
    "template_revision",
    "draft_payload",
    "company_id",
    "region_id",
    "address",
    "shared_schedule",
    "contact_name",
    "contact_phone",
    "contact_comment",
    "revision",
    "planned_total_rub",
    "submitted_at",
    "archived_at",
    "created_at",
    "updated_at",
  ],
  service_order_templates: [
    "id",
    "author_user_id",
    "source",
    "company_id",
    "name",
    "snapshot",
    "revision",
    "archived_at",
    "created_at",
    "updated_at",
  ],
  service_order_attachments: [
    "id",
    "order_id",
    "author_user_id",
    "file_name",
    "storage_key",
    "content_type",
    "byte_size",
    "created_at",
    "ready_at",
    "removed_at",
    "cleanup_after",
    "cleanup_attempts",
    "cleanup_completed_at",
  ],
  service_order_labels: ["id", "author_user_id", "name", "color", "created_at"],
  service_order_label_links: ["order_id", "label_id", "author_user_id"],
  service_order_notes: [
    "id",
    "order_id",
    "author_user_id",
    "request_id",
    "body",
    "revision",
    "created_at",
    "edited_at",
    "deleted_at",
  ],
  service_order_history: [
    "order_id",
    "revision",
    "kind",
    "actor_user_id",
    "created_at",
  ],
  service_order_lines: [
    "id",
    "order_id",
    "position",
    "category_id",
    "quantity",
    "start_at",
    "end_at",
    "time_zone",
    "unit",
    "rate_rub",
    "minimum_minutes",
    "shift_minutes",
    "trips_per_unit",
    "delivery_rub",
    "idle_hourly_rub",
    "overtime_hourly_rub",
    "planned_total_rub",
  ],
  equipment_meter_readings: [
    "id",
    "company_id",
    "equipment_id",
    "maintenance_id",
    "odometer_km",
    "engine_hours",
    "measured_at",
    "created_at",
  ],
  driver_bookings: [
    "id",
    "company_id",
    "driver_user_id",
    "start_at",
    "end_at",
    "time_zone",
    "created_at",
    "released_at",
  ],
  telegram_registration_completions: [
    "id",
    "browser_hash",
    "login_account_id",
    "created_at",
    "expires_at",
  ],
  auth_mail_rate_limits: ["key", "count", "expires_at"],
  profile_photo_cleanup: ["key", "owner_id", "available_at", "attempts"],
  profile_photo_scan: ["id", "revision", "continuation_token"],
};

const triggers = [
  [
    "account",
    "account_discard_telegram_tokens",
    "discard_telegram_oauth_tokens",
  ],
  ["account", "account_guard_telegram_binding", "guard_telegram_binding"],
  [
    "account",
    "account_guard_permanent_telegram_binding",
    "guard_permanent_telegram_binding",
  ],
  ["account", "account_fence_credential_rotation", "fence_credential_rotation"],
  [
    "account",
    "account_finalize_email_registration",
    "finalize_email_registration",
  ],
  ["session", "session_guard_telegram_login", "guard_telegram_login_session"],
  ["session", "session_guard_bot_login", "guard_telegram_bot_session"],
  ["session", "session_guard_email_login", "guard_email_login_session"],
  ["session", "session_guard_admin_scope", "guard_admin_session"],
  ["session", "session_guard_account_status", "guard_session_account_status"],
  [
    "verification",
    "verification_guard_password_reset_email",
    "guard_password_reset_email",
  ],
  [
    "user_profiles",
    "user_profiles_birth_date_guard",
    "guard_profile_birth_date",
  ],
];

const uniqueIndexes = [
  ["user", "user_email_uidx"],
  ["user", "user_username_uidx"],
  ["account", "account_providerId_accountId_uidx"],
  ["account", "account_telegram_user_uidx"],
  ["session", "session_token_uidx"],
  ["rateLimit", "rateLimit_key_uidx"],
  ["admin_rate_limits", "admin_rate_limits_key_uidx"],
  ["user_profiles", "user_profiles_photo_key_uidx"],
  ["companies", "companies_owner_user_uidx"],
  ["companies", "companies_id_owner_uidx"],
  ["service_orders", "service_orders_creation_request_uidx"],
  ["service_orders", "service_orders_id_author_uidx"],
  ["service_order_templates", "service_order_templates_pkey"],
  ["service_order_templates", "service_order_templates_scope_uidx"],
  ["service_order_attachments", "service_order_attachments_pkey"],
  ["service_order_attachments", "service_order_attachments_storage_key_uidx"],
  ["service_order_labels", "service_order_labels_pkey"],
  ["service_order_labels", "service_order_labels_id_author_uidx"],
  ["service_order_labels", "service_order_labels_author_name_uidx"],
  ["service_order_label_links", "service_order_label_links_pkey"],
  ["service_order_history", "service_order_history_pkey"],
  ["service_order_notes", "service_order_notes_pkey"],
  ["service_order_notes", "service_order_notes_request_uidx"],
  ["service_order_lines", "service_order_lines_position_uidx"],
  ["company_equipment", "company_equipment_company_id_uidx"],
  ["equipment_maintenance", "equipment_maintenance_company_resource_uidx"],
  ["equipment_occupancies", "equipment_occupancies_maintenance_uidx"],
  ["equipment_meter_readings", "equipment_meter_readings_maintenance_uidx"],
  ["company_documents", "company_documents_storage_key_uidx"],
  ["driver_invitations", "driver_invitations_token_uidx"],
  ["regions", "regions_source_uidx"],
  ["localities", "localities_source_uidx"],
  ["equipment_categories", "equipment_categories_name_ru_uidx"],
  ["equipment_categories", "equipment_categories_name_en_uidx"],
  ["pending_email_change", "pending_email_change_token_hash_uidx"],
  ["telegram_bot_requests", "telegram_bot_requests_browser_uidx"],
  ["telegram_bot_requests", "telegram_bot_requests_deep_link_uidx"],
  ["telegram_registration_drafts", "telegram_registration_drafts_browser_uidx"],
  ["telegram_registration_drafts", "telegram_registration_drafts_actor_uidx"],
];

const constraints = [
  ["account", "account_registration_proof_ephemeral"],
  ["registration_email_proofs", "registration_email_proofs_browser_check"],
  ["user_profiles", "user_profiles_locale_check"],
  ["user_profiles", "user_profiles_time_zone_check"],
  ["account", "account_rotation_proof_consumed"],
  ["account", "account_telegram_proof_consumed"],
  ["session", "session_email_login_proof_consumed"],
  ["session", "session_email_login_revision_consumed"],
  ["session", "session_telegram_account_fkey"],
  ["session", "session_telegram_bot_proof_consumed"],
  ["user_profiles", "user_profiles_birth_date_check"],
  ["user_profiles", "user_profiles_telegram_phone_check"],
  ["telegram_bot_requests", "telegram_bot_requests_hash_check"],
  ["telegram_bot_requests", "telegram_bot_requests_return_hash_check"],
  ["telegram_bot_requests", "telegram_bot_requests_intent_check"],
  ["telegram_bot_requests", "telegram_bot_requests_expiry_check"],
  ["telegram_bot_requests", "telegram_bot_requests_display_check"],
  ["telegram_bot_requests", "telegram_bot_requests_link_check"],
  ["telegram_bot_requests", "telegram_bot_requests_state_check"],
  [
    "telegram_bot_requests",
    "telegram_bot_requests_registration_recovery_check",
  ],
  [
    "telegram_registration_drafts",
    "telegram_registration_drafts_identity_check",
  ],
  ["telegram_registration_drafts", "telegram_registration_drafts_state_check"],
  [
    "telegram_registration_drafts",
    "telegram_registration_drafts_regions_check",
  ],
  ["driver_invitations", "driver_invitations_company_fkey"],
  ["driver_invitations", "driver_invitations_membership_fkey"],
  ["driver_invitations", "driver_invitations_hash_check"],
  ["driver_invitations", "driver_invitations_expiry_check"],
  ["driver_invitations", "driver_invitations_state_check"],
  ["driver_category_rates", "driver_category_rates_pkey"],
  ["driver_category_rates", "driver_category_rates_membership_fkey"],
  ["driver_category_rates", "driver_category_rates_category_fkey"],
  ["driver_category_rates", "driver_category_rates_amount_check"],
  ["company_drivers", "company_drivers_pkey"],
  ["company_drivers", "company_drivers_company_fkey"],
  ["company_drivers", "company_drivers_driver_fkey"],
  ["company_drivers", "company_drivers_dates_check"],
  ["company_equipment", "company_equipment_company_fkey"],
  ["company_equipment", "company_equipment_category_fkey"],
  ["company_equipment", "company_equipment_brand_check"],
  ["company_equipment", "company_equipment_model_check"],
  ["company_equipment", "company_equipment_number_check"],
  ["equipment_occupancies", "equipment_occupancies_equipment_fkey"],
  ["equipment_occupancies", "equipment_occupancies_interval_check"],
  ["equipment_occupancies", "equipment_occupancies_timezone_check"],
  ["equipment_occupancies", "equipment_occupancies_reason_check"],
  ["equipment_occupancies", "equipment_occupancies_release_check"],
  ["equipment_occupancies", "equipment_occupancies_maintenance_fkey"],
  ["equipment_occupancies", "equipment_occupancies_maintenance_kind_check"],
  ["equipment_maintenance", "equipment_maintenance_equipment_fkey"],
  ["equipment_maintenance", "equipment_maintenance_revision_check"],
  ["equipment_maintenance_rules", "equipment_maintenance_rules_equipment_fkey"],
  ["equipment_maintenance_rules", "equipment_maintenance_rules_last_work_fkey"],
  ["equipment_maintenance_rules", "equipment_maintenance_rules_state_check"],
  [
    "equipment_maintenance_rules",
    "equipment_maintenance_rules_threshold_check",
  ],
  ["equipment_maintenance", "equipment_maintenance_title_check"],
  ["equipment_maintenance", "equipment_maintenance_timezone_check"],
  ["equipment_maintenance", "equipment_maintenance_amount_check"],
  ["equipment_maintenance", "equipment_maintenance_actual_check"],
  ["equipment_maintenance", "equipment_maintenance_state_check"],
  ["equipment_meter_readings", "equipment_meter_readings_equipment_fkey"],
  ["equipment_meter_readings", "equipment_meter_readings_maintenance_fkey"],
  ["equipment_meter_readings", "equipment_meter_readings_values_check"],
  ["company_documents", "company_documents_equipment_fkey"],
  ["company_documents", "company_documents_membership_fkey"],
  ["company_documents", "company_documents_maintenance_fkey"],
  ["company_documents", "company_documents_subject_check"],
  ["company_documents", "company_documents_metadata_check"],
  ["company_documents", "company_documents_file_check"],
  ["company_documents", "company_documents_state_check"],
  ["company_documents", "company_documents_cleanup_check"],
  ["company_documents", "company_documents_expiry_check"],
  ["service_orders", "service_orders_author_fkey"],
  ["service_orders", "service_orders_company_owner_fkey"],
  ["service_orders", "service_orders_region_fkey"],
  ["service_orders", "service_orders_source_check"],
  ["service_orders", "service_orders_revision_check"],
  ["service_orders", "service_orders_state_check"],
  ["service_orders", "service_orders_metadata_check"],
  ["service_orders", "service_orders_amount_check"],
  ["service_orders", "service_orders_draft_payload_check"],
  ["service_orders", "service_orders_archive_check"],
  ["service_orders", "service_orders_duplicate_source_fkey"],
  ["service_orders", "service_orders_duplicate_source_check"],
  ["service_orders", "service_orders_template_fkey"],
  ["service_orders", "service_orders_template_check"],
  ["service_order_templates", "service_order_templates_author_fkey"],
  ["service_order_templates", "service_order_templates_company_fkey"],
  ["service_order_templates", "service_order_templates_source_check"],
  ["service_order_templates", "service_order_templates_name_check"],
  ["service_order_templates", "service_order_templates_revision_check"],
  ["service_order_templates", "service_order_templates_snapshot_check"],
  ["service_order_templates", "service_order_templates_archive_check"],
  ["service_order_history", "service_order_history_order_fkey"],
  ["service_order_history", "service_order_history_actor_fkey"],
  ["service_order_history", "service_order_history_kind_check"],
  ["service_order_notes", "service_order_notes_order_fkey"],
  ["service_order_notes", "service_order_notes_author_fkey"],
  ["service_order_notes", "service_order_notes_body_check"],
  ["service_order_notes", "service_order_notes_revision_check"],
  ["service_order_attachments", "service_order_attachments_order_fkey"],
  ["service_order_attachments", "service_order_attachments_file_check"],
  ["service_order_attachments", "service_order_attachments_state_check"],
  ["service_order_labels", "service_order_labels_author_fkey"],
  ["service_order_labels", "service_order_labels_name_check"],
  ["service_order_labels", "service_order_labels_color_check"],
  ["service_order_label_links", "service_order_label_links_order_fkey"],
  ["service_order_label_links", "service_order_label_links_label_fkey"],
  ["service_order_lines", "service_order_lines_order_fkey"],
  ["service_order_lines", "service_order_lines_category_fkey"],
  ["service_order_lines", "service_order_lines_quantity_check"],
  ["service_order_lines", "service_order_lines_interval_check"],
  ["service_order_lines", "service_order_lines_tariff_check"],
  ["service_order_lines", "service_order_lines_amount_check"],
  ["driver_bookings", "driver_bookings_membership_fkey"],
  ["driver_bookings", "driver_bookings_interval_check"],
  ["driver_bookings", "driver_bookings_timezone_check"],
  ["driver_bookings", "driver_bookings_release_check"],
  ["equipment_drivers", "equipment_drivers_pkey"],
  ["equipment_drivers", "equipment_drivers_membership_fkey"],
  ["equipment_drivers", "equipment_drivers_equipment_fkey"],
  ["equipment_drivers", "equipment_drivers_dates_check"],
  ["company_regions", "company_regions_pkey"],
  ["company_regions", "company_regions_company_fkey"],
  ["company_regions", "company_regions_region_fkey"],
  ["companies", "companies_owner_user_fkey"],
  ["companies", "companies_name_check"],
  ["localities", "localities_region_fkey"],
  ["equipment_categories", "equipment_categories_name_ru_check"],
  ["equipment_categories", "equipment_categories_name_en_check"],
  [
    "telegram_registration_completions",
    "telegram_registration_completions_hash_check",
  ],
  [
    "telegram_registration_completions",
    "telegram_registration_completions_expiry_check",
  ],
  [
    "telegram_registration_completions",
    "telegram_registration_completions_login_account_fkey",
  ],
  [
    "telegram_registration_drafts",
    "telegram_registration_drafts_profile_check",
  ],
];

const exclusionConstraints = [
  ["equipment_occupancies", "equipment_occupancies_no_overlap"],
  ["driver_bookings", "driver_bookings_no_overlap"],
];

// Read only metadata and migration history. Do not repair schema, invoke
// business triggers, read credentials or change the shared pool's defaults.
export async function checkAuthSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  let failed = true;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '3000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");
    const result = await client.query<{ ready: boolean }>(
      `WITH required_tables AS (
         SELECT key AS table_name, value AS fields,
                to_regclass(format('%I', key)) AS relation
         FROM jsonb_each($1::jsonb)
       )
       SELECT
         current_setting('session_replication_role') IN ('origin', 'local')
         AND NOT EXISTS (
           SELECT 1 FROM required_tables r
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.oid = r.relation AND c.relkind = 'r' AND n.nspname = 'public'
               AND has_table_privilege(c.oid, 'SELECT')
               AND has_table_privilege(c.oid, 'INSERT')
               AND has_table_privilege(c.oid, 'UPDATE')
               AND has_table_privilege(c.oid, 'DELETE')
           )
           OR EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(r.fields) AS field(name)
             WHERE NOT EXISTS (
               SELECT 1 FROM pg_attribute a
               WHERE a.attrelid = r.relation AND a.attname = field.name
                 AND a.attnum > 0 AND NOT a.attisdropped
             )
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM unnest($2::text[]) AS expected(name)
           WHERE NOT EXISTS (
             SELECT 1 FROM public._prisma_migrations m
             WHERE m.migration_name = expected.name
               AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM public._prisma_migrations
           WHERE finished_at IS NULL AND rolled_back_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($3::jsonb) AS expected(item)
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_trigger t
             JOIN pg_proc f ON f.oid = t.tgfoid
             JOIN pg_namespace n ON n.oid = f.pronamespace
             WHERE t.tgrelid = to_regclass(format('%I', expected.item->>0))
               AND t.tgname = expected.item->>1
               AND f.proname = expected.item->>2 AND n.nspname = 'public'
               AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($4::jsonb) AS expected(item)
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
             WHERE i.indrelid = to_regclass(format('%I', expected.item->>0))
               AND c.relname = expected.item->>1
               AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($5::jsonb) AS expected(item)
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_constraint c
             WHERE c.conrelid = to_regclass(format('%I', expected.item->>0))
               AND c.conname = expected.item->>1 AND c.convalidated
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($6::jsonb) AS expected(item)
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_constraint c
             JOIN pg_index i ON i.indexrelid = c.conindid
             WHERE c.conrelid = to_regclass(format('%I', expected.item->>0))
               AND c.conname = expected.item->>1 AND c.contype = 'x'
               AND c.convalidated AND i.indisexclusion
               AND i.indisvalid AND i.indisready AND i.indislive
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_attribute a
           WHERE a.attrelid = 'public.user_profiles'::regclass
             AND a.attname = 'company_name' AND a.attnum > 0 AND NOT a.attisdropped
         )
         AND to_regprocedure('public.consume_registration_email_proof(text,text,text)') IS NOT NULL
         AND to_regprocedure('public.lock_active_company_regions(uuid[])') IS NOT NULL
         AND to_regprocedure('public.create_registration_company(text,text,uuid[])') IS NOT NULL
         AS ready`,
      [
        JSON.stringify(columns),
        authMigrations,
        JSON.stringify(triggers),
        JSON.stringify(uniqueIndexes),
        JSON.stringify(constraints),
        JSON.stringify(exclusionConstraints),
      ],
    );
    if (result.rows[0]?.ready !== true)
      throw new Error("Auth database schema is not ready");
    await client.query("COMMIT");
    failed = false;
  } finally {
    // Destroy the connection on any failure, including a failed transaction.
    client.release(failed);
  }
}
