import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectDatabase,
  type DatabaseConnection,
  RATE_LIMIT_STALE_AFTER_MS,
  rateLimits,
  sessions,
} from "@moonx/db";
import {
  prepareTestDatabase,
  quoteIdentifier,
  testDatabaseName,
} from "@moonx/db/test-database";
import { SQL } from "bun";
import { sql } from "drizzle-orm";
import { testFixtures } from "./test-fixtures";

// The daily removal of expired sessions and stale rate-limit rows as db-cleanup.yml runs
// it (SDD 7.2「個人情報」, ADR-032): the real Makefile's db-cleanup with the psql on PATH,
// on a database of this file's own, as a role made the way 03_dev-setup.md 5.4 K makes
// moonx_cleanup. psql runs through a script that records its arguments, which must never
// hold the password.

const repoRoot = join(import.meta.dir, "..", "..", "..");
const TIMEOUT_MS = 60_000;
const DAY = 24 * 3_600_000;

const sourceUrl = process.env.DATABASE_URL_TEST ?? "";
const cleanupUrl = (() => {
  const url = new URL(sourceUrl);
  url.pathname = `/${testDatabaseName(sourceUrl).slice(0, -"_test".length)}_db_cleanup_test`;
  return url.toString();
})();
const cleaner = {
  role: `db_cleanup_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`,
  password: crypto.randomUUID().replaceAll("-", ""),
};
const cleanerUrl = (() => {
  const url = new URL(cleanupUrl);
  url.username = cleaner.role;
  url.password = cleaner.password;
  return url.toString();
})();

let connection: DatabaseConnection | undefined;
/** Where make finds the recording psql first, and the file it writes to. */
let bin = "";
let psqlArgs = "";

