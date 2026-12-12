// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent, act, screen } from "@testing-library/react";
import React from "react";

/**
 * GA4 switch coverage for src/components/LanguageSwitcher.tsx.
 *
 * The language switcher is the marketing site's one interactive surface that
 * navigates the reader across the locale dimension: every option click in
 * handleLanguageChange does a router.replace(pathname, { locale }) navigation
 * to the same page in another of the site's ten locales. Until this event,
 * that click had no GA4 signal at all — locale switching could only be
 * inferred from per-locale-prefix page_view counts, which cannot distinguish
 * a deliberate switch from a deep link shared into a locale, and the
 * switcher's no-op arm (clicking the already-selected locale row) was
 * entirely invisible.
 *
 * These tests pin the bounded language_switch contract: one event per option
 * click, to_locale drawn from the fixed Locale union in src/i18n/settings.ts,
 * action from the fixed two-value set (locale_selected |
 * same_locale_dismissed), and never the pathname the router navigates to (a
 * pathname label would grow a label per page).
 */

const replaceMock = vi.fn();
const pathnameMock = "/docs/some/page";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: replaceMock }),
  usePathname: () => pathnameMock,
}));

// Mocked at the module boundary so the click tests below can assert the
// bounded language_switch event without a GA4 script ever loading
// (mirroring the VersionSelector/DocsSourceActions gtagEvent mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

import LanguageSwitcher, {
  LanguageSwitcherMinimal,
} from "@/components/LanguageSwitcher";

beforeEach(() => {
  replaceMock.mockClear();
  gtagEventMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function openAndClickOption(localeName: string) {
  fireEvent.click(screen.getByRole("button", { name: /Current language/ }));
  const option = screen
    .getAllByRole("option")
    .find(el => el.textContent?.includes(localeName))!;
  expect(option).toBeTruthy();
  await act(async () => {
    fireEvent.click(option);
    // handleLanguageChange awaits a 150ms timeout before router.replace.
    await vi.advanceTimersByTimeAsync(200);
  });
}

describe("LanguageSwitcher — language_switch GA4 event", () => {
  it("fires once with to_locale=ja and action=locale_selected when a different locale is picked", async () => {
    vi.useFakeTimers();
    render(<LanguageSwitcher />);
    await openAndClickOption("日本語");

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("language_switch", {
      to_locale: "ja",
      action: "locale_selected",
    });
    // The navigation itself is unchanged.
    expect(replaceMock).toHaveBeenCalledTimes(1);
  });

  it("fires with action=same_locale_dismissed when the already-current locale row is clicked", async () => {
    vi.useFakeTimers();
    render(<LanguageSwitcher />);
    // English is the mocked current locale; clicking its own row takes the
    // early-return arm, which navigates nowhere but still records the
    // click.
    await openAndClickOption("English");

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("language_switch", {
      to_locale: "en",
      action: "same_locale_dismissed",
    });
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("records the click before the transition delay, so a navigation that throws still counts", async () => {
    vi.useFakeTimers();
    replaceMock.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const consoleErrSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    render(<LanguageSwitcher />);
    await openAndClickOption("Français");

    // The event fired even though router.replace threw inside the same
    // handler: the click is the signal, not the navigation's success.
    expect(gtagEventMock).toHaveBeenCalledWith("language_switch", {
      to_locale: "fr",
      action: "locale_selected",
    });
    expect(consoleErrSpy).toHaveBeenCalled();
    consoleErrSpy.mockRestore();
  });

  it("pins the closed vocabulary across every reachable interaction", async () => {
    vi.useFakeTimers();
    render(<LanguageSwitcher />);

    // Click every locale row once (including the current one), reopening
    // the dropdown between clicks since each click closes it. All ten
    // locales must stay inside the fixed Locale union.
    for (const name of [
      "English",
      "हिन्दी",
      "日本語",
      "Español",
      "Deutsch",
      "Français",
      "Italiano",
      "简体中文",
      "繁體中文",
      "Português",
    ]) {
      await openAndClickOption(name);
    }

    expect(gtagEventMock).toHaveBeenCalledTimes(10);
    const ALLOWED_ACTIONS = ["locale_selected", "same_locale_dismissed"];
    const ALLOWED_LOCALES = [
      "en",
      "hi",
      "ja",
      "es",
      "de",
      "fr",
      "it",
      "SC",
      "zh-TW",
      "pt",
    ];
    for (const call of gtagEventMock.mock.calls) {
      expect(call[0]).toBe("language_switch");
      const payload = call[1] as { to_locale: string; action: string };
      expect(ALLOWED_LOCALES).toContain(payload.to_locale);
      expect(ALLOWED_ACTIONS).toContain(payload.action);
    }
  });

  it("carries only the two bounded labels — never the pathname or a URL", async () => {
    vi.useFakeTimers();
    render(<LanguageSwitcher />);
    await openAndClickOption("日本語");

    const [eventName, payload] = gtagEventMock.mock.calls[0];
    expect(eventName).toBe("language_switch");
    expect(Object.keys(payload as Record<string, unknown>).sort()).toEqual([
      "action",
      "to_locale",
    ]);
    const serialised = JSON.stringify(gtagEventMock.mock.calls);
    expect(serialised).not.toContain("/docs/some/page");
    expect(serialised).not.toContain("kubestellar.io");
    expect(serialised).not.toContain("http");
  });

  it("fires in the minimal variant too (the compact trigger surface)", async () => {
    vi.useFakeTimers();
    render(<LanguageSwitcherMinimal />);
    fireEvent.click(screen.getByRole("button", { name: /Current language/ }));
    const option = screen
      .getAllByRole("option")
      .find(el => el.getAttribute("aria-selected") === "false")!;
    await act(async () => {
      fireEvent.click(option);
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("language_switch", {
      to_locale: expect.any(String),
      action: "locale_selected",
    });
  });

  it("stays silent on render and on dropdown open: no event fires until a locale row is clicked", () => {
    vi.useFakeTimers();
    render(<LanguageSwitcher />);
    expect(gtagEventMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Current language/ }));
    expect(screen.queryByRole("listbox")).not.toBeNull();
    expect(gtagEventMock).not.toHaveBeenCalled();
  });
});
