
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations } from "../../../lib/db/src/migrations.js";
import { migrationConnection } from "./database.js";

const baseline = () => readFile(new URL("../../../lib/db/migrations/0001_baseline.sql", import.meta.url), "utf8");

test("0045 backfills the historical paid term and keeps refunded and unpaid users without expiry", async () => {
  const database = new PGlite();
  const migration = "0045_multi_year_renewal.sql";
  const migrationSql = await readFile(new URL(`../../../lib/db/migrations/${migration}`, import.meta.url), "utf8");
  const connection = migrationConnection(database);
  try {
    await applyMigrations({ query: async (statement, values) => {
      if (statement === migrationSql || statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration) {
        return { rows: [] };
      }
      return connection.query(statement, values);
    } });
    await database.exec(`
      INSERT INTO users (full_name, email, role) VALUES
        ('Paid fixture', 'paid0045@example.test', 'admin'),
        ('Refunded fixture', 'refunded0045@example.test', 'admin'),
        ('Unpaid fixture', 'unpaid0045@example.test', 'admin');
      INSERT INTO subscription_plans (code, name, amount_paise, duration_months, active)
      VALUES ('historical-0045', 'Historical plan', 140000, 36, false);
      INSERT INTO payments (user_id, plan_id, razorpay_order_id, amount_paise, currency, status, updated_at)
      SELECT u.id, p.id, 'order-' || split_part(u.email, '@', 1), 140000, 'INR',
        CASE WHEN u.email LIKE 'paid0045%' THEN 'paid' ELSE 'refunded' END, TIMESTAMP '2020-02-29 10:00:00'
      FROM users u CROSS JOIN subscription_plans p
      WHERE p.code = 'historical-0045' AND u.email IN ('paid0045@example.test', 'refunded0045@example.test');
    `);
    await applyMigrations(connection);
    const rows = await database.query(`SELECT u.email,
      to_char(u.access_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS expiry,
      to_char(p.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS paid_at,
      p.period_start = p.paid_at AS starts_at_capture,
      p.period_end = u.access_expires_at AS ends_at_expiry
      FROM users u LEFT JOIN payments p ON p.user_id = u.id WHERE u.email LIKE '%0045@example.test' ORDER BY u.email`);
    assert.deepEqual(rows.rows, [
      { email: "paid0045@example.test", expiry: "2023-02-28 10:00", paid_at: "2020-02-29 10:00", starts_at_capture: true, ends_at_expiry: true },
      { email: "refunded0045@example.test", expiry: null, paid_at: null, starts_at_capture: null, ends_at_expiry: null },
      { email: "unpaid0045@example.test", expiry: null, paid_at: null, starts_at_capture: null, ends_at_expiry: null },
    ]);
  } finally {
    await database.close();
  }
});

test("0062 repairs pre-existing term rows and deactivates earlier plans", async () => {
  const database = new PGlite();
  const migration = "0062_year_based_subscription_prices.sql";
  const migrationSql = await readFile(new URL(`../../../lib/db/migrations/${migration}`, import.meta.url), "utf8");
  const connection = migrationConnection(database);
  try {
    await applyMigrations({ query: async (statement, values) => {
      if (statement === migrationSql || statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration) return { rows: [] };
      return connection.query(statement, values);
    } });
    await database.exec(`INSERT INTO subscription_plans (department_id, code, name, amount_paise, currency, duration_months, active)
      VALUES (NULL, 'pg-term-1y', 'Wrong one', 1, 'USD', 1, false),
        (NULL, 'pg-term-2y', 'Wrong two', 2, 'USD', 2, false),
        (NULL, 'pg-term-3y', 'Wrong three', 3, 'USD', 3, false);`);
    await applyMigrations(connection);
    const plans = await database.query<any>("SELECT code, department_id, name, amount_paise, currency, duration_months, active FROM subscription_plans WHERE code LIKE 'pg-term-%' ORDER BY code");
    assert.deepEqual(plans.rows, [
      { code: "pg-term-1y", department_id: null, name: "Postgraduate 1-Year Subscription", amount_paise: 99900, currency: "INR", duration_months: 12, active: true },
      { code: "pg-term-2y", department_id: null, name: "Postgraduate 2-Year Subscription", amount_paise: 159800, currency: "INR", duration_months: 24, active: true },
      { code: "pg-term-3y", department_id: null, name: "Postgraduate 3-Year Subscription", amount_paise: 179700, currency: "INR", duration_months: 36, active: true },
    ]);
    assert.deepEqual((await database.query<any>("SELECT code, active FROM subscription_plans WHERE code IN ('pg-1yr', 'pg-3yr') ORDER BY code")).rows,
      [{ code: "pg-1yr", active: false }, { code: "pg-3yr", active: false }]);
  } finally { await database.close(); }
});

