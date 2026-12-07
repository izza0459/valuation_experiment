"use client";

/**
 * View as a test account (backend/apps/accounts/view_as.py): someone with the
 * Tester role picks Test Valuer, Test Inspector... and the whole app acts as
 * that account until they go back to themselves.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/design-system";
import { getTestAccounts, ROLE_LABELS, setViewAs, type Me } from "@/lib/auth";

type SignedIn = Extract<Me, { authenticated: true }>;

const roleText = (roles: string[]) => roles.map((r) => ROLE_LABELS[r] ?? r).join(", ") || "No role";

/** Everything fetched belongs to whoever we were: start the page afresh. */
async function switchTo(id: number | null) {
  await setViewAs(id);
  window.location.reload();
}

export function ViewAsPicker({ me }: { me: SignedIn }) {
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ["view-as"], queryFn: getTestAccounts, enabled: Boolean(me.can_view_as) });
  if (!me.can_view_as) return null;
  const current = me.real_user ? me.user.id : null;

  return (
    <label className="viewas" title="See the app as one of the test accounts">
      <Icon name="users" size={14} />
      <span className="viewas-label">View as</span>
      <select
        className="viewas-select"
        value={current ?? ""}
        disabled={busy || !data}
        onChange={(e) => {
          setBusy(true);
          void switchTo(e.target.value ? Number(e.target.value) : null).catch(() => setBusy(false));
        }}
      >
        <option value="">Myself</option>
        {(data?.accounts ?? []).map((a) => (
          <option key={a.id} value={a.id}>{a.name} · {roleText(a.roles)}</option>
        ))}
      </select>
    </label>
  );
}

export function ViewAsBanner({ me }: { me: SignedIn }) {
  const [busy, setBusy] = useState(false);
  if (!me.real_user) return null;
  return (
    <div className="viewas-banner" role="status">
      <Icon name="eye" size={15} />
      <span>
        Viewing as <b>{me.user.name}</b> ({roleText(me.user.roles)}). Everything you do here is done as this test account.
      </span>
      <button type="button" className="viewas-back" disabled={busy}
        onClick={() => { setBusy(true); void switchTo(null).catch(() => setBusy(false)); }}>
        {busy ? "Switching…" : `Back to ${me.real_user.name}`}
      </button>
    </div>
  );
}
