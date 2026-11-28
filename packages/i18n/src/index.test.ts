import { describe, expect, it } from "vitest";
import {
  defaultLocale,
  getAuthMessage,
  isLocale,
  locales,
  messages,
} from "./index";

describe("locales", () => {
  it("accepts only supported locale codes", () => {
    expect(locales.every(isLocale)).toBe(true);
    expect(isLocale("de")).toBe(false);
    expect(isLocale("RU")).toBe(false);
    expect(defaultLocale).toBe("ru");
  });

  it("translates stored auth feedback in the current locale", () => {
    expect(getAuthMessage("ru", "invalidPassword")).toBe(
      "Проверьте длину пароля.",
    );
    expect(getAuthMessage("en", "invalidPassword")).toBe(
      "Check your password length.",
    );
    expect(getAuthMessage("en", undefined)).toBeUndefined();
    expect(getAuthMessage("en", "constructor")).toBeUndefined();
    expect(getAuthMessage("ru", "roles")).toBeUndefined();
    expect(getAuthMessage("en", "roles")).toBeUndefined();
  });

  it("provides the same message keys in both locales", () => {
    expect(Object.keys(messages.ru)).toEqual(Object.keys(messages.en));
    expect(Object.keys(messages.ru.auth)).toEqual(
      Object.keys(messages.en.auth),
    );
    expect(Object.keys(messages.ru.common)).toEqual(
      Object.keys(messages.en.common),
    );
    expect(Object.keys(messages.ru.web)).toEqual(Object.keys(messages.en.web));
    expect(Object.keys(messages.ru.admin)).toEqual(
      Object.keys(messages.en.admin),
    );
  });
});
