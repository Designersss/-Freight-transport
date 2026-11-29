"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

function clearFragment() {
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname,
  );
}

// A route refresh may restore the App Router's original fragment.
// Remove only the already captured fragment after a React commit, without
// a navigation, a second proof read or a reset of the current form.
export function useProofFragment(active = true) {
  const captured = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (captured.current && window.location.hash === captured.current)
      clearFragment();
    if (!active) captured.current = null;
  });

  return useCallback(() => {
    if (captured.current !== null) return null;
    const hash = window.location.hash;
    captured.current = hash;
    if (hash) clearFragment();
    return hash;
  }, []);
}
