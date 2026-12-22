import { useEffect, useRef } from "react";

const REFRESH_MS = 60_000;

/**
 * Calls `refresh` every minute and when the tab is shown again, but only while the tab is visible
 * and no dialog is open, so data never changes under someone filling in a form.
 */
export function useVisibleRefresh(refresh: () => void, enabled: boolean): void {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      latest.current();
    };
    const timer = window.setInterval(run, REFRESH_MS);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [enabled]);
}
