"use client";

/** Admin (design brief S8): the masters the rest of the app reads from, one
 * section at a time from the list on the left (a dropdown on phones). The
 * section is in the URL (/admin?section=banks), so a refresh or a link keeps it. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Icon, Select } from "@/design-system";
import { BanksPanel } from "@/components/admin/BanksPanel";
import { EmailTemplatesPanel } from "@/components/admin/EmailTemplatesPanel";
import { LibraryPanel } from "@/components/admin/LibraryPanel";
import { DeclineButton } from "@/components/admin/parts";
import { PresetsPanel } from "@/components/admin/PresetsPanel";
import { TemplatesPanel } from "@/components/admin/TemplatesPanel";
import { UsersPanel } from "@/components/admin/UsersPanel";
import { PageHead, Shell } from "@/components/vp/ui";
import { useAdminList, useAdminSave } from "@/lib/admin";
import { useMe } from "@/lib/auth";

const SECTIONS = [
  { key: "users", label: "Users and teams", icon: "users", Panel: UsersPanel, group: "People" },
  { key: "banks", label: "Banks", icon: "landmark", Panel: BanksPanel, group: "Clients" },
  { key: "emails", label: "Email templates", icon: "mail", Panel: EmailTemplatesPanel, group: "Clients" },
  { key: "dropdowns", label: "Dropdown lists", icon: "list", Panel: PresetsPanel, group: "Forms & reports" },
  { key: "library", label: "Text library", icon: "book-open", Panel: LibraryPanel, group: "Forms & reports" },
  { key: "templates", label: "Report templates", icon: "file-text", Panel: TemplatesPanel, group: "Forms & reports" },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];

const fromUrl = (): SectionKey => {
  const s = new URLSearchParams(window.location.search).get("section");
  return SECTIONS.find((x) => x.key === s)?.key ?? "users";
};

export function AdminClient() {
  const { data: me, isLoading: meLoading } = useMe();
  const [key, setKey] = useState<SectionKey>("users");
  const { data: users } = useAdminList<Waiting>("users/", { refetchInterval: 30_000 });
  const waitingUsers = (users ?? []).filter((u) => u.access_request === "pending");
  const waiting = waitingUsers.length;
  // Someone picked on the access pop-up: Users & team opens their approval form.
  const [approve, setApprove] = useState<number | null>(null);

  // The URL isn't known during the server render, so read it once after load
  // and follow Back and Forward.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of the URL */
    setKey(fromUrl());
    /* eslint-enable react-hooks/set-state-in-effect */
    const onPop = () => setKey(fromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  function go(next: SectionKey) {
    setKey(next);
    window.history.pushState(null, "", next === "users" ? window.location.pathname : `?section=${next}`);
  }

  if (meLoading) {
    return (
      <Shell>
        <PageHead title="Admin" />
        <div className="admin-layout" aria-busy="true">
          <div className="skel hide-app" style={{ height: 260 }} />
          <div className="skel" style={{ height: 320 }} />
        </div>
      </Shell>
    );
  }

  if (me?.authenticated && !me.user.is_admin) {
    return (
      <Shell>
        <PageHead title="Admin" />
        <div className="card" style={{ textAlign: "center", padding: "60px 24px" }}>
          <div style={{ fontSize: 17 }}>Only an admin can open this page.</div>
          <div style={{ color: "var(--text-muted)", fontSize: 14, margin: "6px 0 16px" }}>
            Ask an admin if you need a change made.
          </div>
          <Link href="/jobs"><Button variant="outline">Back to jobs</Button></Link>
        </div>
      </Shell>
    );
  }

  const section = SECTIONS.find((s) => s.key === key) ?? SECTIONS[0];
  const Panel = section.Panel;
  const groups = [...new Set(SECTIONS.map((s) => s.group))];
  return (
    <Shell>
      <PageHead title="Admin" sub={section.label} tip="Users, banks and the lists the forms and reports draw on." />
      <div className="admin-layout">
        <nav className="admin-nav hide-app" aria-label="Admin sections">
          {groups.map((group) => (
            <div key={group}>
              <div className="admin-nav-group">{group}</div>
              {SECTIONS.filter((s) => s.group === group).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={s.key === key ? "on" : ""}
                  aria-current={s.key === key ? "page" : undefined}
                  onClick={() => go(s.key)}
                >
                  <Icon name={s.icon} size={17} />
                  <span style={{ flex: 1 }}>{s.label}</span>
                  {s.key === "users" && waiting > 0 && (
                    <span className="admin-badge" aria-label={`${waiting} waiting for access`}>{waiting}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="show-app" style={{ marginBottom: 12 }}>
          <Select
            aria-label="Admin section"
            value={key}
            options={SECTIONS.map((s) => ({
              value: s.key,
              label: s.key === "users" && waiting ? `${s.label} (${waiting} waiting)` : s.label,
            }))}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => go(e.target.value as SectionKey)}
          />
        </div>
        <div style={{ minWidth: 0 }}>
          {section.key === "users" ? <UsersPanel approve={approve} onApproveOpened={() => setApprove(null)} /> : <Panel />}
        </div>
      </div>
      {/* Stays on every Admin section until each request is approved or declined. */}
      {waiting > 0 && (
        <AccessRequests users={waitingUsers} onApprove={(id) => { go("users"); setApprove(id); }} />
      )}
    </Shell>
  );
}

type Waiting = { id: number; name: string; email: string; access_request: string; access_requested_at: string | null };

/** People who signed in with Google and are waiting for access. It folds down
 * to a small "N waiting" button so it doesn't cover the page, and is there
 * until each request is approved or declined. */
function AccessRequests({ users, onApprove }: { users: Waiting[]; onApprove: (id: number) => void }) {
  const save = useAdminSave("users/");
  const [open, setOpen] = useState(true);
  const title = users.length === 1 ? "1 person is waiting for access" : `${users.length} people are waiting for access`;
  if (!open) {
    return (
      <button type="button" className="access-chip" onClick={() => setOpen(true)} aria-label={`${title}. Show`}>
        <Icon name="user-plus" size={16} />
        {users.length} waiting
      </button>
    );
  }
  return (
    <div className="access-pop" role="region" aria-labelledby="access-pop-title">
      <div className="access-pop-head">
        <Icon name="user-plus" size={18} />
        <b id="access-pop-title" style={{ flex: 1 }}>{title}</b>
        <button type="button" className="access-pop-fold" onClick={() => setOpen(false)} aria-label="Fold away">
          <Icon name="chevron-down" size={18} />
        </button>
      </div>
      <div className="access-pop-list">
        {users.map((u) => (
          <div key={u.id} className="access-pop-row">
            <div style={{ minWidth: 0 }}>
              <div className="one-line">{u.name || u.email}</div>
              <div className="one-line access-pop-email">{u.email}</div>
            </div>
            <div className="row wrap" style={{ gap: 6, flexShrink: 0, justifyContent: "flex-end" }}>
              <DeclineButton
                name={u.name || u.email}
                decide={() => save.mutateAsync({ id: u.id, body: { access_request: "declined" } })}
              />
              <Button size="sm" onClick={() => onApprove(u.id)}>Approve</Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
