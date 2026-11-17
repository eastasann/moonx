import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accounts,
  changeHistory,
  comments,
  executionItems,
  ideas,
  invitations,
  memberships,
  notifications,
  selfAnalyses,
  sessions,
  users,
  verifications,
  workspaces,
} from "@moonx/db";
import {
  and,
  asc,
  count,
  DrizzleQueryError,
  eq,
  inArray,
  type SQL,
} from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { DELETED_USER_NAME, deleteAccount } from "./account-deletion";
import {
  describeRedeletion,
  describeStop,
  readIds,
  redelete,
} from "./account-redeletion";
import { buildTestApp, connectTestDatabase, uniqueIp } from "./test-app";
import {
  apiRequest,
  type InvitationValues,
  signIn,
  TEST_PASSWORD,
  testFixtures,
  uniqueEmail,
} from "./test-fixtures";

const database = connectTestDatabase();
const { db } = database;
afterAll(() => database.close());

const fixtures = testFixtures(db);
const { app } = buildTestApp(database);
const MINUTE_MS = 60 * 1000;
const PHOTO_URL = `/api/avatars/${"0".repeat(32)}.webp`;

const countOf = async (table: PgTable, where: SQL | undefined) =>
  (await db.select({ rows: count() }).from(table).where(where))[0]?.rows;

async function personalWorkspaceOf(userId: string) {
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(
      and(eq(workspaces.createdById, userId), eq(workspaces.isPersonal, true)),
    );
  if (workspace === undefined) throw new Error("no personal workspace");
  return workspace;
}

/** Deletes `userId`'s account as U7 does, without its checks of the request. */
const deleteAsU7 = (userId: string) =>
  db.transaction((tx) => deleteAccount(tx, userId, "web", new Date()));

/**
 * A signed-in account with something in every place U7 deletes, replaces or keeps
 * (design-spec 6.16), as a restore brings one back.
 */
async function accountWithEverything() {
  const team = await fixtures.createTeam();
  const elsewhere = await fixtures.createWorkspace({
    createdById: team.owner.id,
  });
  const user = await fixtures.createUser({ displayName: "Restored" });
  // The first sign-in makes the personal workspace.
  const cookie = await signIn(app, user.email, uniqueIp());
  const personal = await personalWorkspaceOf(user.id);
  const personalIdea = (await fixtures.createIdea(personal.id, user.id)).idea;
  await fixtures.addMember(team.workspace.id, user.id, "member");
  const { idea } = await fixtures.createIdea(team.workspace.id, team.owner.id);
  const plan = await fixtures.createPlan(idea.id, team.owner.id);
  const item = await fixtures.createExecutionItem(plan.id, {
    assigneeUserId: user.id,
  });
  const analysis = await fixtures.createSelfAnalysis(user.id, [
    team.workspace.id,
  ]);
  const [comment] = await db
    .insert(comments)
    .values({
      workspaceId: team.workspace.id,
      containerType: "self_analysis",
      containerId: analysis.id,
      sectionKey: "WHY",
      targetType: "self_analysis_answer",
      targetId: analysis.id,
      targetKey: "SA.WHY.1",
      authorId: team.owner.id,
      body: "Nice",
    })
    .returning();
  await db.insert(changeHistory).values({
    ownerUserId: user.id,
    containerType: "self_analysis",
    containerId: analysis.id,
    sectionKey: "WHY",
    targetType: "self_analysis_answer",
    targetId: analysis.id,
    targetKey: "SA.WHY.1",
    action: "update",
    before: null,
    after: { text: "Because" },
    source: "manual",
    changedById: user.id,
  });
  await db.insert(notifications).values({
    userId: user.id,
    workspaceId: team.workspace.id,
    kind: "comment",
    actorId: team.owner.id,
    commentId: comment?.id,
    link: { screen: 11 },
  });
  await db.insert(verifications).values({
    identifier: `reset-password:${crypto.randomUUID()}`,
    value: user.id,
    expiresAt: new Date(Date.now() + MINUTE_MS),
  });
  await db
    .update(users)
    .set({ avatarUrl: PHOTO_URL, lastWorkspaceId: team.workspace.id })
    .where(eq(users.id, user.id));
  const past = new Date(Date.now() - MINUTE_MS);
  const sentValid = await fixtures.createInvitation({
    email: uniqueEmail(),
    workspaceId: team.workspace.id,
    role: "member",
    invitedById: user.id,
  });
  const sentExpired = await fixtures.createInvitation({
    email: uniqueEmail(),
    workspaceId: team.workspace.id,
    role: "member",
    invitedById: user.id,
    expiresAt: past,
  });
  const toPending = await fixtures.createInvitation({
    email: user.email,
    workspaceId: elsewhere.id,
    role: "member",
    invitedById: team.owner.id,
  });
  const toAccepted = await fixtures.createInvitation({
    email: user.email,
    workspaceId: team.workspace.id,
    role: "member",
    invitedById: team.owner.id,
    status: "accepted",
    acceptedById: user.id,
    acceptedAt: past,
  });
  return {
    user,
    cookie,
    team,
    personal,
    personalIdea,
    item,
    analysis,
    invitationIds: {
      sentValid: sentValid.id,
      sentExpired: sentExpired.id,
      toPending: toPending.id,
      toAccepted: toAccepted.id,
    },
  };
}

