// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import React from "react";

/**
 * GA4 click coverage for src/components/master-page/HeroSection.tsx
 * (issue #7907).
 *
 * HeroSection renders the homepage's above-the-fold install-funnel entry:
 * the install-command copy button, the "Open Console" external link, and
 * the "Read Docs" link. Until #7907 every click on these left the site
 * unmeasured while the funnel's downstream legs (the marketplace funnel,
 * docs search, the contact form) all carried events.
 *
 * These tests pin the bounded console_cta_click contract: one event per
 * control click, target_kind drawn from the fixed three-value set, and
 * never the raw href, clipboard payload, or resolved URL.
 */

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => `t.${key}`,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/index", () => ({
  StarField: () => React.createElement("div", { "data-testid": "starfield" }),
  GridLines: () => React.createElement("div", { "data-testid": "gridlines" }),
  GlobeAnimation: () => React.createElement("div", { "data-testid": "globe" }),
}));
vi.mock("../components/index", () => ({
  StarField: () => React.createElement("div", { "data-testid": "starfield" }),
  GridLines: () => React.createElement("div", { "data-testid": "gridlines" }),
  GlobeAnimation: () => React.createElement("div", { "data-testid": "globe" }),
}));

// Mocked at the module boundary so the click tests below can assert the
// bounded console_cta_click event without a GA4 script ever loading
// (mirroring the DocsSourceActions/VersionSelector gtagEvent mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

class NoopIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  root = null;
  rootMargin = "";
  thresholds: number[] = [];
}

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    NoopIntersectionObserver as unknown as typeof IntersectionObserver
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  gtagEventMock.mockClear();
});

async function renderHero() {
  const { default: HeroSection } =
    await import("@/components/master-page/HeroSection");
  return render(<HeroSection />);
}

describe("HeroSection — console_cta_click GA4 event", () => {
  it("fires once with target_kind=copy_install_command when the copy button is clicked", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { container } = await renderHero();
    const button = container.querySelector("button");
    expect(button).not.toBeNull();

    await act(async () => {
      fireEvent.click(button!);
      await Promise.resolve();
    });

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("console_cta_click", {
      target_kind: "copy_install_command",
    });
  });

  it("still fires when the clipboard write rejects (the click itself is the signal)", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { container } = await renderHero();
    const button = container.querySelector("button");

    await act(async () => {
      fireEvent.click(button!);
      await Promise.resolve();
    });

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("console_cta_click", {
      target_kind: "copy_install_command",
    });
    consoleError.mockRestore();
  });

  it("fires once with target_kind=open_console when the Open Console link is clicked", async () => {
    const { getByText } = await renderHero();
    fireEvent.click(getByText("t.buttonInstall"));
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("console_cta_click", {
      target_kind: "open_console",
    });
  });

  it("fires once with target_kind=read_docs when the Read Docs link is clicked", async () => {
    const { getByText } = await renderHero();
    fireEvent.click(getByText("t.buttonDocs"));
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("console_cta_click", {
      target_kind: "read_docs",
    });
  });

  it("emits no event on render (mount is silent; only clicks count)", async () => {
    await renderHero();
    expect(gtagEventMock).not.toHaveBeenCalled();
  });

  it("vocabulary lock: every emitted target_kind stays inside the closed three-value set", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { container, getByText } = await renderHero();
    const button = container.querySelector("button");

    await act(async () => {
      fireEvent.click(button!);
      await Promise.resolve();
    });
    fireEvent.click(getByText("t.buttonInstall"));
    fireEvent.click(getByText("t.buttonDocs"));

    expect(gtagEventMock).toHaveBeenCalledTimes(3);
    const kinds = gtagEventMock.mock.calls.map(
      call => (call[1] as { target_kind: string }).target_kind
    );
    const closedSet = [
      "copy_install_command",
      "open_console",
      "read_docs",
    ] as const;
    for (const kind of kinds) {
      expect(closedSet).toContain(kind);
    }
    // The bounded two-label payload: exactly target_kind, nothing else —
    // no href, no clipboard text, no locale, no pathname.
    for (const call of gtagEventMock.mock.calls) {
      expect(call[0]).toBe("console_cta_click");
      expect(Object.keys(call[1] as Record<string, unknown>)).toEqual([
        "target_kind",
      ]);
    }
  });

  it("payload no-leak: the copy event never carries the command text or URL", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { container } = await renderHero();
    const button = container.querySelector("button");

    await act(async () => {
      fireEvent.click(button!);
      await Promise.resolve();
    });

    const payload = JSON.stringify(gtagEventMock.mock.calls[0][1]);
    expect(payload).not.toContain("raw.githubusercontent.com");
    expect(payload).not.toContain("start.sh");
    expect(payload).not.toContain("console.kubestellar.io");
    expect(payload).not.toContain("/docs/console/readme");
  });
});
