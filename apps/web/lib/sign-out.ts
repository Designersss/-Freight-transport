let inFlight: Promise<void> | undefined;

async function signOut() {
  const response = await fetch("/api/auth/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok && response.status !== 401) throw new Error("Logout failed");
}

// Both account surfaces share only the currently pending browser request.
export function requestSignOut() {
  if (!inFlight) {
    inFlight = signOut().finally(() => {
      inFlight = undefined;
    });
  }
  return inFlight;
}
