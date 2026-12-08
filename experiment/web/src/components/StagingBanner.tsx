"use client";

import { useSyncExternalStore } from "react";

/** On staging: a "staging." address, or the live address switched to the
 * staging copy by the axia_env cookie (deploy/README.md). */
function stagingMode(): "host" | "switch" | null {
  if (window.location.hostname.startsWith("staging.")) return "host";
  return document.cookie.split("; ").includes("axia_env=staging") ? "switch" : null;
}

// A strip across the top on staging, so nobody mistakes the test copy for the
// live app. Decided in the browser, so the same build serves both.
export function StagingBanner() {
  // Fixed while the page is open (switching reloads it): nothing to subscribe to.
  // On the server it's null, so the strip only appears once in the browser.
  const mode = useSyncExternalStore(() => () => {}, stagingMode, () => null);
  if (!mode) return null;
  return (
    <div
      role="status"
      style={{
        position: "sticky", top: 0, zIndex: 1000, padding: "4px 16px", textAlign: "center",
        fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", background: "#f5a623", color: "#1a1a1a",
      }}
    >
      STAGING · test copy, not the live app · keeps the 5 newest jobs · emails go to the test inbox
      {mode === "switch" && (
        <>
          {" · "}
          {/* A full page load: Caddy clears the cookie and sends back to the live app. */}
          <a href="/__staging/off" style={{ color: "inherit", textDecoration: "underline" }}>Back to live</a>
        </>
      )}
    </div>
  );
}
