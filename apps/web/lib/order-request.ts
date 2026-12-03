import { type OrderCommand, orderCommandInput } from "@freight/auth/contracts";

export function requestOrder(command: OrderCommand, signal?: AbortSignal) {
  return fetch("/api/auth/orders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(25000)])
      : AbortSignal.timeout(25000),
    body: JSON.stringify(orderCommandInput.parse(command)),
  });
}
