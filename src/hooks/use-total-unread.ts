"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAllPages } from "@/lib/supabase/paged-query";
import { applyUnreadChange, type UnreadChange } from "@/lib/inbox/unread-set";
import { useAuth } from "@/hooks/use-auth";

/**
 * Count of conversations with at least one unread inbound message for
 * the current account. Used by the sidebar to surface a green dot on the
 * Inbox nav entry when the user is elsewhere in the app.
 *
 * Lives on its own realtime channel (distinct from the inbox page's
 * "inbox-realtime") so both can coexist without sharing state.
 */
export function useTotalUnread(): number {
  const { accountId } = useAuth();
  const [total, setTotal] = useState(0);

  const unreadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unreadIds = unreadIdsRef.current;
    unreadIds.clear();
    if (!accountId) return;

    const supabase = createClient();
    let cancelled = false;

    (async () => {
      let rows: { id: string }[];
      try {
        rows = await fetchAllPages<{ id: string }>((from, to) =>
          supabase
            .from("conversations")
            .select("id")
            .eq("account_id", accountId)
            .gt("unread_count", 0)
            .order("id")
            .range(from, to),
        );
      } catch (err) {
        console.error("[useTotalUnread] initial fetch error:", err);
        return;
      }
      if (cancelled) return;
      for (const row of rows) unreadIds.add(row.id);
      setTotal(unreadIds.size);
    })();

    const channel = supabase
      .channel(`total-unread-realtime:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `account_id=eq.${accountId}`,
        },
        (payload) => {
          applyUnreadChange(unreadIds, payload as unknown as UnreadChange);
          setTotal(unreadIds.size);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      unreadIds.clear();
      supabase.removeChannel(channel);
    };
  }, [accountId]);

  return accountId ? total : 0;
}
