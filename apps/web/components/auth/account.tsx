"use client";

import { publicProfile, publicSession } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  AppearanceSettings,
  Button,
  Card,
  CardContent,
  Skeleton,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { requestSignOut } from "../../lib/sign-out";
import { useCabinetActions } from "../cabinet/cabinet-shell";
import { PwaInstallSettings } from "../pwa-runtime";
import { saveProfileLocale } from "../web-header";
import { DeactivationSettings } from "./deactivation-settings";
import { EmailChangeSettings } from "./email-change-settings";
import { PasswordSettings } from "./password-settings";
import { ProfilePhotoSettings } from "./profile-photo-settings";
import { ProfileSettings } from "./profile-settings";
import { SessionSettings } from "./session-settings";
import { type AccountSection, SettingsFrame } from "./settings-frame";
import { TelegramSettings } from "./telegram-settings";
import { UsernameSettings } from "./username-settings";

export function Account({
  locale,
  section = "profile",
  telegramLinkError = false,
}: {
  locale: Locale;
  section?: Exclude<AccountSection, "company">;
  telegramLinkError?: boolean;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const cabinet = useCabinetActions();
  const endSession = cabinet?.endSession;
  const [session, setSession] = useState<z.infer<typeof publicSession> | null>(
    null,
  );
  const [profile, setProfile] = useState<z.infer<typeof publicProfile> | null>(
    null,
  );
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deactivated, setDeactivated] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    function sessionMissing() {
      setSession(null);
      setProfile(null);
      setProfileLoaded(false);
      endSession?.();
      router.replace("/login");
    }
    async function load() {
      try {
        const response = await fetch("/api/auth/get-session", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          sessionMissing();
          return;
        }
        if (!response.ok) throw new Error("Unavailable");
        const data: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (data === null) {
          sessionMissing();
          return;
        }
        const current = publicSession.parse(data);
        setSession(current);
        if (current.user.email !== null && !current.user.emailVerified) {
          endSession?.();
          throw new Error("Unverified email session");
        }
        const result = await fetch("/api/auth/profile", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (result.status === 401) {
          sessionMissing();
          return;
        }
        if (result.status === 403) endSession?.();
        if (!result.ok) throw new Error("Profile unavailable");
        const saved: unknown = await result.json();
        if (controller.signal.aborted) return;
        if (saved === null) endSession?.();
        setProfile(publicProfile.parse(saved));
        setProfileLoaded(true);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [endSession, router]);
  async function logout() {
    setBusy(true);
    setError(false);
    try {
      await requestSignOut();
      setSession(null);
      setProfile(null);
      setProfileLoaded(false);
      cabinet?.endSession();
      window.location.replace("/login");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const telegramOnly = session?.user.email === null;
  const canManagePhoto = Boolean(
    session?.user.email && session.user.emailVerified,
  );
  return (
    <SettingsFrame
      locale={locale}
      section={section}
      owner={profile?.role === "COMPANY_OWNER"}
    >
      <div className="movaro-account-settings min-w-0 max-w-3xl">
        {loading && <Skeleton className="h-20 w-full" />}
        {deactivated && <p role="status">{t.deactivationDone}</p>}
        {error && (
          <p role="alert" className="mb-4 text-destructive">
            {t.unavailable}
          </p>
        )}
        {session ? (
          <div className="movaro-account-sections flex flex-col gap-4">
            {profileLoaded &&
              profile &&
              (section === "profile" || section === "security") && (
                <Card>
                  <CardContent className="movaro-workspace-account">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-lg">
                        {profile.firstName} {profile.lastName}
                      </p>
                      <p className="break-words text-muted-foreground">
                        {session.user.email ?? t.telegramIdentity}
                      </p>
                      <p className="mt-1 text-sm">{t.roles[profile.role]}</p>
                    </div>
                  </CardContent>
                </Card>
              )}
            {section === "profile" &&
              profileLoaded &&
              profile &&
              canManagePhoto && (
                <ProfilePhotoSettings
                  key={session.user.id}
                  locale={locale}
                  firstName={profile.firstName}
                  lastName={profile.lastName}
                  {...(cabinet ? { onChanged: cabinet.refreshPhoto } : {})}
                />
              )}
            {profileLoaded &&
              profile &&
              (section === "profile" || section === "preferences") && (
                <ProfileSettings
                  key={session.user.id}
                  locale={locale}
                  profile={profile}
                  mode={section === "preferences" ? "preferences" : "personal"}
                  onSaved={(updated) => {
                    setProfile(updated);
                    if (cabinet) router.refresh();
                  }}
                />
              )}
            {section === "profile" && profileLoaded && profile && (
              <UsernameSettings locale={locale} />
            )}
            {profileLoaded && profile && section === "preferences" && (
              <>
                <AppearanceSettings
                  locale={locale}
                  saveLocale={saveProfileLocale}
                />
                <PwaInstallSettings locale={locale} />
              </>
            )}
            {profileLoaded && profile && section === "security" && (
              <>
                {session.user.email !== null && (
                  <EmailChangeSettings
                    key={session.user.email}
                    locale={locale}
                    currentEmail={session.user.email}
                  />
                )}
                {!telegramOnly && (
                  <PasswordSettings
                    locale={locale}
                    onChanged={() => router.refresh()}
                  />
                )}
                <DeactivationSettings
                  locale={locale}
                  onEnded={(success) => {
                    setSession(null);
                    setProfile(null);
                    setProfileLoaded(false);
                    setDeactivated(success);
                    cabinet?.endSession();
                    if (!success) router.replace("/login");
                  }}
                />
              </>
            )}
            {profileLoaded && profile && section === "telegram" && (
              <TelegramSettings
                locale={locale}
                callbackError={telegramLinkError}
              />
            )}
            {profileLoaded && profile && section === "sessions" && (
              <SessionSettings locale={locale} />
            )}
            <Button
              disabled={busy || loading}
              onClick={logout}
              variant="outline"
            >
              {t.logout}
            </Button>
          </div>
        ) : (
          !loading && (
            <Link className="text-primary hover:underline" href="/login">
              {t.backLogin}
            </Link>
          )
        )}
      </div>
    </SettingsFrame>
  );
}
