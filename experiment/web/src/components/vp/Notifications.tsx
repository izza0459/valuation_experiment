"use client";

/**
 * The bell in the top bar, its drop-down, the pop-up for a new notification,
 * and the rows the Inbox page reuses (app/inbox). Who is told what is decided
 * on the server (apps/notifications/rules.py).
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Icon } from "@/design-system";
import { KIND, ago, dayOf, describe, useInbox, useMarkRead, type Note } from "@/lib/notifications";

export function NoteRow({ n, onOpen }: { n: Note; onOpen: (n: Note) => void }) {
  const k = KIND[n.kind];
  const { who, what } = describe(n);
  return (
    <div
      className={"note" + (n.read ? "" : " unread")}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(n)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(n);
        }
      }}
    >
      <span className={"note-ico tone-" + k.tone}>
        <Icon name={k.icon} size={17} />
      </span>
      <div className="note-body">
        <div className="note-ttl">
          {who && <b>{who} </b>}
          {what}
        </div>
        <div className="note-meta">
          <span className="note-ref">{n.job.reference}</span>
          <span>{n.job.property}</span>
          <span className="note-dot">•</span>
          <span>{ago(n.created_at)}</span>
        </div>
        {n.comments && <div className="note-quote">“{n.comments}”</div>}
      </div>
    </div>
  );
}

export function NoteList({ notes, onOpen, empty }: { notes: Note[]; onOpen: (n: Note) => void; empty: React.ReactNode }) {
  if (!notes.length) return <div className="note-empty">{empty}</div>;
  return (
    <>
      {notes.map((n, i) => {
        const d = dayOf(n.created_at);
        const head = i === 0 || dayOf(notes[i - 1].created_at) !== d;
        return (
          <div key={n.id}>
            {head && <div className="note-group">{d}</div>}
            <NoteRow n={n} onOpen={onOpen} />
          </div>
        );
      })}
    </>
  );
}

/** Opens the lead a notification is about and marks it read. */
export function useOpenNote() {
  const router = useRouter();
  const mark = useMarkRead();
  return (n: Note) => {
    if (!n.read) mark.mutate({ ids: [n.id] });
    router.push(`/jobs/${n.job.id}`);
  };
}

type Tab = "all" | "unread" | "action";

export function Bell() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [fresh, setFresh] = useState<Note | null>(null);
  const [seen, setSeen] = useState<number | null>(null);
  const { data } = useInbox({}, { poll: true });
  const mark = useMarkRead();
  const openNote = useOpenNote();
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null);

  const notes = data?.results ?? [];
  const unread = data?.unread ?? 0;

  // A new one since the last check pops up for a few seconds. (Adjusting
  // state while rendering, as React recommends over an effect for this.)
  const newest = notes[0];
  const top = newest?.id ?? 0;
  if (data && top !== (seen ?? -1) && top >= (seen ?? 0)) {
    if (seen !== null && newest && !newest.read) setFresh(newest);
    setSeen(top);
  }
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(null), 6000);
    return () => clearTimeout(t);
  }, [fresh]);

  // Opening a lead reads everything about it.
  const jobId = Number(pathname?.match(/^\/jobs\/(\d+)/)?.[1] ?? 0);
  const unreadHere = jobId > 0 && notes.some((n) => n.job.id === jobId && !n.read);
  const markMutate = mark.mutate;
  useEffect(() => {
    if (unreadHere) markMutate({ job: jobId });
  }, [unreadHere, jobId, markMutate]);

  // Click outside or Escape closes the drop-down.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const shown = notes.filter((n) => (tab === "unread" ? !n.read : tab === "action" ? n.needs_action : true)).slice(0, 8);
  const go = (n: Note) => {
    setOpen(false);
    setFresh(null);
    openNote(n);
  };
  const tabs: [Tab, string, number][] = [
    ["all", "All", 0],
    ["unread", "Unread", unread],
    ["action", "Needs action", data?.action_unread ?? 0],
  ];

  return (
    <div className="bellwrap" ref={box}>
      <button
        type="button"
        className="bell"
        aria-label={`Notifications, ${unread} unread`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="bell" size={20} />
        {unread > 0 && <span className="bell-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <section className="bellpop" role="dialog" aria-label="Notifications">
          <div className="bellpop-head">
            <h3>Notifications</h3>
            {unread > 0 && (
              <button type="button" className="linkbtn" onClick={() => mark.mutate({ all: true })}>
                Mark all as read
              </button>
            )}
          </div>
          <div className="bellpop-tabs" role="tablist">
            {tabs.map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? "on" : ""}
                onClick={() => setTab(key)}
              >
                {label}
                {count > 0 && <span className="n">{count}</span>}
              </button>
            ))}
          </div>
          <div className="bellpop-list">
            <NoteList
              notes={shown}
              onOpen={go}
              empty={
                <>
                  <b>You&apos;re all caught up</b>Nothing new here.
                </>
              }
            />
          </div>
          <div className="bellpop-foot">
            <Link href="/inbox" className="bellpop-open" onClick={() => setOpen(false)}>
              Open inbox
            </Link>
          </div>
        </section>
      )}
      {fresh && (
        <div className="notetoast" role="status" aria-live="polite">
          <button type="button" className="notetoast-x" aria-label="Dismiss" onClick={() => setFresh(null)}>
            <Icon name="x" size={14} />
          </button>
          <NoteRow n={fresh} onOpen={go} />
          <div className="notetoast-bar" />
        </div>
      )}
    </div>
  );
}