type Account = Awaited<ReturnType<typeof accountWithEverything>>;

/** What design-spec 6.16 says of `account`'s data, with ids left out to compare two. */
async function stateOf(account: Account) {
  const { id } = account.user;
  const [user] = await db.select().from(users).where(eq(users.id, id));
  const [item] = await db
    .select()
    .from(executionItems)
    .where(eq(executionItems.id, account.item.id));
  const history = await db
    .select()
    .from(changeHistory)
    .where(eq(changeHistory.targetId, account.item.id));
  const invitationOf = async (invitationId: string) =>
    (
      await db
        .select({ email: invitations.email, status: invitations.status })
        .from(invitations)
        .where(eq(invitations.id, invitationId))
    )[0];
  const { sentValid, sentExpired, toPending, toAccepted } =
    account.invitationIds;
  return {
    user: {
      email:
        user?.email === `deleted+${id}@deleted.invalid` ? "replaced" : "own",
      displayName: user?.displayName,
      avatarUrl: user?.avatarUrl,
      status: user?.status,
      lastWorkspaceId: user?.lastWorkspaceId,
    },
    sessions: await countOf(sessions, eq(sessions.userId, id)),
    accounts: await countOf(accounts, eq(accounts.userId, id)),
    resetTokens: await countOf(verifications, eq(verifications.value, id)),
    memberships: await countOf(memberships, eq(memberships.userId, id)),
    selfAnalyses: await countOf(selfAnalyses, eq(selfAnalyses.userId, id)),
    analysisComments: await countOf(
      comments,
      eq(comments.targetId, account.analysis.id),
    ),
    analysisHistory: await countOf(
      changeHistory,
      eq(changeHistory.containerId, account.analysis.id),
    ),
    notifications: await countOf(notifications, eq(notifications.userId, id)),
    personalWorkspace: await countOf(
      workspaces,
      eq(workspaces.id, account.personal.id),
    ),
    personalIdea: await countOf(ideas, eq(ideas.id, account.personalIdea.id)),
    teamWorkspace: await countOf(
      workspaces,
      eq(workspaces.id, account.team.workspace.id),
    ),
    item: {
      assignedToUser: item?.assigneeUserId === id,
      assigneeName: item?.assigneeName,
    },
    itemHistory: history.map((row) => ({
      source: row.source,
      action: row.action,
      byUser: row.changedById === id,
    })),
    sentValid: (await invitationOf(sentValid))?.status,
    sentExpired: (await invitationOf(sentExpired))?.status,
    toPending: await invitationOf(toPending),
    toAccepted: await invitationOf(toAccepted),
  };
}

