import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { getFileStorage } from "./file-storage.js";
import { logger } from "./logger.js";

const RETRY_INTERVAL_MS = 60_000;
export const TRAINING_ATTACHMENT_UPLOAD_GRACE_MS = 15 * RETRY_INTERVAL_MS;

/** Object keys carry no student id, user id, entry title, caption, or filename. */
export function trainingAttachmentKey(id: string) {
  return `training-attachments/${id}`;
}

/** Extract only a 5-character PostgreSQL SQLSTATE code; never log error text or parameters. */
function safePgCode(error: unknown): string {
  const err = error as { code?: string; cause?: { code?: string } } | null | undefined;
  const code = err?.cause?.code ?? err?.code;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "UNEXPECTED";
}

export async function cleanUpTrainingAttachments() {
  const now = new Date();
  const jobs = (
    await db.execute(sql`
      SELECT id FROM training_attachment_cleanup
      WHERE ready_at <= ${now}
      ORDER BY ready_at
      LIMIT 20
    `)
  ).rows as Array<{ id: string }>;

  for (const { id } of jobs) {
    await db.transaction(async (tx) => {
      const [job] = (
        await tx.execute(sql`
          SELECT id FROM training_attachment_cleanup
          WHERE id = ${id} AND ready_at <= ${now}
          FOR UPDATE SKIP LOCKED
        `)
      ).rows as Array<{ id: string }>;
      if (!job) return;

      try {
        await getFileStorage().delete(trainingAttachmentKey(id));
      } catch {
        const retryAt = new Date(Date.now() + RETRY_INTERVAL_MS);
        await tx.execute(sql`
          UPDATE training_attachment_cleanup
          SET ready_at = ${retryAt}
          WHERE id = ${id}
        `);
        logger.warn({ status: 503 }, "Training attachment cleanup will retry");
        return;
      }
      await tx.execute(sql`DELETE FROM training_attachment_cleanup WHERE id = ${id}`);
    });
  }
}

export function startTrainingAttachmentCleanup() {
  let active: Promise<void> | undefined;
  const run = () => {
    active ??= cleanUpTrainingAttachments()
      .catch((error) => {
        logger.error({ status: 500, code: safePgCode(error) }, "Could not process training attachment cleanup");
      })
      .finally(() => {
        active = undefined;
      });
  };
  run();
  const timer = setInterval(run, RETRY_INTERVAL_MS).unref();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
