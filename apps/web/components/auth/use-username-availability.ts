"use client";

import { usernameInput } from "@freight/auth/contracts";
import { useEffect, useState } from "react";
import { z } from "zod";

type Availability = {
  username: string;
  status: "available" | "taken" | "error";
};

const availabilityResponse = z.object({ available: z.boolean() });

export function useUsernameAvailability(username: string, enabled: boolean) {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const parsed = usernameInput.safeParse(username);
  const canonical = parsed.success ? parsed.data : null;

  useEffect(() => {
    if (!enabled || !canonical) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch("/api/auth/username", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          body: JSON.stringify({ action: "check", username: canonical }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Availability unavailable");
        const result = availabilityResponse.parse(await response.json());
        if (!controller.signal.aborted)
          setAvailability({
            username: canonical,
            status: result.available ? "available" : "taken",
          });
      } catch {
        if (!controller.signal.aborted)
          setAvailability({ username: canonical, status: "error" });
      }
    }, 350);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [enabled, canonical]);

  const status: Availability["status"] | "checking" | "invalid" =
    canonical && availability?.username === canonical
      ? availability.status
      : canonical
        ? "checking"
        : "invalid";
  return { status, setAvailability };
}
