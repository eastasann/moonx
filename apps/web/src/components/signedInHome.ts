import { useQuery } from "@tanstack/react-query";
import { signedInQuery } from "../lib/queries";
import { dashboardHref } from "./workspace";

/**
 * Where a page anyone opens takes a signed-in visitor: the dashboard of the workspace
 * they opened last (design-spec 5章「認証」). Only an answer asked on this visit counts,
 * since a cached one may be of a session ended since. Until it comes, when asking failed
 * (the API down) and when no one is signed in, there is none.
 */
export function useSignedInHome(): string | undefined {
  const {
    data: me,
    isError,
    isFetchedAfterMount,
  } = useQuery({
    ...signedInQuery(),
    refetchOnMount: "always",
  });
  // A failed refetch keeps the cached answer as its data.
  return isFetchedAfterMount && !isError && me != null
    ? dashboardHref(me)
    : undefined;
}
