// make account-redelete IDS_FILE=...: applies again the account deletions a restore of
// the database undid (design-spec 6.16, runbook 5章「戻した後にアカウントの削除を当て直す」).
// It reads one id per line, of an account or of an invitation whose address the deletion
// removed, and writes to DATABASE_URL, which the runbook overrides on the command line
// with the restored database's. It prints ids only, never an address or a name.

import { connectDatabase } from "@moonx/db";
import {
  describeRedeletion,
  describeStop,
  type Redeletion,
  readIds,
  redelete,
} from "../src/account-redeletion";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [path] = process.argv.slice(2);
if (path === undefined || path === "") {
  fail("Usage: make account-redelete IDS_FILE=<file with one id per line>");
}
const file = Bun.file(path);
if (!(await file.exists())) fail(`No file ${path}`);
const { ids, badLines } = readIds(await file.text());
if (badLines.length > 0) {
  fail(
    `Not an id on line(s) ${badLines.join(", ")} of ${path}: nothing was changed`,
  );
}
if (ids.length === 0) fail(`No ids in ${path}: nothing was changed`);
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) fail("DATABASE_URL is required");
// A password with an unencoded /, ? or # ends the host early, and the rest of the URL
// (an @ and the real host among it) would print as its path: such a URL stops here, and
// no message repeats it.
const target = URL.canParse(databaseUrl) ? new URL(databaseUrl) : undefined;
if (
  target === undefined ||
  !["postgres:", "postgresql:"].includes(target.protocol) ||
  `${target.pathname}${target.search}${target.hash}`.includes("@")
) {
  fail(
    "DATABASE_URL must be a postgres:// URL with any /, ?, # or @ in its password percent-encoded",
  );
}
// Which database this is, without the credentials: one left at the local .env's would
// answer every id with "no such account or invitation".
console.log(`Database: ${target.host}${target.pathname}`);

const counts: Record<Redeletion["outcome"], number> = {
  "account deleted": 0,
  "account already deleted": 0,
  "address removed": 0,
  "address already removed": 0,
  "address kept": 0,
  nothing: 0,
};
const { db, close } = connectDatabase(databaseUrl);
try {
  for (const id of ids) {
    // One transaction per id, as U7: those done stay done if a later one fails, and
    // running the same file again leaves them as they are.
    let done: Redeletion;
    try {
      done = await redelete(db, id, new Date());
    } catch (error) {
      console.error(describeStop(id, error));
      process.exitCode = 1;
      break;
    }
    counts[done.outcome] += 1;
    console.log(describeRedeletion(id, done));
  }
} finally {
  await close();
}
if (process.exitCode !== 1) {
  console.log(
    `${counts["account deleted"]} account(s) deleted again, ${counts["account already deleted"]} already deleted; ${counts["address removed"]} invitation address(es) removed again, ${counts["address already removed"]} already removed, ${counts["address kept"]} kept; ${counts.nothing} id(s) with no account or invitation. Remove the photos no account points to as runbook 3.18 says.`,
  );
}