beforeAll(async () => {
  bin = mkdtempSync(join(tmpdir(), "moonx-db-cleanup-"));
  psqlArgs = join(bin, "psql.args");
  const real = Bun.which("psql");
  if (real === null) throw new Error("No psql on PATH (03_dev-setup.md 1章)");
  writeFileSync(
    join(bin, "psql"),
    `#!/bin/sh\nfor arg in "$@"; do printf '%s\\n' "$arg"; done >> '${psqlArgs}'\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(bin, "psql"), 0o755);
  await prepareTestDatabase(cleanupUrl);
  connection = connectDatabase(cleanupUrl);
  // The grants of 03_dev-setup.md 5.4 K.
  const admin = new SQL(cleanupUrl);
  try {
    const role = quoteIdentifier(cleaner.role);
    await admin.unsafe(
      `CREATE ROLE ${role} WITH LOGIN PASSWORD '${cleaner.password}'`,
    );
    await admin.unsafe(
      `GRANT CONNECT ON DATABASE ${quoteIdentifier(testDatabaseName(cleanupUrl))} TO ${role}`,
    );
    await admin.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.unsafe(
      `GRANT DELETE ON expired_sessions, stale_rate_limits TO ${role}`,
    );
  } finally {
    await admin.close();
  }
}, TIMEOUT_MS);

afterAll(async () => {
  rmSync(bin, { recursive: true, force: true });
  await connection?.close();
  const admin = new URL(sourceUrl);
  admin.pathname = "/postgres";
  const sql = new SQL(admin.toString());
  try {
    const name = quoteIdentifier(testDatabaseName(cleanupUrl));
    await sql.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    // Its grants went with the database.
    await sql.unsafe(`DROP ROLE IF EXISTS ${quoteIdentifier(cleaner.role)}`);
  } finally {
    await sql.close();
  }
}, TIMEOUT_MS);

/** make db-cleanup from the repository's root, on the cleanup role unless `env` says otherwise. */
async function dbCleanup(
  args: string[],
  env: { DATABASE_URL_DIRECT?: string } = {},
) {
  rmSync(psqlArgs, { force: true });
  const child = Bun.spawn(["make", "--silent", "db-cleanup", ...args], {
    cwd: repoRoot,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      DATABASE_URL_DIRECT: cleanerUrl,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

/** The arguments the last make db-cleanup gave psql, one per line; none if it did not run. */
const psqlArguments = () =>
  existsSync(psqlArgs)
    ? readFileSync(psqlArgs, "utf8").split("\n").slice(0, -1)
    : [];

async function tokensLeft() {
  if (connection === undefined) throw new Error("No database");
  const rows = await connection.db
    .select({ token: sessions.token })
    .from(sessions)
    .orderBy(sessions.token);
  return rows.map((row) => row.token);
}

async function rateLimitKeysLeft(tag: string) {
  if (connection === undefined) throw new Error("No database");
  const rows = await connection.db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .orderBy(rateLimits.key);
  return rows.map((row) => row.key).filter((key) => key.includes(tag));
}

/** What psql prints for the two deletes: each echoed, then its row count. */
const deleted = (sessionRows: number, rateLimitRows: number) =>
  `delete from expired_sessions\nDELETE ${sessionRows}\n` +
  `delete from stale_rate_limits\nDELETE ${rateLimitRows}\n`;

describe("make db-cleanup", () => {
  test(
    "deletes the expired sessions and the stale rate-limit rows, and keeps the rest",
    async () => {
      if (connection === undefined) throw new Error("No database");
      const { db } = connection;
      const fixtures = testFixtures(db);
      const [ana, ben] = [
        await fixtures.createUser(),
        await fixtures.createUser(),
      ];
      // The database's clock decides what has expired, and Docker's can drift from this
      // machine's.
      const [clock] = await db.execute<{ now: string }>(
        sql`select (extract(epoch from now()) * 1000)::bigint as now`,
      );
      const now = Number(clock?.now);
      await db.insert(sessions).values([
        // Expired a day ago and a minute ago (last extended 31 days and just over 30 days ago).
        {
          userId: ana.id,
          token: "a-expired-a-day-ago",
          expiresAt: new Date(now - DAY),
          ipAddress: "203.0.113.7",
          userAgent: "Phone",
        },
        {
          userId: ben.id,
          token: "b-expired-a-minute-ago",
          expiresAt: new Date(now - 60_000),
          ipAddress: "203.0.113.8",
          userAgent: "Laptop",
        },
        // Ends in an hour, and one used today: both still sign their owner in.
        {
          userId: ana.id,
          token: "c-ends-in-an-hour",
          expiresAt: new Date(now + 3_600_000),
        },
        {
          userId: ben.id,
          token: "d-ends-in-30-days",
          expiresAt: new Date(now + 30 * DAY),
        },
      ]);
      const tag = crypto.randomUUID();
      await db.insert(rateLimits).values([
        // A day and more since the last request: past every window.
        {
          key: `app:ip:auth:${tag}-a-days-ago`,
          count: 10,
          lastRequest: now - RATE_LIMIT_STALE_AFTER_MS - DAY,
        },
        {
          key: `${tag}-b-just-stale|/get-session`,
          count: 1,
          lastRequest: now - RATE_LIMIT_STALE_AFTER_MS - 60_000,
        },
        // Short of a day: kept, though the windows have passed (the API's sweep takes it).
        {
          key: `app:user:invitation-send:${tag}-c-almost-stale`,
          count: 20,
          lastRequest: now - RATE_LIMIT_STALE_AFTER_MS + 60_000,
        },
        {
          key: `app:user:ai:${tag}-d-an-hour-ago`,
          count: 60,
          lastRequest: now - 3_600_000,
        },
      ]);

      const result = await dbCleanup(["ENV=production"]);

      expect(result).toEqual({
        exitCode: 0,
        stdout: deleted(2, 2),
        stderr: "",
      });
      expect(await tokensLeft()).toEqual([
        "c-ends-in-an-hour",
        "d-ends-in-30-days",
      ]);
      expect(await rateLimitKeysLeft(tag)).toEqual([
        `app:user:ai:${tag}-d-an-hour-ago`,
        `app:user:invitation-send:${tag}-c-almost-stale`,
      ]);
      // Nothing left to delete the next day: the same run changes nothing.
      expect(await dbCleanup(["ENV=staging"])).toEqual({
        exitCode: 0,
        stdout: deleted(0, 0),
        stderr: "",
      });
      expect(await tokensLeft()).toEqual([
        "c-ends-in-an-hour",
        "d-ends-in-30-days",
      ]);
      expect(await rateLimitKeysLeft(tag)).toHaveLength(2);
      // The URL without its password, which libpq took from PGPASSWORD.
      const url = new URL(cleanerUrl);
      const args = psqlArguments();
      expect(args).toContain(
        `${url.protocol}//${cleaner.role}@${url.host}${url.pathname}`,
      );
      for (const arg of args) expect(arg).not.toContain(cleaner.password);
    },
    TIMEOUT_MS,
  );

  test(
    "its role can read nothing, and delete only what the two views show",
    async () => {
      const asCleaner = new SQL(cleanerUrl);
      try {
        // expect().rejects never settles on a Bun SQL query, so then() takes the outcome.
        const attempt = (query: string) =>
          asCleaner.unsafe(query).then(
            () => "allowed",
            (error: Error) => error.message,
          );
        for (const query of [
          "SELECT token FROM sessions",
          "SELECT ip_address, user_agent FROM sessions",
          "SELECT key FROM rate_limits",
          "SELECT * FROM expired_sessions",
          "SELECT * FROM stale_rate_limits",
          // A row still in its time: a session that signs its owner in, a live count.
          "DELETE FROM sessions",
          "DELETE FROM rate_limits",
          // A condition of its own reads the view's column.
          "DELETE FROM expired_sessions WHERE expires_at < now() + interval '1 year'",
          "DELETE FROM stale_rate_limits RETURNING *",
          "UPDATE sessions SET expires_at = now()",
          "UPDATE rate_limits SET count = 0",
          "SELECT id FROM users",
          "DELETE FROM users",
          "CREATE TABLE cleanup_check (x int)",
          "CREATE VIEW all_sessions AS SELECT expires_at FROM sessions",
        ]) {
          expect(await attempt(query)).toContain("permission denied");
        }
        expect(await attempt("DELETE FROM expired_sessions")).toBe("allowed");
        expect(await attempt("DELETE FROM stale_rate_limits")).toBe("allowed");
      } finally {
        await asCleaner.close();
      }
    },
    TIMEOUT_MS,
  );

  test.each([
    ["without ENV", []],
    ["with ENV=local", ["ENV=local"]],
  ])(
    "refuses to run %s",
    async (_, args) => {
      const result = await dbCleanup(args);

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("ENV must be one of: staging production");
      expect(result.stdout).toBe("");
      expect(psqlArguments()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "refuses a connection string whose password would be an argument",
    async () => {
      const result = await dbCleanup(["ENV=production"], {
        DATABASE_URL_DIRECT: "host=localhost dbname=moonx password=x",
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain(
        "DATABASE_URL_DIRECT must be a postgres:// URL with any password in its user:password@ part",
      );
      expect(result.stdout).toBe("");
      expect(psqlArguments()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
