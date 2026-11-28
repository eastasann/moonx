import { type Database, invitations, users } from "@moonx/db";
import { uuidSchema } from "@moonx/schemas";
import { eq } from "drizzle-orm";
import { addressRemoved, deleteAccount } from "./account-deletion";
import { describeFailure } from "./errors";
import { advisoryLock, userLockKey } from "./lock";

/** What `make account-redelete` did with one id. */
export type Redeletion =
  | { outcome: "account deleted"; leftWithoutOwner: string[] }
  | { outcome: "account already deleted" }
  | { outcome: "address removed" }
  | { outcome: "address already removed" }
  | { outcome: "address kept"; acceptedBy: string }
  | { outcome: "nothing" };

/**
 * Applies again what U7 did to `id` before a restore of the database undid it
 * (design-spec 6.16, runbook 5章「戻した後にアカウントの削除を当て直す」):
 *
 * - The id of an account deletes it as U7 does, unless the database already holds it as
 *   deleted. It takes an account that is not active too, and one that is the only Owner
 *   of a workspace with other members, leaving that workspace without an Owner.
 * - The id of an invitation whose address U7 removed removes the address again, as U7
 *   does to the invitations sent to a deleted address: the account it was sent to may be
 *   one made after the point the database went back to, which that database lacks. One
 *   accepted by an account that is not deleted keeps it: the person signed up again
 *   with the link the restore brought back, and the address is that account's.
 *
 * Any other id changes nothing. The photo file is not touched: runbook 3.18 removes the
 * files no account points to.
 */
export async function redelete(
  db: Database,
  id: string,
  at: Date,
): Promise<Redeletion> {
  // Lower case, as the database writes ids: the lock's key is the text.
  const key = id.toLowerCase();
  return db.transaction(async (tx) => {
    // The lock U7 takes first: the account's own writes wait, so the state read here
    // holds until the deletion takes its other locks.
    await advisoryLock(tx, userLockKey(key), "exclusive");
    const [account] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, key));
    if (account !== undefined) {
      if (account.status === "deleted") {
        return { outcome: "account already deleted" };
      }
      // No screen sends it, so its history rows record the client as unknown (SDD 5.1).
      const { leftWithoutOwner } = await deleteAccount(
        tx,
        key,
        "unknown",
        at,
        "redeletion",
      );
      return {
        outcome: "account deleted",
        leftWithoutOwner: leftWithoutOwner.map((workspace) => workspace.id),
      };
    }
    // The row's lock, as U5 and U6 take it before they accept: no acceptance slips in
    // between the check and the write.
    const [invitation] = await tx
      .select({
        email: invitations.email,
        status: invitations.status,
        acceptedById: invitations.acceptedById,
      })
      .from(invitations)
      .where(eq(invitations.id, key))
      .for("update");
    if (invitation === undefined) return { outcome: "nothing" };
    if (invitation.email === null)
      return { outcome: "address already removed" };
    if (invitation.status === "accepted" && invitation.acceptedById !== null) {
      const [acceptor] = await tx
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, invitation.acceptedById));
      if (acceptor !== undefined && acceptor.status !== "deleted") {
        return { outcome: "address kept", acceptedBy: invitation.acceptedById };
      }
    }
    await tx
      .update(invitations)
      .set(addressRemoved(at))
      .where(eq(invitations.id, key));
    return { outcome: "address removed" };
  });
}

/**
 * The ids in `text`, one per line, as `make account-redelete` reads its file: blank
 * lines are skipped and an id given twice is taken once. Any other line is reported by
 * its number, so nothing runs on a list that is not what was meant.
 */
export function readIds(text: string): { ids: string[]; badLines: number[] } {
  const ids = new Set<string>();
  const badLines: number[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const value = line.trim();
    if (value === "") return;
    if (uuidSchema.safeParse(value).success) ids.add(value.toLowerCase());
    else badLines.push(index + 1);
  });
  return { ids: [...ids], badLines };
}

/** `make account-redelete`'s line for `id`: ids only, never an address or a name. */
export function describeRedeletion(id: string, done: Redeletion): string {
  switch (done.outcome) {
    case "account deleted":
      return done.leftWithoutOwner.length === 0
        ? `${id}: account deleted again`
        : `${id}: account deleted again; left without an Owner: ${done.leftWithoutOwner.join(", ")}`;
    case "account already deleted":
      return `${id}: account already deleted, nothing changed`;
    case "address removed":
      return `${id}: address removed from the invitation again`;
    case "address already removed":
      return `${id}: invitation already without an address, nothing changed`;
    case "address kept":
      return `${id}: invitation kept its address, accepted by account ${done.acceptedBy} that is not deleted`;
    case "nothing":
      return `${id}: no such account or invitation, nothing changed`;
  }
}

/**
 * What `make account-redelete` prints when `id` failed: the error's name, and for a
 * database error only its code and constraint, as the failure log of SDD 8.3 keeps them
 * (a query's parameters can hold the account's address).
 */
export function describeStop(id: string, error: unknown): string {
  const { errorName, errorMessage, pgCode, constraint } =
    describeFailure(error);
  const what = [
    errorName,
    pgCode,
    constraint === undefined ? undefined : `on ${constraint}`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
  return `Stopped at ${id} (${what}${errorMessage === undefined ? "" : `: ${errorMessage}`}). The ids above are done, and running the same file again is safe.`;
}