/** {@link stateOf} once U7 deleted the account. */
const DELETED_STATE: Awaited<ReturnType<typeof stateOf>> = {
  user: {
    email: "replaced",
    displayName: DELETED_USER_NAME,
    avatarUrl: null,
    status: "deleted",
    lastWorkspaceId: null,
  },
  sessions: 0,
  accounts: 0,
  resetTokens: 0,
  memberships: 0,
  selfAnalyses: 0,
  analysisComments: 0,
  analysisHistory: 0,
  notifications: 0,
  personalWorkspace: 0,
  personalIdea: 0,
  teamWorkspace: 1,
  item: { assignedToUser: false, assigneeName: DELETED_USER_NAME },
  itemHistory: [{ source: "manual", action: "update", byUser: true }],
  sentValid: "revoked",
  sentExpired: "pending",
  toPending: { email: null, status: "revoked" },
  toAccepted: { email: null, status: "accepted" },
};

describe("redelete", () => {
  test("deletes an account a restore brought back as U7 deleted it", async () => {
    const viaU7 = await accountWithEverything();
    const restored = await accountWithEverything();
    expect(await stateOf(restored)).toMatchObject({
      user: { email: "own", status: "active" },
      sessions: 1,
      memberships: 2,
      selfAnalyses: 1,
      notifications: 1,
      personalWorkspace: 1,
      item: { assignedToUser: true },
      sentValid: "pending",
      toPending: { status: "pending" },
    });

    const response = await app.handle(
      apiRequest("POST", "/api/v1/me/delete", {
        cookie: viaU7.cookie,
        body: { confirmEmail: viaU7.user.email, password: TEST_PASSWORD },
      }),
    );
    const done = await redelete(db, restored.user.id, new Date());

    expect(response.status).toBe(204);
    expect(done).toEqual({ outcome: "account deleted", leftWithoutOwner: [] });
    expect(await stateOf(viaU7)).toEqual(DELETED_STATE);
    expect(await stateOf(restored)).toEqual(DELETED_STATE);
    const signInAgain = await app.handle(
      new Request("http://localhost/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": uniqueIp(),
        },
        body: JSON.stringify({
          email: restored.user.email,
          password: TEST_PASSWORD,
        }),
      }),
    );
    expect(signInAgain.status).toBe(401);
    const after = await app.handle(
      apiRequest("GET", "/api/v1/me", { cookie: restored.cookie }),
    );
    expect(after.status).toBe(401);
  });

  test("changes nothing of an account the database already holds as deleted", async () => {
    const account = await accountWithEverything();
    await deleteAsU7(account.user.id);
    // The expired invitation it sent is valid again, as a resend (W5) after the
    // deletion leaves one: the deleted account stays its sender.
    await db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() + 60 * MINUTE_MS) })
      .where(eq(invitations.id, account.invitationIds.sentExpired));
    const rowsOf = async () => ({
      user: await db.select().from(users).where(eq(users.id, account.user.id)),
      team: await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, account.team.workspace.id)),
      item: await db
        .select()
        .from(executionItems)
        .where(eq(executionItems.id, account.item.id)),
      history: await db
        .select()
        .from(changeHistory)
        .where(eq(changeHistory.changedById, account.user.id))
        .orderBy(asc(changeHistory.id)),
      invitations: await db
        .select()
        .from(invitations)
        .where(inArray(invitations.id, Object.values(account.invitationIds)))
        .orderBy(asc(invitations.id)),
    });
    const before = await rowsOf();

    // Later than every write so far, so a write would show in an `updated_at`.
    const done = await redelete(
      db,
      account.user.id,
      new Date(Date.now() + MINUTE_MS),
    );

    expect(done).toEqual({ outcome: "account already deleted" });
    expect(await rowsOf()).toEqual(before);
  });

  test("changes nothing for an id of no account or invitation", async () => {
    const id = crypto.randomUUID();

    expect(await redelete(db, id, new Date())).toEqual({ outcome: "nothing" });
    expect(await countOf(users, eq(users.id, id))).toBe(0);
    expect(await countOf(invitations, eq(invitations.id, id))).toBe(0);
  });

  test("deletes the only Owner of workspaces with other members, leaving them without an Owner", async () => {
    const team = await fixtures.createTeam();
    await signIn(app, team.owner.email, uniqueIp());
    const personal = await personalWorkspaceOf(team.owner.id);
    await fixtures.addMember(personal.id, team.member.id, "member");
    const alone = await fixtures.createWorkspace({
      createdById: team.owner.id,
    });
    await fixtures.addMember(alone.id, team.owner.id, "owner");

    const done = await redelete(db, team.owner.id, new Date());

    // Only the workspaces someone else is still in; the one nobody else is in stays as
    // a record, as U7 keeps it.
    expect(done).toEqual({
      outcome: "account deleted",
      leftWithoutOwner: [personal.id, team.workspace.id].sort(),
    });
    const membersOf = (workspaceId: string) =>
      db
        .select({ userId: memberships.userId, role: memberships.role })
        .from(memberships)
        .where(eq(memberships.workspaceId, workspaceId))
        .orderBy(asc(memberships.role));
    expect(await membersOf(team.workspace.id)).toEqual([
      { userId: team.member.id, role: "member" },
      { userId: team.viewer.id, role: "viewer" },
    ]);
    expect(await membersOf(personal.id)).toEqual([
      { userId: team.member.id, role: "member" },
    ]);
    expect(await membersOf(alone.id)).toEqual([]);
    expect(
      await countOf(
        workspaces,
        inArray(workspaces.id, [team.workspace.id, personal.id, alone.id]),
      ),
    ).toBe(3);
    const [owner] = await db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, team.owner.id));
    expect(owner?.status).toBe("deleted");
  });

  test("deletes a suspended account, given its id in any letter case", async () => {
    const team = await fixtures.createTeam();
    const user = await fixtures.createUser({ status: "suspended" });
    await fixtures.addMember(team.workspace.id, user.id, "member");

    const done = await redelete(db, user.id.toUpperCase(), new Date());

    expect(done).toEqual({ outcome: "account deleted", leftWithoutOwner: [] });
    expect(await countOf(memberships, eq(memberships.userId, user.id))).toBe(0);
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row).toMatchObject({
      email: `deleted+${user.id}@deleted.invalid`,
      displayName: DELETED_USER_NAME,
      status: "deleted",
    });
  });

  test("removes the address from an invitation again as U7 does, and only once", async () => {
    // Invitations a restore brought back with the address of an account made after the
    // point it went back to, which the restored database has no row for.
    const team = await fixtures.createTeam();
    const past = new Date(Date.now() - MINUTE_MS);
    const gone = await fixtures.createUser();
    await deleteAsU7(gone.id);
    const states: [InvitationValues, "revoked" | "accepted"][] = [
      [{}, "revoked"],
      [{ expiresAt: past }, "revoked"],
      [
        { status: "accepted", acceptedById: gone.id, acceptedAt: past },
        "accepted",
      ],
      [{ status: "revoked" }, "revoked"],
    ];
    for (const [values, status] of states) {
      const invitation = await fixtures.createInvitation({
        email: uniqueEmail(),
        workspaceId: team.workspace.id,
        role: "member",
        invitedById: team.owner.id,
        ...values,
      });
      const rowOf = async () =>
        (
          await db
            .select()
            .from(invitations)
            .where(eq(invitations.id, invitation.id))
        )[0];
      const at = new Date();

      expect(await redelete(db, invitation.id, at)).toEqual({
        outcome: "address removed",
      });
      const removed = await rowOf();
      expect(removed).toMatchObject({ email: null, status, updatedAt: at });
      expect(
        await redelete(db, invitation.id, new Date(Date.now() + MINUTE_MS)),
      ).toEqual({ outcome: "address already removed" });
      expect(await rowOf()).toEqual(removed);
    }
  });
  test("keeps the address of an invitation accepted by an account that is not deleted", async () => {
    // Someone who signed up again with the link the restore brought back, before the
    // deletion was applied again: the address is that new account's.
    const team = await fixtures.createTeam();
    const again = await fixtures.createUser();
    const invitation = await fixtures.createInvitation({
      email: again.email,
      workspaceId: team.workspace.id,
      role: "member",
      invitedById: team.owner.id,
      status: "accepted",
      acceptedById: again.id,
      acceptedAt: new Date(),
    });
    const [before] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, invitation.id));

    const done = await redelete(db, invitation.id, new Date());

    expect(done).toEqual({ outcome: "address kept", acceptedBy: again.id });
    const [after] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, invitation.id));
    expect(after).toEqual(before);
  });
});

