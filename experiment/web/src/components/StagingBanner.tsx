"use client";

import { useSyncExternalStore } from "react";

// A strip across the top on staging.bayutaxia.com (or any "staging." host), so
// nobody mistakes the test copy for the live app. Decided in the browser from
// the address, so the same build serves both sites.
export function StagingBanner() {
  // The address never changes while the page is open: nothing to subscribe to.
  // On the server it's false, so the strip only appears once in the browser.
  const staging = useSyncExternalStore(
    () => () => {},
    () => window.location.hostname.startsWith("staging."),
    () => false,
  );
  if (!staging) return null;
  return (
    <div
      role="status"
      style={{
        position: "sticky", top: 0, zIndex: 1000, padding: "4px 16px", textAlign: "center",
        fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", background: "#f5a623", color: "#1a1a1a",
      }}
    >
      STAGING · test copy, not the live app · emails go to the test inbox
    </div>
  );
}
