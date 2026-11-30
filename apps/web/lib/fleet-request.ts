import {
  type FleetCommand,
  fleetCommandInput,
} from "@freight/auth/contracts";

export function requestFleet(command: FleetCommand) {
  return fetch("/api/auth/fleet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(fleetCommandInput.parse(command)),
  });
}
