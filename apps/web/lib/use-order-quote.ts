"use client";

import { orderQuoteInput, orderQuoteOutput } from "@freight/auth/contracts";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { buildOrderQuote, type OrderFormValues } from "./order-form-values";
import { requestOrder } from "./order-request";

type QuoteState =
  | { kind: "calculated"; quote: z.infer<typeof orderQuoteOutput> }
  | { kind: "invalid" | "limited" | "unavailable" };

export function useOrderQuote(values: OrderFormValues, enabled: boolean) {
  const parsed = buildOrderQuote(values);
  const key = enabled && parsed.success ? JSON.stringify(parsed.data) : null;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    attempt: number;
    state: QuoteState;
  } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const publish = (state: QuoteState) => {
      if (!controller.signal.aborted) setResult({ key, attempt, state });
    };
    async function calculate() {
      try {
        const input = orderQuoteInput.parse(JSON.parse(key ?? ""));
        const response = await requestOrder(
          { action: "quote", input },
          controller.signal,
        );
        if (!response.ok) {
          publish({
            kind:
              response.status === 400
                ? "invalid"
                : response.status === 429
                  ? "limited"
                  : "unavailable",
          });
          return;
        }
        const quote = orderQuoteOutput.parse(await response.json());
        if (quote.lineTotalsRub.length !== input.lines.length) {
          throw new Error("Unexpected quote position count");
        }
        publish({ kind: "calculated", quote });
      } catch {
        publish({ kind: "unavailable" });
      }
    }
    const timer = setTimeout(() => {
      void calculate();
    }, 1000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, attempt]);

  const current =
    result?.key === key && result.attempt === attempt ? result.state : null;
  const state = !key
    ? ({ kind: "incomplete" } as const)
    : (current ?? ({ kind: "pending" } as const));

  return { state, retry: () => setAttempt((value) => value + 1) };
}
