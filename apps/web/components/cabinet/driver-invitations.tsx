"use client";

import {
  fleetInvitationCreatedOutput,
  type fleetInvitationListOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";

const revokedOutput = z.strictObject({ outcome: z.literal("revoked") });

export function DriverInvitations({
  locale,
  page,
  offset,
  now,
}: {
  locale: Locale;
  page: z.infer<typeof fleetInvitationListOutput>;
  offset: number;
  now: number;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const revokeTrigger = useRef<HTMLButtonElement | null>(null);
  const blocked = page.companyStatus === "BLOCKED";
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeZone: "UTC" },
  );

  async function mutate(invitationId?: string) {
    if (busy.current || blocked) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet(
        invitationId
          ? { action: "invitation-revoke", invitationId }
          : { action: "invitation-create" },
      );
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(response.status === 429 ? auth.limited : t.driverInviteFailed);
        router.refresh();
        return;
      }
      const raw: unknown = await response.json();
      if (invitationId) {
        revokedOutput.parse(raw);
        setRevokeId(null);
      } else {
        const created = fleetInvitationCreatedOutput.parse(raw);
        const url = new URL("/join-company", window.location.origin);
        url.hash = created.token;
        setLink(url.toString());
        setCopyStatus("");
      }
      router.refresh();
    } catch {
      setError(t.driverInviteFailed);
      router.refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus(t.driverInviteCopied);
    } catch {
      setCopyStatus(t.driverInviteCopyFailed);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">{t.driverInviteHint}</p>
        <Button
          disabled={pending || blocked || !!link}
          onClick={() => void mutate()}
        >
          {pending ? auth.submitting : t.driverInviteCreate}
        </Button>
      </div>
      {blocked && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      {error && !revokeId && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {link && (
        <Card className="min-w-0 border-0">
          <CardContent className="flex min-w-0 flex-col gap-4">
            <h2 className="font-semibold">{t.driverInviteCreated}</h2>
            <p className="text-muted-foreground">{t.driverInviteKeep}</p>
            <Field>
              <FieldLabel htmlFor="driver-invite-link">
                {t.driverInviteLink}
              </FieldLabel>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="driver-invite-link"
                  className="min-w-0 flex-1"
                  value={link}
                  readOnly
                  autoComplete="off"
                />
                <Button variant="outline" onClick={() => void copy()}>
                  {t.driverInviteCopy}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setLink("");
                    setCopyStatus("");
                  }}
                >
                  {messages[locale].common.close}
                </Button>
              </div>
            </Field>
            {copyStatus && <p role="status">{copyStatus}</p>}
          </CardContent>
        </Card>
      )}
      {page.items.length === 0 ? (
        <p className="movaro-workspace-empty text-muted-foreground">
          {t.driverInviteEmpty}
        </p>
      ) : (
        <Table className="movaro-workspace-flat-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t.driverInviteCreatedAt}</TableHead>
              <TableHead>{t.driverInviteExpires}</TableHead>
              <TableHead>{t.driverStatus}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((item) => {
              const expired = Date.parse(item.expiresAt) <= now;
              const active = !item.acceptedAt && !item.revokedAt && !expired;
              const status = item.acceptedAt
                ? t.driverInviteAccepted
                : item.revokedAt
                  ? t.driverInviteRevoked
                  : expired
                    ? t.driverInviteExpired
                    : t.driverInvitePending;
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    {formatter.format(new Date(item.createdAt))}
                  </TableCell>
                  <TableCell>
                    {formatter.format(new Date(item.expiresAt))}
                  </TableCell>
                  <TableCell>
                    <Badge variant={active ? "secondary" : "outline"}>
                      {status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {active && (
                      <Button
                        variant="ghost"
                        disabled={pending || blocked || !!link}
                        onClick={(event) => {
                          revokeTrigger.current = event.currentTarget;
                          setError("");
                          setRevokeId(item.id);
                        }}
                      >
                        {t.driverInviteRevoke}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Dialog
        open={revokeId !== null}
        onOpenChange={(open) => {
          if (!open && !busy.current) setRevokeId(null);
        }}
      >
        <DialogContent
          closeLabel={messages[locale].common.close}
          closeDisabled={pending}
          onCloseAutoFocus={(event) => {
            if (revokeTrigger.current?.isConnected) {
              event.preventDefault();
              revokeTrigger.current.focus();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (busy.current) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (busy.current) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.driverInviteRevokeTitle}</DialogTitle>
            <DialogDescription>{t.driverInviteRevokeHint}</DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setRevokeId(null)}
            >
              {auth.cancelAction}
            </Button>
            <Button
              variant="destructive"
              disabled={pending || blocked || !revokeId}
              onClick={() => {
                if (revokeId) void mutate(revokeId);
              }}
            >
              {pending ? auth.submitting : t.driverInviteRevoke}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {(offset > 0 || page.hasMore) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {t.driverPage} {offset / 50 + 1}
          </span>
          <div className="flex flex-wrap gap-2">
            {offset > 0 && (
              <Button asChild variant="outline">
                <Link
                  href={`/drivers/invitations?offset=${offset - 50}`}
                  prefetch={false}
                >
                  {t.driverPrevious}
                </Link>
              </Button>
            )}
            {page.hasMore && offset < 10000 && (
              <Button asChild variant="outline">
                <Link
                  href={`/drivers/invitations?offset=${offset + 50}`}
                  prefetch={false}
                >
                  {t.driverNext}
                </Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