test("fresh installation and rerunning migrations are safe and checksum-tracked", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    await applyMigrations(migrationConnection(database));
    assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 64);
    assert.equal((await database.query("SELECT to_regclass('push_subscriptions') AS table_name")).rows[0].table_name, "push_subscriptions");
    const pushEndpointIndex = await database.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'push_subscriptions' AND indexname = 'push_subscriptions_endpoint_uidx'",
    );
    assert.match(pushEndpointIndex.rows[0].indexdef, /^CREATE UNIQUE INDEX .*\(endpoint\)$/);
    const pushUserForeignKey = await database.query<{ definition: string }>(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'push_subscriptions'::regclass AND contype = 'f'",
    );
    assert.deepEqual(pushUserForeignKey.rows.map(({ definition }) => definition), ["FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"]);
    assert.equal((await database.query("SELECT to_regclass('posting_attachments') AS table_name")).rows[0].table_name, "posting_attachments");
    assert.equal((await database.query("SELECT to_regclass('posting_attachment_cleanup') AS table_name")).rows[0].table_name, "posting_attachment_cleanup");
    assert.equal((await database.query("SELECT to_regclass('assistant_department_weekly_digests') AS table_name")).rows[0].table_name, "assistant_department_weekly_digests");
    const assistantUsageColumns = await database.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_usage_events' ORDER BY ordinal_position",
    );
    assert.deepEqual(assistantUsageColumns.rows.map(({ column_name }) => column_name), [
      "id", "user_id", "role", "department_id", "feature", "event_type", "http_status", "token_count", "created_at",
    ]);
    assert.equal((await database.query("SELECT to_regclass('support_tickets') AS table_name")).rows[0].table_name, "support_tickets");
    assert.equal((await database.query<any>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'procedure_types' AND column_name = 'required_log_fields'")).rows[0].is_nullable, "NO");
    assert.equal((await database.query<any>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'procedure_logs' AND column_name = 'setting'")).rows[0].is_nullable, "YES");
    assert.equal((await database.query<any>("SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'department_configs' AND column_name = 'procedure_log_fields'")).rows[0].is_nullable, "YES");
    assert.equal((await database.query<any>("SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'procedure_logs' AND column_name = 'custom_fields'")).rows[0].is_nullable, "NO");
    assert.equal((await database.query<any>("SELECT data_type FROM information_schema.columns WHERE table_name = 'procedure_logs' AND column_name = 'custom_fields'")).rows[0].data_type, "jsonb");
    assert.equal((await database.query("SELECT to_regclass('department_logbook_sections') AS table_name")).rows[0].table_name, "department_logbook_sections");
    assert.equal((await database.query("SELECT to_regclass('maintenance_announcements') AS table_name")).rows[0].table_name, "maintenance_announcements");
    assert.equal((await database.query("SELECT * FROM departments")).rows.length, 0);
    assert.equal((await database.query<any>("SELECT name, code FROM colleges")).rows[0].name, "Government Medical College Kannur");
    assert.equal((await database.query<any>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'departments' AND column_name = 'college_id'")).rows[0].is_nullable, "NO");
    assert.equal((await database.query("SELECT * FROM assignment_recipients")).rows.length, 0);
    assert.equal((await database.query<any>("SELECT column_default, is_nullable FROM information_schema.columns WHERE table_name = 'students' AND column_name = 'admin_provisioned'")).rows[0].column_default, "false");
    assert.equal((await database.query<any>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'students' AND column_name = 'admin_provisioned'")).rows[0].is_nullable, "NO");
    assert.equal((await database.query<any>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'students' AND column_name = 'registration_number'")).rows[0].is_nullable, "YES");
    assert.equal((await database.query<any>("SELECT to_regclass('department_name_change_notifications') AS table_name")).rows[0].table_name, "department_name_change_notifications");
    assert.equal((await database.query<any>("SELECT to_regclass('name_change_email_outbox') AS table_name")).rows[0].table_name, "name_change_email_outbox");
    assert.equal((await database.query<any>("SELECT count(*) AS count FROM pg_indexes WHERE indexname = 'audit_profile_name_history_idx'")).rows[0].count, 1);
    assert.equal((await database.query<any>("SELECT count(*) AS count FROM pg_indexes WHERE indexname = 'appraisals_student_quarter_year_unique'")).rows[0].count, 1);
    const activePlans = await database.query<any>(
      "SELECT code, department_id, amount_paise, currency, duration_months, active FROM subscription_plans WHERE active = true",
    );
    assert.deepEqual(activePlans.rows.sort((a: any, b: any) => a.code.localeCompare(b.code)), [
      { code: "pg-term-1y", department_id: null, amount_paise: 99900, currency: "INR", duration_months: 12, active: true },
      { code: "pg-term-2y", department_id: null, amount_paise: 159800, currency: "INR", duration_months: 24, active: true },
      { code: "pg-term-3y", department_id: null, amount_paise: 179700, currency: "INR", duration_months: 36, active: true },
    ]);
    const oldPlans = await database.query<any>("SELECT code, active FROM subscription_plans WHERE code IN ('pg-1yr', 'pg-3yr') ORDER BY code");
    assert.deepEqual(oldPlans.rows, [{ code: "pg-1yr", active: false }, { code: "pg-3yr", active: false }]);
    await database.query("UPDATE elogbook_migrations SET checksum = 'tampered' WHERE name = '0002_departments_assignments.sql'");
    await assert.rejects(applyMigrations(migrationConnection(database)), /checksum differs/);
  } finally { await database.close(); }
});

async function setupPre0047Database() {
  const migration47 = "0047_rename_kannur_college.sql";
  const migration48 = "0048_kannur_ent_setup.sql";
  const migrationSql = await readFile(
    new URL(`../../../lib/db/migrations/${migration47}`, import.meta.url),
    "utf8",
  );
  const migration48Sql = await readFile(
    new URL(`../../../lib/db/migrations/${migration48}`, import.meta.url),
    "utf8",
  );
  const expectedChecksum = createHash("sha256").update(migrationSql.replaceAll("\r\n", "\n")).digest("hex");
  const database = new PGlite();
  const connection = migrationConnection(database);
  try {
    await applyMigrations({
      query: async (statement, values) => {
        if (
          statement === migrationSql ||
          statement === migration48Sql ||
          (statement.startsWith("INSERT INTO elogbook_migrations") && (values?.[0] === migration47 || values?.[0] === migration48))
        ) {
          return { rows: [] };
        }
        return connection.query(statement, values);
      },
    });
    return { database, connection, migration47, expectedChecksum };
  } catch (error) {
    await database.close();
    throw error;
  }
}

test("0047 upgrades the target college display name while leaving other colleges, flags, and links intact", async () => {
  const { database, connection, migration47, expectedChecksum } = await setupPre0047Database();
  try {
    const beforeTarget = await database.query<{
      id: number;
      name: string;
      code: string;
      accepting_registrations: boolean;
    }>("SELECT id, name, code, accepting_registrations FROM colleges WHERE code = 'kannur-medical-college'");
    assert.equal(beforeTarget.rows.length, 1);
    const targetBefore = beforeTarget.rows[0];
    assert.equal(targetBefore.name, "Kannur Medical College");
    assert.equal(targetBefore.accepting_registrations, true);
    assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 62);

    const deptBefore = (await database.query<{ id: number; college_id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Pediatrics', 'PED-0047', $1) RETURNING id, college_id",
      [targetBefore.id],
    )).rows[0];

    const otherBefore = (await database.query<{
      id: number;
      name: string;
      code: string;
      accepting_registrations: boolean;
    }>(
      "INSERT INTO colleges (name, code, accepting_registrations) VALUES ('Kannur Medical College', 'other-college', false) RETURNING id, name, code, accepting_registrations",
    )).rows[0];

    await applyMigrations(connection);
    await applyMigrations(connection);

    const afterTarget = await database.query<{
      id: number;
      name: string;
      code: string;
      accepting_registrations: boolean;
    }>("SELECT id, name, code, accepting_registrations FROM colleges WHERE code = 'kannur-medical-college'");
    assert.deepEqual(afterTarget.rows, [{
      id: targetBefore.id,
      name: "Government Medical College Kannur",
      code: targetBefore.code,
      accepting_registrations: targetBefore.accepting_registrations,
    }]);

    const afterDept = await database.query<{ id: number; college_id: number }>(
      "SELECT id, college_id FROM departments WHERE id = $1",
      [deptBefore.id],
    );
    assert.deepEqual(afterDept.rows, [deptBefore]);

    const afterOther = await database.query<{
      id: number;
      name: string;
      code: string;
      accepting_registrations: boolean;
    }>("SELECT id, name, code, accepting_registrations FROM colleges WHERE code = 'other-college'");
    assert.deepEqual(afterOther.rows, [otherBefore]);

    const ledgerRows = await database.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM elogbook_migrations WHERE name = $1",
      [migration47],
    );
    assert.deepEqual(ledgerRows.rows, [{ name: migration47, checksum: expectedChecksum }]);
    assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 64);
  } finally {
    await database.close();
  }
});

test("0047 is a no-op when the target college is already renamed, custom-named, or missing", async () => {
  const cases = [
    {
      label: "already-renamed target",
      setupSql: "UPDATE colleges SET name = 'Government Medical College Kannur' WHERE code = 'kannur-medical-college'",
    },
    {
      label: "custom-named target",
      setupSql: "UPDATE colleges SET name = 'Custom Kannur College Name' WHERE code = 'kannur-medical-college'",
    },
    {
      label: "missing target",
      setupSql: "DELETE FROM colleges WHERE code = 'kannur-medical-college'",
    },
  ];

  for (const testCase of cases) {
    const { database, connection, migration47, expectedChecksum } = await setupPre0047Database();
    try {
      await database.exec(testCase.setupSql);
      const before = await database.query<{ id: number; name: string; code: string; accepting_registrations: boolean }>(
        "SELECT id, name, code, accepting_registrations FROM colleges ORDER BY id",
      );

      await applyMigrations(connection);
      await applyMigrations(connection);

      const after = await database.query<{ id: number; name: string; code: string; accepting_registrations: boolean }>(
        "SELECT id, name, code, accepting_registrations FROM colleges ORDER BY id",
      );
      assert.deepEqual(after.rows, before.rows, testCase.label);

      const ledgerRows = await database.query<{ name: string; checksum: string }>(
        "SELECT name, checksum FROM elogbook_migrations WHERE name = $1",
        [migration47],
      );
      assert.deepEqual(ledgerRows.rows, [{ name: migration47, checksum: expectedChecksum }], testCase.label);
      assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 64, testCase.label);
    } finally {
      await database.close();
    }
  }
});

test("legacy migration preserves users, requirements and logs and backfills catalog from actual records", async () => {
  const database = new PGlite();
  try {
    await database.exec(await baseline());
    await database.exec(`
      INSERT INTO departments (name, code) VALUES ('Legacy department', 'LEGACY');
      INSERT INTO users (full_name, email, role, status, department_id) VALUES
        ('Legacy HOD', 'HOD@Example.Test', 'hod', 'approved', 1),
        ('Legacy faculty', 'faculty@example.test', 'professor', 'approved', 1),
        ('Legacy student', 'student@example.test', 'student', 'approved', 1);
      INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty)
        VALUES (3, '2025', 'LEGACY-REG', '2025-01-01', 'LEGACY-UNIV', 'Legacy department');
      INSERT INTO department_configs (department_id, required_cases, required_procedures, required_academic) VALUES (1, 99, 87, 31);
      INSERT INTO postings (student_id, ward, start_date, end_date, supervisor_id) VALUES (1, 'Existing unit', '2025-01-01', '2025-01-03', 2);
      INSERT INTO academic_logs (student_id, activity_type, topic, date, supervisor_id) VALUES (1, 'Existing activity', 'Preserved topic', '2025-01-01', 2);
      INSERT INTO procedure_logs (student_id, procedure_group, procedure_name, date, patient_uhid, patient_age, competency_level, supervisor_id)
        VALUES (1, 'Existing group', 'Existing procedure', '2025-01-01', 'SYNTHETIC', 'Adult', 'observed', 2);
      INSERT INTO research (student_id, thesis_title, protocol_status) VALUES (1, 'Preserved thesis', 'approved');
    `);
    await assert.rejects(applyMigrations(migrationConnection(database)), /adopt-existing/);
    await applyMigrations(migrationConnection(database), true);
    assert.equal((await database.query("SELECT * FROM users")).rows.length, 3);
    assert.equal((await database.query<any>("SELECT * FROM users WHERE id=1")).rows[0].email, "hod@example.test");
    const mappedDepartment = (await database.query<any>("SELECT departments.id, colleges.code FROM departments JOIN colleges ON colleges.id = departments.college_id")).rows[0];
    assert.equal(mappedDepartment.id, 1);
    assert.equal(mappedDepartment.code, "kannur-medical-college");
    assert.equal((await database.query<any>("SELECT admin_provisioned FROM students WHERE user_id=3")).rows[0].admin_provisioned, false);
    assert.equal((await database.query<any>("SELECT status FROM users WHERE id=3")).rows[0].status, "approved");
    assert.equal((await database.query<any>("SELECT * FROM department_configs")).rows[0].required_cases, 99);
    // 0008_leave_allowance_restructure.sql drops program_duration_months.
    assert.ok(!("program_duration_months" in (await database.query<any>("SELECT * FROM department_configs")).rows[0]));
    assert.equal((await database.query<any>("SELECT * FROM academic_logs")).rows[0].topic, "Preserved topic");
    assert.equal((await database.query<any>("SELECT * FROM research")).rows[0].protocol_status, "approved");
    // 0002 backfills the posting and academic activity from the legacy records; 0011 then adds
    // the four default competency levels to every real department.
    const catalog = (await database.query<any>("SELECT kind FROM department_catalog")).rows;
    assert.equal(catalog.filter((row) => row.kind !== "competency_level").length, 2);
    assert.equal(catalog.filter((row) => row.kind === "competency_level").length, 4);
    assert.equal((await database.query<any>("SELECT * FROM procedure_types")).rows[0].name, "Existing procedure");
    await applyMigrations(migrationConnection(database), true);
    assert.equal((await database.query("SELECT * FROM procedure_types")).rows.length, 1);
  } finally { await database.close(); }
});

test("ambiguous legacy memberships and duplicate HODs abort the entire migration without deleting records", async () => {
  const database = new PGlite();
  try {
    await database.exec(await baseline());
    await database.exec("INSERT INTO users (full_name, email, role) VALUES ('Unassigned', 'unassigned@example.test', 'student')");
    await assert.rejects(applyMigrations(migrationConnection(database), true), /Assign every/);
    assert.equal((await database.query("SELECT * FROM users")).rows.length, 1);
    assert.equal((await database.query<any>("SELECT to_regclass('assignment_types') AS table_name")).rows[0].table_name, null);
    assert.equal((await database.query<any>("SELECT to_regclass('elogbook_migrations') AS table_name")).rows[0].table_name, null);
    await database.exec(`
      INSERT INTO departments (name, code) VALUES ('Mapped department', 'MAPPED');
      UPDATE users SET department_id = 1;
      INSERT INTO users (full_name, email, role, status, department_id) VALUES
        ('HOD one', 'one@example.test', 'hod', 'approved', 1), ('HOD two', 'two@example.test', 'hod', 'approved', 1);
    `);
    await assert.rejects(applyMigrations(migrationConnection(database), true), /multiple approved HODs/);
    assert.equal((await database.query("SELECT * FROM users")).rows.length, 3);
  } finally { await database.close(); }
});

test("migration 0041 enforces unique (student_id, quarter, year) on appraisals with SQLSTATE 23505", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    const { rows: [indexRow] } = await database.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM pg_indexes WHERE indexname = 'appraisals_student_quarter_year_unique'",
    );
    assert.equal(indexRow.count, 1);

    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Test Dept', 'TEST-0040', $1) RETURNING id",
      [college.id],
    );
    const { rows: [prof] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test Prof', 'prof0040@example.test', 'professor', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [studentUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test Student', 'student0040@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2026', 'REG-0040', '2026-01-01', 'KUHS-0040', 'Test Dept') RETURNING id",
      [studentUser.id],
    );

    await database.query(
      "INSERT INTO appraisals (student_id, evaluator_id, quarter, year) VALUES ($1, $2, 1, 2026)",
      [student.id, prof.id],
    );
    await assert.rejects(
      database.query(
        "INSERT INTO appraisals (student_id, evaluator_id, quarter, year) VALUES ($1, $2, 1, 2026)",
        [student.id, prof.id],
      ),
      (error: any) => error?.code === "23505",
    );
  } finally {
    await database.close();
  }
});

