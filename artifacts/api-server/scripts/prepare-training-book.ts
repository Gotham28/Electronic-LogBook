import { parseArgs } from "node:util";
import { pool } from "@workspace/db";
import { prepareTrainingBook } from "../src/lib/training-book.js";
const { values } = parseArgs({
  options: {
    "college-id": { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
try {
  console.log("Database host", new URL(process.env.DATABASE_URL!).hostname);
  console.log(await prepareTrainingBook(Number(values["college-id"]), values.apply));
} catch {
  console.error("Setup stopped. Check the migration, target college and conflicting departments or profiles.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
