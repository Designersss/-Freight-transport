import { type Locale, messages } from "@freight/i18n";
import { FieldStatus } from "@freight/ui";

export function UsernameAvailability({
  locale,
  status,
  error,
}: {
  locale: Locale;
  status: "available" | "taken" | "error" | "checking" | "invalid";
  error: string | undefined;
}) {
  const t = messages[locale].auth;
  return (
    <FieldStatus
      id="username-status"
      tone={
        error || status === "taken" || status === "error"
          ? "error"
          : status === "available"
            ? "success"
            : "neutral"
      }
    >
      {error
        ? ""
        : status === "available"
          ? t.usernameAvailable
          : status === "taken"
            ? t.usernameTaken
            : status === "error"
              ? t.usernameUnavailable
              : status === "checking"
                ? t.usernameChecking
                : ""}
    </FieldStatus>
  );
}