test("historical 0039 checksum allows pending 0040 without rewriting history and rejects unknown checksums", async () => {
  const database = new PGlite();
  const connection = migrationConnection(database);
  const migration39 = "0039_enable_microbiology_posting_attachments.sql";
  const migration40 = "0040_completion_review_policies.sql";
  const completionSql = await readFile(new URL("../../../lib/db/migrations/0040_completion_review_policies.sql", import.meta.url), "utf8");
  const originalChecksum = "0bcfd0944d8730d5c2f1e7ad8fcecae0c469273e50ca4ca865a115aa6acd9153";
  try {
    // Build the pre-0040 fixture without changing the migration files on disk.
    await applyMigrations({query: async (statement, values) => {
      if (statement === completionSql || statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration40) return { rows: [] };
      return connection.query(statement, values);
    }});
    await database.query("UPDATE elogbook_migrations SET checksum = $1 WHERE name = $2", [originalChecksum, migration39]);
    assert.equal((await database.query<{name:string|null}>("SELECT to_regclass('completion_policy_versions') AS name")).rows[0].name, null);
    const before = (await database.query("SELECT * FROM elogbook_migrations WHERE name = $1", [migration39])).rows[0];
    await applyMigrations(connection);
    await applyMigrations(connection);
    assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 64);
    assert.equal((await database.query<{name:string}>("SELECT to_regclass('completion_policy_versions') AS name")).rows[0].name, "completion_policy_versions");
    assert.deepEqual((await database.query("SELECT * FROM elogbook_migrations WHERE name = $1", [migration39])).rows[0], before);
    await database.query("UPDATE elogbook_migrations SET checksum = 'unknown' WHERE name = $1", [migration39]);
    await assert.rejects(applyMigrations(connection), /checksum differs: 0039/);
    await database.query("UPDATE elogbook_migrations SET checksum = $1 WHERE name = $2", [originalChecksum, migration39]);
    await database.query("UPDATE elogbook_migrations SET checksum = $1 WHERE name = '0038_posting_attachments.sql'", [originalChecksum]);
    await assert.rejects(applyMigrations(connection), /checksum differs: 0038/);
  } finally { await database.close(); }
});

