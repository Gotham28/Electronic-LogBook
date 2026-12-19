import app from "./app";
import { logger } from "./lib/logger";
import { startNameChangeEmailDispatcher } from "./lib/name-change-email-dispatcher.js";
import { startPostingAttachmentCleanup } from "./lib/posting-attachment-storage.js";
import { startTrainingAttachmentCleanup } from "./lib/training-attachment-storage.js";

// A missing value is visible at startup, while the app remains available. Email routes also
// surface per-message acceptance failures to the actor who initiated the action.
const missingEmailVars = ["RESEND_API_KEY", "EMAIL_FROM", "APP_URL"].filter((name) => !process.env[name]);
if (missingEmailVars.length > 0) {
  logger.error({ missing: missingEmailVars },
    `Missing email configuration (${missingEmailVars.join(", ")}); automated email delivery is unavailable until they are set`);
}
if (!process.env.SUPPORT_ADMIN_EMAIL) {
  logger.error({ missing: ["SUPPORT_ADMIN_EMAIL"] },
    "Missing SUPPORT_ADMIN_EMAIL; support ticket notification emails are unavailable until it is set");
}

// Use Render's port if available, otherwise default to 3000 for local testing
const rawPort = process.env["PORT"] || "3000";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Explicitly binding to "0.0.0.0" ensures Render can route outside traffic to it
const server = app.listen(port, "0.0.0.0", (err?: Error) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  stopNameChangeEmailDispatcher = startNameChangeEmailDispatcher();
  stopPostingAttachmentCleanup = startPostingAttachmentCleanup();
  stopTrainingAttachmentCleanup = startTrainingAttachmentCleanup();
});

let stopNameChangeEmailDispatcher: (() => Promise<void>) | undefined;
let stopPostingAttachmentCleanup: (() => Promise<void>) | undefined;
let stopTrainingAttachmentCleanup: (() => Promise<void>) | undefined;
let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Server shutting down");
  await Promise.all([
    stopNameChangeEmailDispatcher?.(),
    stopPostingAttachmentCleanup?.(),
    stopTrainingAttachmentCleanup?.(),
  ]);
  server.close((error) => {
    if (error) {
      logger.error({ status: 500 }, "Server shutdown failed");
      process.exitCode = 1;
      return;
    }
    process.exitCode = 0;
  });
}

process.on("SIGTERM", (signal) => { void shutdown(signal); });
process.on("SIGINT", (signal) => { void shutdown(signal); });
