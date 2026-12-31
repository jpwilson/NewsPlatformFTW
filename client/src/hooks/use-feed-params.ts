import { useCallback, useMemo } from "react";
import { useLocation, useSearch } from "wouter";
import { parseFeedSearch, toFeedSearch, type FeedParams } from "@/lib/feed-params";

/**
 * Filter and sort state of the current page, read from and written to the URL. Each
 * change is a new history entry, so Back undoes it and a view can be shared as a link.
 */
export function useFeedParams(): [FeedParams, (next: FeedParams) => void] {
  const [path, navigate] = useLocation();
  const search = useSearch();
  const params = useMemo(() => parseFeedSearch(search), [search]);
  const set = useCallback(
    (next: FeedParams) => {
      const target = `${path}${toFeedSearch(next, search)}`;
      if (target !== `${path}${search ? `?${search}` : ""}`) navigate(target);
    },
    [path, search, navigate]
  );
  return [params, set];
}