test("migration 0043 creates psychiatry_unit_chiefs PK (SQLSTATE 23505 on duplicate) and nullable psychiatry_entries columns", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    assert.equal(
      (await database.query<{ table_name: string | null }>("SELECT to_regclass('psychiatry_unit_chiefs') AS table_name")).rows[0].table_name,
      "psychiatry_unit_chiefs",
    );

    const newColumns = await database.query<{ column_name: string; is_nullable: string }>(
      "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'psychiatry_entries' AND column_name IN ('consultant_id', 'previous_verified_by', 'previous_verified_at') ORDER BY column_name",
    );
    assert.deepEqual(newColumns.rows, [
      { column_name: "consultant_id", is_nullable: "YES" },
      { column_name: "previous_verified_at", is_nullable: "YES" },
      { column_name: "previous_verified_by", is_nullable: "YES" },
    ]);

    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Psychiatry Test', 'TEST-0043', $1) RETURNING id",
      [college.id],
    );
    const { rows: [hod] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test HOD', 'hod0043@example.test', 'hod', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [prof1] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test Prof 1', 'prof1-0043@example.test', 'professor', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [prof2] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test Prof 2', 'prof2-0043@example.test', 'professor', 'approved', $1) RETURNING id",
      [dept.id],
    );

    await database.query(
      "INSERT INTO psychiatry_unit_chiefs (department_id, unit, user_id, updated_by) VALUES ($1, 'Unit 1', $2, $3)",
      [dept.id, prof1.id, hod.id],
    );
    await assert.rejects(
      database.query(
        "INSERT INTO psychiatry_unit_chiefs (department_id, unit, user_id, updated_by) VALUES ($1, 'Unit 1', $2, $3)",
        [dept.id, prof2.id, hod.id],
      ),
      (error: any) => error?.code === "23505",
    );
  } finally {
    await database.close();
  }
});

test("migration 0044 repairs and activates pre-existing pg-1yr rows and deactivates pg-3yr", async () => {
  const migration44 = "0044_annual_subscription_plan.sql";
  const migration62 = "0062_year_based_subscription_prices.sql";
  const annualPlanSql = await readFile(
    new URL("../../../lib/db/migrations/0044_annual_subscription_plan.sql", import.meta.url),
    "utf8",
  );
  const termPlanSql = await readFile(
    new URL("../../../lib/db/migrations/0062_year_based_subscription_prices.sql", import.meta.url),
    "utf8",
  );
  const cases = [
    {
      name: "inactive pg-1yr with otherwise valid values",
      attachToDepartment: false,
      planName: "Postgraduate Annual Subscription",
      amountPaise: 50000,
      currency: "INR",
      durationMonths: 12,
      active: false,
    },
    {
      name: "active pg-1yr with wrong values",
      attachToDepartment: false,
      planName: "Old name",
      amountPaise: 99900,
      currency: "USD",
      durationMonths: 36,
      active: true,
    },
    {
      name: "inactive department-scoped pg-1yr with wrong values",
      attachToDepartment: true,
      planName: "Old department plan",
      amountPaise: 75000,
      currency: "USD",
      durationMonths: 24,
      active: false,
    },
  ];

  for (const testCase of cases) {
    const database = new PGlite();
    const connection = migrationConnection(database);
    try {
      await applyMigrations({
        query: async (statement, values) => {
          if (
            statement === annualPlanSql ||
            statement === termPlanSql ||
            (statement.startsWith("INSERT INTO elogbook_migrations") && [migration44, migration62].includes(values?.[0] as string))
          ) {
            return { rows: [] };
          }
          return connection.query(statement, values);
        },
      });

      let departmentId: number | null = null;
      if (testCase.attachToDepartment) {
        const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
        const { rows: [dept] } = await database.query<{ id: number }>(
          "INSERT INTO departments (name, code, college_id) VALUES ('Plan Test Dept', 'TEST-0044', $1) RETURNING id",
          [college.id],
        );
        departmentId = dept.id;
      }

      await database.query(
        `INSERT INTO subscription_plans (department_id, code, name, amount_paise, currency, duration_months, active)
         VALUES ($1, 'pg-1yr', $2, $3, $4, $5, $6)`,
        [departmentId, testCase.planName, testCase.amountPaise, testCase.currency, testCase.durationMonths, testCase.active],
      );

      const seededOldPlan = await database.query<{ code: string; active: boolean }>(
        "SELECT code, active FROM subscription_plans WHERE code = 'pg-3yr'",
      );
      assert.equal(seededOldPlan.rows.length, 1, testCase.name);
      assert.equal(seededOldPlan.rows[0].active, true, testCase.name);

      await applyMigrations({
        query: async (statement, values) => {
          if (
            statement === termPlanSql ||
            (statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration62)
          ) {
            return { rows: [] };
          }
          return connection.query(statement, values);
        },
      });

      assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 63, testCase.name);

      const activePlans = await database.query<{
        code: string;
        department_id: number | null;
        amount_paise: number;
        currency: string;
        duration_months: number;
        name: string;
        active: boolean;
      }>(
        "SELECT code, department_id, amount_paise, currency, duration_months, name, active FROM subscription_plans WHERE active = true",
      );
      assert.equal(activePlans.rows.length, 1, testCase.name);
      assert.equal(activePlans.rows[0].code, "pg-1yr", testCase.name);
      assert.equal(activePlans.rows[0].department_id, null, testCase.name);
      assert.equal(activePlans.rows[0].amount_paise, 50000, testCase.name);
      assert.equal(activePlans.rows[0].currency, "INR", testCase.name);
      assert.equal(activePlans.rows[0].duration_months, 12, testCase.name);
      assert.equal(activePlans.rows[0].name, "Postgraduate Annual Subscription", testCase.name);
      assert.equal(activePlans.rows[0].active, true, testCase.name);

      const oldPlanAfter = await database.query<{ code: string; active: boolean }>(
        "SELECT code, active FROM subscription_plans WHERE code = 'pg-3yr'",
      );
      assert.equal(oldPlanAfter.rows.length, 1, testCase.name);
      assert.equal(oldPlanAfter.rows[0].active, false, testCase.name);
    } finally {
      await database.close();
    }
  }
});

