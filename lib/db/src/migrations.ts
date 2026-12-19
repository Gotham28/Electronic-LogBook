import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

interface MigrationConnection {
  query(sql: string, values?: any[]): Promise<{ rows: any[] }>;
}

// The caller supplies one dedicated connection. Never use a pool-level query for transactions.
export async function applyMigrations(connection: MigrationConnection, adoptExisting = false) {
  const directory = fileURLToPath(new URL("../migrations/", import.meta.url));
  const files = ["0001_baseline.sql", "0002_departments_assignments.sql", "0003_subscriptions_payments.sql", "0004_mirror_test_department.sql", "0005_case_log_category.sql", "0006_department_config_nullable_and_features.sql", "0007_conferences.sql", "0008_leave_allowance_restructure.sql", "0009_review_status.sql", "0010_quarterly_appraisal_scores.sql", "0011_procedure_experience_all_departments.sql", "0012_awards.sql", "0013_conferences_extension.sql", "0014_academic_extensions.sql", "0015_remove_academic_impression.sql", "0016_procedure_diagnosis_sex.sql", "0017_academic_faculty_grade.sql", "0018_catalog_parent_value.sql", "0019_clinical_work_logs.sql", "0020_department_posting_schedule.sql", "0021_radiology_clinical_work_fields.sql", "0022_maintenance_announcements.sql", "0023_student_admin_provisioned.sql", "0024_student_registration_number_nullable.sql", "0025_profile_name_changes.sql"];
  files.push("0026_department_logbook_sections.sql");
  files.push("0027_procedure_log_fields.sql");
  files.push("0028_surgery_dynamic_procedure_fields.sql");
  files.push("0029_certificate_files.sql");
  files.push("0030_colleges.sql");
  files.push("0031_support_tickets.sql");
  files.push("0032_assistant_usage_events.sql");
  files.push("0033_assistant_department_weekly_digests.sql");
  files.push("0034_department_label_overrides.sql");
  files.push("0035_department_behaviour_settings.sql");
  files.push("0036_case_log_custom_fields.sql");
  files.push("0037_psychiatry_workspace.sql");
  files.push("0038_posting_attachments.sql");
  files.push("0039_enable_microbiology_posting_attachments.sql");
  files.push("0040_completion_review_policies.sql");
  files.push("0041_appraisals_unique_student_quarter_year.sql");
  files.push("0043_psychiatry_signoff_workflow.sql");
  files.push("0044_annual_subscription_plan.sql");
  files.push("0045_multi_year_renewal.sql");
  files.push("0046_case_and_conference_photo_uploads.sql");
  files.push("0047_rename_kannur_college.sql");
  files.push("0048_kannur_ent_setup.sql");
  files.push("0049_psychiatry_co_presenters.sql");
  files.push("0050_monthly_assessments.sql");
  files.push("0051_forensic_department_updates.sql");
  files.push("0052_extended_student_profile.sql");
  files.push("0053_pgmer_attendance_and_extensions.sql");
  files.push("0054_extended_logbook_fields.sql");
  files.push("0055_competency_assessments.sql");
  files.push("0056_dean_role_and_signoff.sql");
  files.push("0057_rotation_procedure_targets.sql");
  files.push("0058_log_client_request_ids.sql");
  files.push("0059_push_subscriptions.sql");
  files.push("0060_psychiatry_review_rating.sql");
  files.push("0061_case_logs_review_rating.sql");
  files.push("0062_year_based_subscription_prices.sql");
  files.push("0063_training_registers.sql");
  files.push("0064_support_ticket_phone.sql");
  files.push("0065_training_portfolio_attachments.sql");
  await connection.query("BEGIN");
  try {
    await connection.query("SELECT pg_advisory_xact_lock(hashtext('elogbook-schema-migrations'))");
    await connection.query("CREATE TABLE IF NOT EXISTS elogbook_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const name of files) {
      const sql = await readFile(resolve(directory, name), "utf8");
      const checksum = createHash("sha256").update(sql.replaceAll("\r\n", "\n")).digest("hex");
      const { rows: applied } = await connection.query("SELECT checksum FROM elogbook_migrations WHERE name = $1", [name]);
      if (applied.length) {
        // 21977db changed 0039 after installations had recorded its original SQL.
        // Both versions have the same effect for a database where the original succeeded.
        // Accept only this exact historical/current pair and retain the original ledger row.
        const knownHistoricalMicrobiologyMigration =
          name === "0039_enable_microbiology_posting_attachments.sql" &&
          checksum === "ca88488f40723b861b50600e90bf7703e42a918d611ffa30c62b578e83ff43ae" &&
          applied[0].checksum === "0bcfd0944d8730d5c2f1e7ad8fcecae0c469273e50ca4ca865a115aa6acd9153";
        if (applied[0].checksum !== checksum && !knownHistoricalMicrobiologyMigration) {
          throw new Error("Applied migration checksum differs: " + name);
        }
        continue;
      }
      const { rows: existing } = await connection.query("SELECT to_regclass('public.users') AS users");
      if (name === files[0] && existing[0].users) {
        if (!adoptExisting) throw new Error("Legacy schema found. Back up and inspect it, then rerun with --adopt-existing.");
        // Adoption is explicit. The upgrade fails and rolls back on an incompatible schema.
      } else {
        await connection.query(sql);
      }
      await connection.query("INSERT INTO elogbook_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
    }
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  }
}
