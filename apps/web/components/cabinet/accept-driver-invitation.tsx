"use client";

import {
  fleetCommandInput,
  fleetInvitationJoinedOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { useRef, useState } from "react";
import { requestFleet } from "../../lib/fleet-request";

export function AcceptDriverInvitation({ locale }: { locale: Locale }) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [joined, setJoined] = useState(false);

  async function accept() {
    if (busy.current || joined) return;
    const input = fleetCommandInput.safeParse({
      action: "invitation-accept",
      token: window.location.hash.slice(1),
    });
    if (!input.success) {
      setError(t.driverInviteJoinInvalid);
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet(input.data);
      if (!response.ok) {
        setError(
          response.status === 400
            ? t.driverInviteJoinInvalid
            : response.status === 409
              ? t.driverInviteJoinConflict
              : response.status === 401
                ? t.driverInviteGuest
                : response.status === 429
                  ? auth.limited
                  : t.driverInviteFailed,
        );
        return;
      }
      fleetInvitationJoinedOutput.parse(await response.json());
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
      setJoined(true);
    } catch {
      setError(t.driverInviteFailed);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Card className="max-w-xl border-0">
      <CardContent className="flex flex-col items-start gap-4">
        {joined ? (
          <>
            <p role="status">{t.driverInviteJoinDone}</p>
            <Button asChild>
              <Link href="/dashboard">{t.driverInviteDashboard}</Link>
            </Button>
          </>
        ) : (
          <>
            <p>{t.driverInviteJoinHint}</p>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button disabled={pending} onClick={() => void accept()}>
              {pending ? auth.submitting : t.driverInviteJoinAction}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