describe("readIds", () => {
  test("takes one id per line, once each, and reports the lines that are not ids", () => {
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    const read = readIds(
      `\n${first}\n  ${second.toUpperCase()}  \r\n\n${first}\nnot-an-id\n${second}\n`,
    );

    expect(read).toEqual({ ids: [first, second], badLines: [6] });
  });
});

describe("describeRedeletion", () => {
  test("tells each outcome by ids only", () => {
    const id = crypto.randomUUID();
    const workspace = crypto.randomUUID();

    expect(
      describeRedeletion(id, {
        outcome: "account deleted",
        leftWithoutOwner: [],
      }),
    ).toBe(`${id}: account deleted again`);
    expect(
      describeRedeletion(id, {
        outcome: "account deleted",
        leftWithoutOwner: [workspace],
      }),
    ).toBe(`${id}: account deleted again; left without an Owner: ${workspace}`);
    expect(describeRedeletion(id, { outcome: "account already deleted" })).toBe(
      `${id}: account already deleted, nothing changed`,
    );
    expect(describeRedeletion(id, { outcome: "address removed" })).toBe(
      `${id}: address removed from the invitation again`,
    );
    expect(describeRedeletion(id, { outcome: "address already removed" })).toBe(
      `${id}: invitation already without an address, nothing changed`,
    );
    expect(
      describeRedeletion(id, {
        outcome: "address kept",
        acceptedBy: workspace,
      }),
    ).toBe(
      `${id}: invitation kept its address, accepted by account ${workspace} that is not deleted`,
    );
    expect(describeRedeletion(id, { outcome: "nothing" })).toBe(
      `${id}: no such account or invitation, nothing changed`,
    );
  });
});