test("0049 adds an attendee/co_presenter role to psychiatry_attendees", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));

    const roleColumn = await database.query<{ is_nullable: string; column_default: string | null }>(
      "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'psychiatry_attendees' AND column_name = 'role'",
    );
    assert.equal(roleColumn.rows.length, 1);
    assert.equal(roleColumn.rows[0].is_nullable, "NO");
    assert.ok(roleColumn.rows[0].column_default?.includes("attendee"));

    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Psychiatry Test', 'TEST-0049', $1) RETURNING id",
      [college.id],
    );
    const { rows: [ownerUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Owner Resident', 'owner0049@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [attendeeUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Attendee Resident', 'attendee0049@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [coPresenterUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Co-presenter Resident', 'copresenter0049@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [invalidRoleUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Invalid Role User', 'invalid0049@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2026', 'REG-0049', '2026-01-01', 'KUHS-0049', 'Psychiatry Test') RETURNING id",
      [ownerUser.id],
    );
    const { rows: [entry] } = await database.query<{ id: number }>(
      "INSERT INTO psychiatry_entries (department_id, student_id, section, status, values) VALUES ($1, $2, 'a_sem', 'pending', '{\"date\":\"2026-12-01\",\"topic\":\"Test\"}'::jsonb) RETURNING id",
      [dept.id, student.id],
    );

    await database.query(
      "INSERT INTO psychiatry_attendees (entry_id, user_id) VALUES ($1, $2)",
      [entry.id, attendeeUser.id],
    );
    await database.query(
      "INSERT INTO psychiatry_attendees (entry_id, user_id, role) VALUES ($1, $2, 'co_presenter')",
      [entry.id, coPresenterUser.id],
    );

    const savedRoles = await database.query<{ user_id: number; role: string }>(
      "SELECT user_id, role FROM psychiatry_attendees WHERE entry_id = $1 ORDER BY user_id",
      [entry.id],
    );
    assert.deepEqual(savedRoles.rows, [
      { user_id: attendeeUser.id, role: "attendee" },
      { user_id: coPresenterUser.id, role: "co_presenter" },
    ]);

    await assert.rejects(
      database.query(
        "INSERT INTO psychiatry_attendees (entry_id, user_id, role) VALUES ($1, $2, 'presenter')",
        [entry.id, invalidRoleUser.id],
      ),
      (error: any) => error?.code === "23514",
    );
  } finally {
    await database.close();
  }
});

test("0049 upgrades existing psychiatry_attendees rows to role = 'attendee'", async () => {
  const migration49 = "0049_psychiatry_co_presenters.sql";
  const migrationSql = await readFile(
    new URL(`../../../lib/db/migrations/${migration49}`, import.meta.url),
    "utf8",
  );
  const database = new PGlite();
  const connection = migrationConnection(database);
  try {
    await applyMigrations({
      query: async (statement, values) => {
        if (
          statement === migrationSql ||
          (statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration49)
        ) {
          return { rows: [] };
        }
        return connection.query(statement, values);
      },
    });

    const roleColumnBefore = await database.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'psychiatry_attendees' AND column_name = 'role'",
    );
    assert.equal(roleColumnBefore.rows.length, 0);

    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Psychiatry Test', 'TEST-0049-UPGRADE', $1) RETURNING id",
      [college.id],
    );
    const { rows: [ownerUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Owner Resident', 'owner0049upgrade@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [attendeeOne] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Attendee Resident 1', 'attendee1-0049upgrade@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [attendeeTwo] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Attendee Resident 2', 'attendee2-0049upgrade@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2026', 'REG-0049-UPGRADE', '2026-01-01', 'KUHS-0049-UPGRADE', 'Psychiatry Test') RETURNING id",
      [ownerUser.id],
    );
    const { rows: [entry] } = await database.query<{ id: number }>(
      "INSERT INTO psychiatry_entries (department_id, student_id, section, status, values) VALUES ($1, $2, 'a_sem', 'pending', '{\"date\":\"2026-12-01\",\"topic\":\"Test\"}'::jsonb) RETURNING id",
      [dept.id, student.id],
    );

    await database.query(
      "INSERT INTO psychiatry_attendees (entry_id, user_id) VALUES ($1, $2)",
      [entry.id, attendeeOne.id],
    );
    await database.query(
      "INSERT INTO psychiatry_attendees (entry_id, user_id) VALUES ($1, $2)",
      [entry.id, attendeeTwo.id],
    );

    await applyMigrations(connection);

    const savedRoles = await database.query<{ user_id: number; role: string }>(
      "SELECT user_id, role FROM psychiatry_attendees WHERE entry_id = $1 ORDER BY user_id",
      [entry.id],
    );
    assert.deepEqual(savedRoles.rows, [
      { user_id: attendeeOne.id, role: "attendee" },
      { user_id: attendeeTwo.id, role: "attendee" },
    ]);
  } finally {
    await database.close();
  }
});

