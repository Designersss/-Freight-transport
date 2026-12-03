"use client";

import { type Locale, locales } from "@freight/i18n";
import { writeLocaleCookie } from "@freight/i18n/routing";
import { Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState, useTransition } from "react";
import { BrandLogo } from "./components/brand-logo";
import { Button } from "./components/button";
import { GuardedLink as Link } from "./components/navigation-guard";
import { cn } from "./lib/utils";
import { parseTheme, type Theme, themeCookie, toggleTheme } from "./theme";

interface HeaderProps {
  locale: Locale;
  initialTheme: Theme;
  showBrand?: boolean;
  centeredBrand?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  saveLocale?: (locale: Locale) => Promise<boolean>;
}

function useAppearance(
  locale: Locale,
  initialTheme: Theme,
  saveLocale?: (locale: Locale) => Promise<boolean>,
) {
  const router = useRouter();
  const [refreshingLocale, startTransition] = useTransition();
  const [theme, setTheme] = useState(initialTheme);
  const [savingLocale, setSavingLocale] = useState(false);
  const [localeError, setLocaleError] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(parseTheme(root.dataset.theme));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  async function changeLocale(language: Locale) {
    if (savingLocale || refreshingLocale || language === locale) return;
    setSavingLocale(true);
    setLocaleError(false);
    try {
      if (saveLocale && !(await saveLocale(language))) {
        setLocaleError(true);
        return;
      }
      writeLocaleCookie(language);
      startTransition(() => router.refresh());
    } catch {
      setLocaleError(true);
    } finally {
      setSavingLocale(false);
    }
  }

  function changeTheme(next = toggleTheme(theme)) {
    document.documentElement.dataset.theme = next;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    // biome-ignore lint/suspicious/noDocumentCookie: one non-sensitive preference, compatible with browsers without Cookie Store API.
    document.cookie = `${themeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    setTheme(next);
  }

  return {
    theme,
    changeTheme,
    changeLocale,
    localeError,
    savingLocale,
    refreshingLocale,
  };
}

export function AppearanceSettings({
  locale,
  saveLocale,
}: {
  locale: Locale;
  saveLocale: (locale: Locale) => Promise<boolean>;
}) {
  const t = useTranslations("common");
  const {
    theme,
    changeTheme,
    changeLocale,
    localeError,
    savingLocale,
    refreshingLocale,
  } = useAppearance(locale, "dark", saveLocale);
  return (
    <section
      aria-labelledby="appearance-settings-title"
      className="flex flex-col gap-4"
    >
      <h2 id="appearance-settings-title" className="font-semibold">
        {t("appearance")}
      </h2>
      <fieldset
        className="flex flex-wrap gap-2"
        aria-busy={savingLocale || refreshingLocale}
      >
        <legend className="mb-2 font-medium">{t("language")}</legend>
        {locales.map((language) => (
          <Button
            key={language}
            lang={language}
            aria-pressed={language === locale}
            disabled={savingLocale || refreshingLocale}
            variant={language === locale ? "secondary" : "outline"}
            onClick={() => void changeLocale(language)}
          >
            {language === "ru" ? "Русский" : "English"}
          </Button>
        ))}
      </fieldset>
      {localeError && (
        <p role="alert" className="text-destructive">
          {t("languageSaveFailed")}
        </p>
      )}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2 font-medium">{t("appearance")}</legend>
        <Button
          aria-pressed={theme === "dark"}
          variant={theme === "dark" ? "secondary" : "outline"}
          onClick={() => changeTheme("dark")}
        >
          <Moon aria-hidden="true" size={16} />
          {t("darkAppearance")}
        </Button>
        <Button
          aria-pressed={theme === "light"}
          variant={theme === "light" ? "secondary" : "outline"}
          onClick={() => changeTheme("light")}
        >
          <Sun aria-hidden="true" size={16} />
          {t("lightAppearance")}
        </Button>
      </fieldset>
    </section>
  );
}

export function Header({
  locale,
  initialTheme,
  showBrand = true,
  centeredBrand = false,
  leading,
  trailing,
  saveLocale,
}: HeaderProps) {
  const t = useTranslations("common");
  const {
    theme,
    changeTheme,
    changeLocale,
    localeError,
    savingLocale,
    refreshingLocale,
  } = useAppearance(locale, initialTheme, saveLocale);

  return (
    <header
      className={cn(
        "movaro-header",
        centeredBrand && "movaro-workspace-header",
      )}
    >
      {showBrand ? (
        <Link aria-label="Orvano" className="movaro-wordmark" href="/">
          <BrandLogo />
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      {centeredBrand && (
        <div className="movaro-workspace-header-leading">{leading}</div>
      )}
      <div className="movaro-controls">
        <fieldset
          className="movaro-language"
          aria-busy={savingLocale || refreshingLocale}
        >
          <legend className="sr-only">{t("language")}</legend>
          {locales.map((language) => (
            <Button
              key={language}
              lang={language}
              aria-pressed={language === locale}
              disabled={savingLocale || refreshingLocale}
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => void changeLocale(language)}
            >
              {language.toUpperCase()}
            </Button>
          ))}
        </fieldset>
        {localeError && (
          <span
            role="alert"
            className="movaro-header-error text-xs text-destructive"
          >
            {t("languageSaveFailed")}
          </span>
        )}
        <div className="movaro-header-actions">
          <Button
            aria-label={t("theme")}
            aria-pressed={theme === "light"}
            variant="outline"
            size="icon"
            onClick={() => changeTheme()}
            type="button"
          >
            {theme === "dark" ? (
              <Moon aria-hidden="true" size={16} />
            ) : (
              <Sun aria-hidden="true" size={16} />
            )}
          </Button>
          {trailing}
        </div>
      </div>
    </header>
  );
}
