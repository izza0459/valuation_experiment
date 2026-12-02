"use client";

/** Inbox: everything that happened on leads you're part of (see components/vp/Notifications). */

import { useState } from "react";
import { Icon } from "@/design-system";
import { NoteList, useOpenNote } from "@/components/vp/Notifications";
import { PageHead, Shell } from "@/components/vp/ui";
import { KINDS, useInbox, useMarkRead, type InboxQuery, type NoteKind } from "@/lib/notifications";

type Filter = "all" | "action" | NoteKind;

export default function InboxPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [q, setQ] = useState("");
  const query: InboxQuery = {
    show: filter === "action" ? "action" : unreadOnly ? "unread" : "all",
    kind: filter === "all" || filter === "action" ? "" : filter,
    q,
  };
  const { data, isLoading } = useInbox(query);
  const mark = useMarkRead();
  const open = useOpenNote();
  // "Needs action" is its own server filter; Unread narrows it here.
  const notes = (data?.results ?? []).filter((n) => !(unreadOnly && n.read));
  const counts = data?.unread_by_kind;

  const side: { key: Filter; label: string; count?: number; tone?: string }[] = [
    { key: "all", label: "All", count: data?.unread },
    { key: "action", label: "Needs action", count: data?.action_unread },
    ...KINDS.map((k) => ({ key: k.key as Filter, label: k.label, count: counts?.[k.key], tone: k.tone })),
  ];

  return (
    <Shell>
      <PageHead title="Inbox" tip="Leads handed to you, reviews, returns and inspections on leads you're part of.">
        {(data?.unread ?? 0) > 0 && (
          <button type="button" className="inbox-btn" onClick={() => mark.mutate({ all: true })}>
            Mark all as read
          </button>
        )}
      </PageHead>
      <div className="inbox">
        <aside className="inbox-side" aria-label="Filter notifications">
          {side.map((s, i) => (
            <div key={s.key} className="inbox-side-item">
              {i === 2 && <h4>By type</h4>}
              <button
                type="button"
                className={"inbox-filter" + (filter === s.key ? " on" : "")}
                onClick={() => setFilter(s.key)}
              >
                {s.tone && <span className={"sw tone-" + s.tone} />}
                {s.label}
                {!!s.count && <span className="cnt">{s.count}</span>}
              </button>
            </div>
          ))}
        </aside>
        <section className="inbox-list">
          <div className="inbox-tools">
            <label className="inbox-search">
              <Icon name="search" size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by reference, property or person" />
            </label>
            <div className="inbox-seg" role="group" aria-label="Read state">
              <button type="button" className={unreadOnly ? "" : "on"} onClick={() => setUnreadOnly(false)}>
                All
              </button>
              <button type="button" className={unreadOnly ? "on" : ""} onClick={() => setUnreadOnly(true)}>
                Unread
              </button>
            </div>
          </div>
          {isLoading ? (
            <div className="skel" style={{ height: 240 }} aria-busy="true" />
          ) : (
            <NoteList
              notes={notes}
              onOpen={open}
              empty={
                <>
                  <b>Nothing here</b>No notifications match these filters.
                </>
              }
            />
          )}
        </section>
      </div>
    </Shell>
  );
}