test("migration 0050 creates monthly_assessments table, CHECK constraints, and unique index (SQLSTATE 23505 / 23514)", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    assert.equal(
      (await database.query<{ table_name: string | null }>("SELECT to_regclass('monthly_assessments') AS table_name")).rows[0].table_name,
      "monthly_assessments",
    );

    const columns = await database.query<{ column_name: string; is_nullable: string; data_type: string }>(
      "SELECT column_name, is_nullable, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monthly_assessments' ORDER BY ordinal_position",
    );
    assert.deepEqual(columns.rows.map((c) => c.column_name), [
      "id",
      "student_id",
      "evaluator_id",
      "month",
      "year",
      "assessment_date",
      "attitude_score",
      "conduct_score",
      "integrity_working_potential_score",
      "interaction_supporting_staff_score",
      "interaction_faculty_score",
      "group_working_potential_score",
      "dependent_in_work_score",
      "participation_department_work_score",
      "communication_skill_score",
      "remarks",
      "created_at",
      "updated_at",
    ]);
    const remarksCol = columns.rows.find((c) => c.column_name === "remarks")!;
    assert.equal(remarksCol.is_nullable, "YES");
    for (const col of columns.rows.filter((c) => c.column_name !== "remarks")) {
      assert.equal(col.is_nullable, "NO", `${col.column_name} must be NOT NULL`);
    }

    const checks = await database.query<{ constraint_name: string }>(
      `SELECT tc.constraint_name
       FROM information_schema.table_constraints tc
       WHERE tc.table_schema = 'public' AND tc.table_name = 'monthly_assessments' AND tc.constraint_type = 'CHECK'`,
    );
    assert.ok(checks.rows.length >= 11, `Expected at least 11 CHECK constraints (month, year, 9 scores), got ${checks.rows.length}`);

    const { rows: [indexRow] } = await database.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM pg_indexes WHERE indexname = 'monthly_assessments_student_month_year_unique'",
    );
    assert.equal(indexRow.count, 1);

    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Monthly Test Dept', 'TEST-0050', $1) RETURNING id",
      [college.id],
    );
    const { rows: [prof] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Monthly Prof', 'prof0050@example.test', 'professor', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [studentUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Monthly Student', 'student0050@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2026', 'REG-0050', '2026-01-01', 'KUHS-0050', 'Monthly Test Dept') RETURNING id",
      [studentUser.id],
    );

    await database.query(
      `INSERT INTO monthly_assessments (
        student_id, evaluator_id, month, year, assessment_date,
        attitude_score, conduct_score, integrity_working_potential_score,
        interaction_supporting_staff_score, interaction_faculty_score, group_working_potential_score,
        dependent_in_work_score, participation_department_work_score, communication_skill_score
      ) VALUES ($1, $2, 9, 2026, '2026-09-30', 0, 1, 2, 3, 4, 2, 3, 4, 1)`,
      [student.id, prof.id],
    );

    await assert.rejects(
      database.query(
        `INSERT INTO monthly_assessments (
          student_id, evaluator_id, month, year, assessment_date,
          attitude_score, conduct_score, integrity_working_potential_score,
          interaction_supporting_staff_score, interaction_faculty_score, group_working_potential_score,
          dependent_in_work_score, participation_department_work_score, communication_skill_score
        ) VALUES ($1, $2, 9, 2026, '2026-09-30', 2, 2, 2, 2, 2, 2, 2, 2, 2)`,
        [student.id, prof.id],
      ),
      (error: any) => error?.code === "23505",
    );

    await assert.rejects(
      database.query(
        `INSERT INTO monthly_assessments (
          student_id, evaluator_id, month, year, assessment_date,
          attitude_score, conduct_score, integrity_working_potential_score,
          interaction_supporting_staff_score, interaction_faculty_score, group_working_potential_score,
          dependent_in_work_score, participation_department_work_score, communication_skill_score
        ) VALUES ($1, $2, 10, 2026, '2026-10-30', 5, 2, 2, 2, 2, 2, 2, 2, 2)`,
        [student.id, prof.id],
      ),
      (error: any) => error?.code === "23514",
    );

    await assert.rejects(
      database.query(
        `INSERT INTO monthly_assessments (
          student_id, evaluator_id, month, year, assessment_date,
          attitude_score, conduct_score, integrity_working_potential_score,
          interaction_supporting_staff_score, interaction_faculty_score, group_working_potential_score,
          dependent_in_work_score, participation_department_work_score, communication_skill_score
        ) VALUES ($1, $2, 13, 2026, '2026-10-30', 2, 2, 2, 2, 2, 2, 2, 2, 2)`,
        [student.id, prof.id],
      ),
      (error: any) => error?.code === "23514",
    );
  } finally {
    await database.close();
  }
});

