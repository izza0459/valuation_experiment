"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Input } from "@/design-system";
import { ApiError, apiFetch, apiUrl } from "@/lib/api";
import { safeNext, signIn, signInWithGoogle, useMe, type Me } from "@/lib/auth";

type GoogleId = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
};

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waking, setWaking] = useState(false);
  const [googleId, setGoogleId] = useState<string | null>(null);
  /** Behind Cloudflare Access: null while checking, else why they're not in. */
  const [sso, setSso] = useState<{ checking: boolean; message: string | null } | null>(null);
  const googleBox = useRef<HTMLDivElement>(null);
  // Signed in (Google said yes, or a session is already open): the sign-in
  // screen goes and the app opens.
  const [leaving, setLeaving] = useState(false);
  const { data: me } = useMe();
  const signedIn = Boolean(me?.authenticated);
  useEffect(() => {
    if (signedIn) router.replace(safeNext(params.get("next")));
  }, [signedIn, router, params]);

  /** Whichever way they signed in, land them where they were going. */
  async function finish(attempt: () => Promise<Me>) {
    setBusy(true);
    setError(null);
    try {
      const me = await attempt();
      if (!me.authenticated) {
        // Only an SSO check comes back signed out without an error.
        setSso({
          checking: false,
          message: me.detail ?? (me.sso_email
            ? `There's no account for ${me.sso_email}. Ask an admin to add you.`
            : "Your SSO sign-in didn't reach the app. Reload the page to try again."),
        });
        setBusy(false);
        return;
      }
      setLeaving(true);
      qc.setQueryData(["me"], me);
      // Anything fetched while signed out is stale; it reloads on the next page.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      router.replace(safeNext(params.get("next")));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
      setBusy(false);
    }
  }

  // Google sign-in, when the API has a client ID for it. Behind Cloudflare
  // Access there's nothing to fill in: SSO has already said who this is.
  useEffect(() => {
    apiFetch<{ google_client_id: string; cloudflare_sso?: boolean }>("/api/auth/config/")
      .then((c) => {
        setGoogleId(c.google_client_id || null);
        if (c.cloudflare_sso) {
          setSso({ checking: true, message: null });
          void finish(() => apiFetch<Me>("/api/auth/me/")).catch(() => undefined);
        }
      })
      .catch(() => setGoogleId(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  useEffect(() => {
    if (!googleId) return;
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      const google = (window as unknown as { google?: GoogleId }).google;
      if (!google || !googleBox.current) return;
      google.accounts.id.initialize({ client_id: googleId, callback: (r) => void finish(() => signInWithGoogle(r.credential)) });
      google.accounts.id.renderButton(googleBox.current, { theme: "outline", size: "large", width: 316, text: "signin_with" });
    };
    document.head.appendChild(script);
    return () => script.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per client ID
  }, [googleId]);

  /** On the free hosting the API sleeps when idle and takes up to a minute
   * to start; until then requests time out. Wait for it (up to 2 minutes)
   * instead of failing the sign-in. */
  async function serverAwake(): Promise<boolean> {
    const deadline = Date.now() + 120_000;
    let first = true;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(apiUrl("/api/health/"), { cache: "no-store" });
        if (res.ok) return true;
      } catch {
        /* still starting */
      }
      if (first) setWaking(true);
      first = false;
      await new Promise((r) => setTimeout(r, 4000));
    }
    return false;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!(await serverAwake())) {
        setWaking(false);
        setError("The server didn't start. Check your connection and try again in a minute.");
        setBusy(false);
        return;
      }
      setWaking(false);
      const me = await signIn(email, password);
      qc.setQueryData(["me"], me);
      // Anything fetched while signed out (or as someone else) is stale.
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      router.replace(safeNext(params.get("next")));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? "Too many attempts. Wait a minute and try again."
          : err instanceof ApiError
            ? err.message
            : "Couldn't reach the server. Try again.",
      );
      setWaking(false);
      setBusy(false);
    }
  }

  if (leaving || signedIn) {
    // Nothing to sign in to: the same card while the app opens, so the page
    // doesn't flash blank.
    return (
      <LoginShell>
        <div role="status" className="login-status">Signing you in…</div>
      </LoginShell>
    );
  }

  if (sso) {
    return (
      <LoginShell>
        {sso.checking && !error ? (
          <div role="status" className="login-status">Signing you in…</div>
        ) : (
          <>
            <div role="alert" className="login-error">{error ?? sso.message}</div>
            <Button block style={{ marginTop: 18 }} onClick={() => window.location.reload()}>
              Try again
            </Button>
          </>
        )}
      </LoginShell>
    );
  }

  return (
    <LoginShell onSubmit={submit}>
      {googleId && (
        <>
          {/* 316px = the card's 380px less its 32px padding on each side (Google sizes the button in pixels). */}
          <div ref={googleBox} className="login-google" />
          <div className="login-divider">
            <span />
            or sign in with email
            <span />
          </div>
        </>
      )}

      <label htmlFor="login-email" className="login-label">Email</label>
      <Input
        id="login-email"
        type="email"
        autoComplete="username"
        autoFocus
        required
        value={email}
        invalid={Boolean(error)}
        aria-describedby={error ? "login-error" : undefined}
        onChange={(e) => setEmail(e.target.value)}
      />

      <label htmlFor="login-password" className="login-label login-label--next">Password</label>
      <Input
        id="login-password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        invalid={Boolean(error)}
        aria-describedby={error ? "login-error" : undefined}
        onChange={(e) => setPassword(e.target.value)}
      />

      {waking && !error && (
        <div role="status" className="login-note">
          The server was asleep and is starting up. This can take up to a minute. We&apos;ll sign you in when
          it&apos;s ready.
        </div>
      )}
      {error && (
        <div role="alert" id="login-error" className="login-error">
          {error}
        </div>
      )}

      <Button type="submit" block disabled={busy || !email || !password} style={{ marginTop: 22 }}>
        {waking ? "Starting the server…" : busy ? "Signing in…" : "Sign in"}
      </Button>
    </LoginShell>
  );
}

/** The centred card every sign-in state sits in: brand, then what this is. */
function LoginShell({ children, onSubmit }: { children: React.ReactNode; onSubmit?: (e: React.FormEvent) => void }) {
  const inner = (
    <>
      <div className="login-brand">
        {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
        <img src="/bayut-icon.svg" alt="" className="login-logo" />
        <span className="login-word">bayut</span>
        <span className="login-name">Valuations</span>
      </div>
      <p className="login-tagline">Property valuations for bank instructions</p>
      {children}
    </>
  );
  return (
    <main className="login-shell">
      {onSubmit ? (
        <form onSubmit={onSubmit} className="card login-card">{inner}</form>
      ) : (
        <div className="card login-card">{inner}</div>
      )}
    </main>
  );
}