describe("describeStop", () => {
  test("keeps a database error's code and constraint, and none of its query or values", () => {
    const id = crypto.randomUUID();
    const email = uniqueEmail();
    const cause = Object.assign(
      new Error(`Key (lower(email))=(${email}) already exists.`),
      {
        name: "PostgresError",
        code: "23505",
        constraint_name: "users_email_lower_uq",
      },
    );
    const query = new DrizzleQueryError(
      "update users set email = $1",
      [email],
      cause,
    );

    const stopped = describeStop(id, query);
    const bare = describeStop(
      id,
      new DrizzleQueryError("update users set email = $1", [email]),
    );

    expect(stopped).toBe(
      `Stopped at ${id} (PostgresError 23505 on users_email_lower_uq). The ids above are done, and running the same file again is safe.`,
    );
    expect(bare).toBe(
      `Stopped at ${id} (DrizzleQueryError). The ids above are done, and running the same file again is safe.`,
    );
  });
});

describe("make account-redelete", () => {
  const script = join(import.meta.dir, "../scripts/account-redelete.ts");
  const testUrl = process.env.DATABASE_URL_TEST ?? "";
  const run = (
    file: string,
    databaseUrl: string | null = testUrl,
    cwd?: string,
  ) => {
    const { DATABASE_URL: _, ...env } = process.env;
    const result = Bun.spawnSync([process.execPath, script, file], {
      env: databaseUrl === null ? env : { ...env, DATABASE_URL: databaseUrl },
      cwd,
    });
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  };
  const withFile = async <T>(
    text: string,
    use: (file: string, directory: string) => Promise<T> | T,
  ) => {
    const directory = await mkdtemp(join(tmpdir(), "moonx-redelete-"));
    try {
      const file = join(directory, "ids.txt");
      await Bun.write(file, text);
      return await use(file, directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };

  test("applies each id in the file again and reports it by id", async () => {
    const team = await fixtures.createTeam();
    const restored = await fixtures.createUser();
    const deleted = await fixtures.createUser();
    await deleteAsU7(deleted.id);
    const invitation = await fixtures.createInvitation({
      email: uniqueEmail(),
      workspaceId: team.workspace.id,
      role: "member",
      invitedById: team.owner.id,
    });
    const absent = crypto.randomUUID();
    const { host, pathname } = new URL(testUrl);

    const result = await withFile(
      `${restored.id}\n${deleted.id}\n\n${invitation.id}\n${absent}\n`,
      (file) => run(file),
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.split("\n")).toEqual([
      `Database: ${host}${pathname}`,
      `${restored.id}: account deleted again`,
      `${deleted.id}: account already deleted, nothing changed`,
      `${invitation.id}: address removed from the invitation again`,
      `${absent}: no such account or invitation, nothing changed`,
      "1 account(s) deleted again, 1 already deleted; 1 invitation address(es) removed again, 0 already removed, 0 kept; 1 id(s) with no account or invitation. Remove the photos no account points to as runbook 3.18 says.",
      "",
    ]);
    expect(result.stdout).not.toContain(restored.email);
    const [row] = await db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, restored.id));
    expect(row?.status).toBe("deleted");
  });

  test("changes nothing when a line is not an id", async () => {
    const user = await fixtures.createUser();

    const result = await withFile(`${user.id}\n${user.email}\n`, (file) => ({
      file,
      ...run(file),
    }));

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      `Not an id on line(s) 2 of ${result.file}: nothing was changed`,
    );
    const [row] = await db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row?.status).toBe("active");
  });

  test("stops before connecting without ids, a file or a database", async () => {
    const empty = await withFile("\n \n", (file) => ({ file, ...run(file) }));
    const missing = await withFile("", (_, directory) =>
      run(join(directory, "missing.txt")),
    );
    // Away from the repository's .env, which would give the local database.
    const unset = await withFile(
      `${crypto.randomUUID()}\n`,
      (file, directory) => run(file, null, directory),
    );

    expect(empty.exitCode).toBe(1);
    expect(empty.stderr).toContain(
      `No ids in ${empty.file}: nothing was changed`,
    );
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("No file ");
    expect(unset.exitCode).toBe(1);
    expect(unset.stderr).toContain("DATABASE_URL is required");
  });

  test("stops without repeating a database URL whose password would show", async () => {
    // An unencoded ? in the password: the host would end at it.
    const leaky = "postgres://moonx:se?cret@db.example.com/moonx";

    const result = await withFile(`${crypto.randomUUID()}\n`, (file) =>
      run(file, leaky),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "DATABASE_URL must be a postgres:// URL with any /, ?, # or @ in its password percent-encoded",
    );
    expect(`${result.stdout}${result.stderr}`).not.toContain("cret");
  });

  test("stops at the id that fails and says the ones before it are done", async () => {
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    const result = await withFile(`${first}\n${second}\n`, (file) =>
      run(file, "postgres://nobody@127.0.0.1:1/none_test"),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("Database: 127.0.0.1:1/none_test\n");
    expect(result.stderr).toContain(`Stopped at ${first} (`);
    expect(result.stderr).not.toContain(second);
  });
});