test("migration 0051 updates only Kannur real Forensic Medicine config & postings, preserves legacy data, and is idempotent", async () => {
  const migration51 = "0051_forensic_department_updates.sql";
  const migration51Sql = await readFile(
    new URL(`../../../lib/db/migrations/${migration51}`, import.meta.url),
    "utf8",
  );
  const database = new PGlite();
  const connection = migrationConnection(database);
  try {
    await applyMigrations({
      query: async (statement, values) => {
        if (
          statement === migration51Sql ||
          (statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration51)
        ) {
          return { rows: [] };
        }
        return connection.query(statement, values);
      },
    });

    const { rows: [kannurCollege] } = await database.query<{ id: number }>(
      "SELECT id FROM colleges WHERE code = 'kannur-medical-college'",
    );
    const { rows: [otherCollege] } = await database.query<{ id: number }>(
      "INSERT INTO colleges (name, code, accepting_registrations) VALUES ('Other Medical College', 'other-college', false) RETURNING id",
    );

    // 1. Real non-test Forensic Medicine department at Kannur
    const { rows: [realForensic] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id, is_test) VALUES ('Forensic Medicine', 'FOR-KANNUR', $1, false) RETURNING id",
      [kannurCollege.id],
    );
    await database.query(
      `INSERT INTO department_configs (department_id, required_cases, required_procedures, required_academic, enabled_features)
       VALUES ($1, 25, 15, 20, '{"customExistingFlag": true, "clinicalWorks": true}'::jsonb)`,
      [realForensic.id],
    );
    await database.query(
      `INSERT INTO department_catalog (department_id, kind, name, value, required, period) VALUES
       ($1, 'posting', 'Forensic Science Laboratory', 'Forensic Science Laboratory', 0, 'total'),
       ($1, 'clinical_work_category', 'Medicolegal autopsy', 'medicolegal_autopsy', 5, 'total')`,
      [realForensic.id],
    );

    const { rows: [profUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Forensic Prof', 'forprof0051@example.test', 'professor', 'approved', $1) RETURNING id",
      [realForensic.id],
    );
    const { rows: [stuUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Forensic Student', 'forstu0051@example.test', 'student', 'approved', $1) RETURNING id",
      [realForensic.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2025', 'FOR-REG-0051', '2025-01-01', 'FOR-KUHS-0051', 'Forensic Medicine') RETURNING id",
      [stuUser.id],
    );
    await database.query(
      "INSERT INTO case_logs (student_id, supervisor_id, date, patient_age, patient_gender, diagnosis_final) VALUES ($1, $2, '2026-01-10', '35', 'male', 'Historical case')",
      [student.id, profUser.id],
    );
    await database.query(
      "INSERT INTO procedure_logs (student_id, supervisor_id, procedure_group, procedure_name, date, patient_uhid, patient_age, competency_level) VALUES ($1, $2, 'Legacy Group', 'Legacy Proc', '2026-01-11', 'UHID-0051', '35', 'observed')",
      [student.id, profUser.id],
    );
    await database.query(
      "INSERT INTO clinical_work_logs (student_id, supervisor_id, category, date, patient_age, patient_sex, case_number) VALUES ($1, $2, 'medicolegal_autopsy', '2026-01-12', '35', 'male', 'CW-0051')",
      [student.id, profUser.id],
    );
    await database.query(
      "INSERT INTO academic_logs (student_id, supervisor_id, activity_type, topic, date) VALUES ($1, $2, 'Experience before PG', 'Historical prior work', '2026-01-13')",
      [student.id, profUser.id],
    );

    // 2. Mirror test Forensic Medicine department at Kannur
    const { rows: [mirrorForensic] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id, is_test, config_source_department_id) VALUES ('Forensic Medicine (Test)', 'TEST-FOR-KANNUR', $1, true, $2) RETURNING id",
      [kannurCollege.id, realForensic.id],
    );
    await database.query(
      `INSERT INTO department_configs (department_id, enabled_features)
       VALUES ($1, '{"mirrorOwnRow": true}'::jsonb)`,
      [mirrorForensic.id],
    );

    // 3. Unrelated Kannur department & another college's Forensic Medicine department
    const { rows: [kannurPediatrics] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id, is_test) VALUES ('Pediatrics', 'PED-0051', $1, false) RETURNING id",
      [kannurCollege.id],
    );
    await database.query(
      `INSERT INTO department_configs (department_id, required_cases, enabled_features)
       VALUES ($1, 40, '{"clinicalWorks": true}'::jsonb)`,
      [kannurPediatrics.id],
    );
    const { rows: [otherForensic] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id, is_test) VALUES ('Forensic Medicine', 'FOR-OTHER', $1, false) RETURNING id",
      [otherCollege.id],
    );
    await database.query(
      `INSERT INTO department_configs (department_id, required_cases, enabled_features)
       VALUES ($1, 30, '{"clinicalWorks": true}'::jsonb)`,
      [otherForensic.id],
    );

    await applyMigrations(connection);
    await applyMigrations(connection);

    assert.equal((await database.query("SELECT * FROM elogbook_migrations")).rows.length, 64);
    const { rows: [forensicConfig] } = await database.query<{
      academic_logbook_profile: string | null;
      required_cases: number | null;
      required_procedures: number | null;
      required_academic: number | null;
      enabled_features: Record<string, unknown>;
    }>(
      "SELECT academic_logbook_profile, required_cases, required_procedures, required_academic, enabled_features FROM department_configs WHERE department_id = $1",
      [realForensic.id],
    );
    assert.equal(forensicConfig.academic_logbook_profile, "forensic");
    assert.equal(forensicConfig.required_cases, null);
    assert.equal(forensicConfig.required_procedures, null);
    assert.equal(forensicConfig.required_academic, 20);
    assert.deepEqual(forensicConfig.enabled_features, {
      customExistingFlag: true,
      hideCaseLogs: true,
      hideProcedureLogs: true,
      clinicalWorks: false,
      attendedConferences: true,
      conferenceLevels: true,
      monthlyAssessment: true,
      summaryPage: true,
      studentNavOrder: ["/academics", "/postings", "/conferences", "/assessments", "/summary", "/milestones"],
    });

    const postings = await database.query<{ value: string }>(
      "SELECT value FROM department_catalog WHERE department_id = $1 AND kind = 'posting' ORDER BY value",
      [realForensic.id],
    );
    assert.deepEqual(postings.rows.map((r) => r.value), [
      "Chemical Examiners Laboratory",
      "Finger Print Bureau",
      "Forensic Science Laboratory",
      "Interdepartmental",
    ]);

    const preservedCatalog = await database.query<{ value: string }>(
      "SELECT value FROM department_catalog WHERE department_id = $1 AND kind = 'clinical_work_category'",
      [realForensic.id],
    );
    assert.deepEqual(preservedCatalog.rows.map((r) => r.value), ["medicolegal_autopsy"]);

    assert.equal((await database.query<{ c: number }>("SELECT count(*)::int AS c FROM case_logs WHERE student_id = $1", [student.id])).rows[0].c, 1);
    assert.equal((await database.query<{ c: number }>("SELECT count(*)::int AS c FROM procedure_logs WHERE student_id = $1", [student.id])).rows[0].c, 1);
    assert.equal((await database.query<{ c: number }>("SELECT count(*)::int AS c FROM clinical_work_logs WHERE student_id = $1", [student.id])).rows[0].c, 1);
    assert.equal((await database.query<{ c: number }>("SELECT count(*)::int AS c FROM academic_logs WHERE student_id = $1", [student.id])).rows[0].c, 1);

    const { rows: [mirrorConfig] } = await database.query<{
      academic_logbook_profile: string | null;
      enabled_features: Record<string, unknown>;
    }>(
      "SELECT academic_logbook_profile, enabled_features FROM department_configs WHERE department_id = $1",
      [mirrorForensic.id],
    );
    assert.equal(mirrorConfig.academic_logbook_profile, null);
    assert.deepEqual(mirrorConfig.enabled_features, { mirrorOwnRow: true });
    assert.equal(
      (await database.query<{ c: number }>("SELECT count(*)::int AS c FROM department_catalog WHERE department_id = $1", [mirrorForensic.id])).rows[0].c,
      0,
    );

    const { rows: [pedConfig] } = await database.query<{
      academic_logbook_profile: string | null;
      required_cases: number | null;
      enabled_features: Record<string, unknown>;
    }>(
      "SELECT academic_logbook_profile, required_cases, enabled_features FROM department_configs WHERE department_id = $1",
      [kannurPediatrics.id],
    );
    assert.equal(pedConfig.academic_logbook_profile, null);
    assert.equal(pedConfig.required_cases, 40);
    assert.deepEqual(pedConfig.enabled_features, { clinicalWorks: true });

    const { rows: [otherConfig] } = await database.query<{
      academic_logbook_profile: string | null;
      required_cases: number | null;
      enabled_features: Record<string, unknown>;
    }>(
      "SELECT academic_logbook_profile, required_cases, enabled_features FROM department_configs WHERE department_id = $1",
      [otherForensic.id],
    );
    assert.equal(otherConfig.academic_logbook_profile, null);
    assert.equal(otherConfig.required_cases, 30);
    assert.deepEqual(otherConfig.enabled_features, { clinicalWorks: true });
  } finally {
    await database.close();
  }
});

