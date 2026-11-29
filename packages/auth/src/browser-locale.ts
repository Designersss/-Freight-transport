import { profileLocaleInput } from "./contracts.js";

// Called only after login succeeds. Preference failures must not invalidate
// an authenticated session or overwrite the existing browser preference.
export async function readAccountLocale(): Promise<"ru" | "en" | null> {
  try {
    const response = await fetch("/api/auth/profile/locale", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const value = profileLocaleInput.safeParse(await response.json());
    return value.success ? value.data.locale : null;
  } catch {
    return null;
  }
}
