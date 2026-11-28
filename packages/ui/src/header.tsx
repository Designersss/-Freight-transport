"use client";

import { type Locale, locales } from "@freight/i18n";
import { Moon, Sun } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "./components/button";
import { Link, usePathname, useRouter } from "./navigation";
import { type Theme, themeCookie, toggleTheme } from "./theme";

interface HeaderProps {
  locale: Locale;
  initialTheme: Theme;
  showBrand?: boolean;
  saveLocale?: (locale: Locale) => Promise<boolean>;
}

export function Header({
  locale,
  initialTheme,
  showBrand = true,
  saveLocale,
}: HeaderProps) {
  const t = useTranslations("common");
  const [theme, setTheme] = useState(initialTheme);
  const [savingLocale, setSavingLocale] = useState(false);
  const [localeError, setLocaleError] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = Object.fromEntries(
    Array.from(new Set(searchParams.keys()), (key) => [
      key,
      searchParams.getAll(key),
    ]),
  );

  async function changeLocale(language: Locale) {
    if (!saveLocale || savingLocale || language === locale) return;
    setSavingLocale(true);
    setLocaleError(false);
    try {
      if (!(await saveLocale(language))) {
        setLocaleError(true);
        return;
      }
      router.replace({ pathname, query }, { locale: language });
      router.refresh();
    } catch {
      setLocaleError(true);
    } finally {
      setSavingLocale(false);
    }
  }

  function changeTheme() {
    const next = toggleTheme(theme);
    document.documentElement.dataset.theme = next;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    // biome-ignore lint/suspicious/noDocumentCookie: one non-sensitive preference, compatible with browsers without Cookie Store API.
    document.cookie = `${themeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    setTheme(next);
  }

  return (
    <header className="movaro-header">
      {showBrand ? (
        <Link className="movaro-wordmark" href="/">
          MOVARO
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      <div className="movaro-controls">
        <nav aria-label={t("language")} className="movaro-language">
          {locales.map((language) => (
            <Link
              aria-current={language === locale ? "page" : undefined}
              href={{ pathname, query }}
              key={language}
              lang={language}
              locale={language}
              aria-disabled={savingLocale || undefined}
              onClick={(event) => {
                if (!saveLocale) return;
                event.preventDefault();
                void changeLocale(language);
              }}
            >
              {language.toUpperCase()}
            </Link>
          ))}
        </nav>
        {localeError && (
          <span role="alert" className="text-xs text-destructive">
            {t("languageSaveFailed")}
          </span>
        )}
        <Button
          aria-label={t("theme")}
          aria-pressed={theme === "light"}
          variant="outline"
          size="icon"
          onClick={changeTheme}
          type="button"
        >
          {theme === "dark" ? (
            <Moon aria-hidden="true" size={16} />
          ) : (
            <Sun aria-hidden="true" size={16} />
          )}
        </Button>
      </div>
    </header>
  );
}