test("migration 0051 aborts if more than one real Forensic Medicine department matches at Kannur", async () => {
  const migration51 = "0051_forensic_department_updates.sql";
  const migration51Sql = await readFile(
    new URL(`../../../lib/db/migrations/${migration51}`, import.meta.url),
    "utf8",
  );
  const database = new PGlite();
  const connection = migrationConnection(database);
  try {
    await applyMigrations({
      query: async (statement, values) => {
        if (
          statement === migration51Sql ||
          (statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration51)
        ) {
          return { rows: [] };
        }
        return connection.query(statement, values);
      },
    });
    const { rows: [kannurCollege] } = await database.query<{ id: number }>(
      "SELECT id FROM colleges WHERE code = 'kannur-medical-college'",
    );
    await database.query(
      "INSERT INTO departments (name, code, college_id, is_test) VALUES ('Forensic Medicine', 'FOR-1', $1, false), ('Forensic', 'FOR-2', $1, false)",
      [kannurCollege.id],
    );

    await assert.rejects(
      applyMigrations(connection),
      /0051: expected at most one source Forensic Medicine department/,
    );
    const ledger = await database.query("SELECT * FROM elogbook_migrations WHERE name = $1", [migration51]);
    assert.equal(ledger.rows.length, 0);
  } finally {
    await database.close();
  }
});

test("0060 and 0061 add a nullable review_rating with a below/met/exceeds CHECK, and rerun safely", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    for (const table of ["psychiatry_entries", "case_logs"]) {
      const column = await database.query<{ is_nullable: string; data_type: string }>(
        "SELECT is_nullable, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'review_rating'", [table]);
      assert.deepEqual(column.rows, [{ is_nullable: "YES", data_type: "text" }], table);
      const check = await database.query<{ definition: string }>(
        "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = $1", [`${table}_review_rating_check`]);
      assert.equal(check.rows.length, 1, table);
      for (const value of ["below", "met", "exceeds"]) assert.match(check.rows[0].definition, new RegExp(value), table);
    }
    // Rerunning both files is a no-op: the column and constraint guards hold.
    for (const file of ["0060_psychiatry_review_rating.sql", "0061_case_logs_review_rating.sql"]) {
      await database.exec(await readFile(new URL(`../../../lib/db/migrations/${file}`, import.meta.url), "utf8"));
    }
    assert.equal((await database.query("SELECT 1 FROM pg_constraint WHERE conname = 'case_logs_review_rating_check'")).rows.length, 1);
  } finally {
    await database.close();
  }
});

test("0064 adds a nullable phone to support tickets, keeps existing tickets, and reruns safely", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    const column = await database.query<{ is_nullable: string; data_type: string }>(
      "SELECT is_nullable, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'phone'");
    assert.deepEqual(column.rows, [{ is_nullable: "YES", data_type: "text" }]);
    await database.query("INSERT INTO support_tickets (reference_code, category, message) VALUES ('SUP-OLD001', 'bug', 'An existing ticket from before 0064.')");
    await database.exec(await readFile(new URL("../../../lib/db/migrations/0064_support_ticket_phone.sql", import.meta.url), "utf8"));
    const kept = await database.query<{ phone: string | null }>("SELECT phone FROM support_tickets WHERE reference_code = 'SUP-OLD001'");
    assert.deepEqual(kept.rows, [{ phone: null }]);
  } finally {
    await database.close();
  }
});

test("0065 creates training_attachments, enforces type/size checks, and queues cleanup on delete", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(migrationConnection(database));
    assert.equal((await database.query("SELECT to_regclass('training_attachments') AS table_name")).rows[0].table_name, "training_attachments");
    assert.equal((await database.query("SELECT to_regclass('training_attachment_cleanup') AS table_name")).rows[0].table_name, "training_attachment_cleanup");
    const { rows: [college] } = await database.query<{ id: number }>("SELECT id FROM colleges LIMIT 1");
    const { rows: [dept] } = await database.query<{ id: number }>(
      "INSERT INTO departments (name, code, college_id) VALUES ('Test Dept', 'TEST-0065', $1) RETURNING id",
      [college.id],
    );
    const { rows: [hod] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test HOD', 'hod0065@example.test', 'hod', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [studentUser] } = await database.query<{ id: number }>(
      "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('Test Student', 'student0065@example.test', 'student', 'approved', $1) RETURNING id",
      [dept.id],
    );
    const { rows: [student] } = await database.query<{ id: number }>(
      "INSERT INTO students (user_id, batch, registration_number, date_of_joining, kuhs_id, specialty) VALUES ($1, '2026', 'REG-0065', '2026-01-01', 'KUHS-0065', 'Test Dept') RETURNING id",
      [studentUser.id],
    );
    const { rows: [entry] } = await database.query<{ id: number }>(
      "INSERT INTO training_entries (department_id, student_id, reviewer_id, section, entry_date, fields, status) VALUES ($1, $2, $3, 'portfolio', '2026-01-10', '{\"category\":\"Certificates\",\"topic\":\"Test\",\"details\":\"Test\"}'::jsonb, 'pending') RETURNING id",
      [dept.id, student.id, hod.id],
    );
    const validId = "11111111-1111-4111-8111-111111111111";
    const pdfId = "22222222-2222-4222-8222-222222222222";
    await database.query(
      "INSERT INTO training_attachments (id, entry_id, file_name, content_type, byte_size, caption) VALUES ($1, $2, 'img.png', 'image/png', 1024, 'Synthetic')",
      [validId, entry.id],
    );
    await database.query(
      "INSERT INTO training_attachments (id, entry_id, file_name, content_type, byte_size) VALUES ($1, $2, 'doc.pdf', 'application/pdf', 9000000)",
      [pdfId, entry.id],
    );
    await assert.rejects(
      database.query(
        "INSERT INTO training_attachments (id, entry_id, file_name, content_type, byte_size) VALUES ('33333333-3333-4333-8333-333333333333', $1, 'bad.html', 'text/html', 100)",
        [entry.id],
      ),
      (error: any) => error?.code === "23514",
    );
    await assert.rejects(
      database.query(
        "INSERT INTO training_attachments (id, entry_id, file_name, content_type, byte_size) VALUES ('44444444-4444-4444-8444-444444444444', $1, 'big.webp', 'image/webp', 6000000)",
        [entry.id],
      ),
      (error: any) => error?.code === "23514",
    );
    await database.query("DELETE FROM training_attachments WHERE id = $1", [validId]);
    assert.equal(
      (await database.query("SELECT id FROM training_attachment_cleanup WHERE id = $1", [validId])).rows.length,
      1,
    );
    await database.query("DELETE FROM training_entries WHERE id = $1", [entry.id]);
    assert.equal(
      (await database.query("SELECT id FROM training_attachment_cleanup WHERE id = $1", [pdfId])).rows.length,
      1,
    );
  } finally {
    await database.close();
  }
});
