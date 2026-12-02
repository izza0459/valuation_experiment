import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether the window is wider than 1100px, where the lead panel sits beside
 * the form and can be hidden. The breakpoint matches vp.css and the rail-fit
 * code in JobDetailClient. Before the query is known (server render) it
 * reports false, so the panel shows.
 */
const DESKTOP = "(min-width: 1101px)";

export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(DESKTOP);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(DESKTOP).matches,
    () => false,
  );
}

const KEY = "axia:lead-panel-hidden";
const EVENT = "axia:lead-panel-change";
let memory = false;

function read(): boolean {
  try {
    const v = window.localStorage.getItem(KEY);
    if (v !== null) return v === "1";
  } catch { /* storage blocked */ }
  return memory;
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb); // other tabs
  window.addEventListener(EVENT, cb); // this tab
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}

/**
 * Whether the lead panel is hidden: one choice per browser, for every lead,
 * shown by default. Falls back to this session's memory if storage is blocked.
 */
export function useLeadPanelHidden(): [boolean, (hidden: boolean) => void] {
  const hidden = useSyncExternalStore(subscribe, read, () => false);
  const setHidden = useCallback((next: boolean) => {
    memory = next;
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch { /* private mode: kept for this session only */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [hidden, setHidden];
}
