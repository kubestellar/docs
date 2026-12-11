// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import React from "react";

/**
 * GA4 copy coverage for src/app/[locale]/quick-installation/page.tsx's
 * CodeBlock component (issue #7907).
 *
 * The page renders eight CodeBlocks across its five install sections (the
 * start.sh one-liner twice, the OAuth .env, the env reference, and the four
 * alternative methods: Homebrew, Docker, Helm, deploy.sh). Until #7907 the
 * copy button in every block left the site unmeasured, so which install
 * method a visitor actually copied was invisible while the funnel's
 * downstream legs all carried events.
 *
 * These tests pin the bounded install_command_copy contract: one event per
 * copy click, method drawn from the fixed seven-value InstallMethod set,
 * and never the raw command text or clipboard payload.
 */

vi.mock("@/components/master-page/PageShell", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "page-shell" }, children),
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      ...rest
    }: {
      children?: React.ReactNode;
      [key: string]: unknown;
    }) => {
      const { initial, animate, exit, transition, ...domProps } =
        rest as Record<string, unknown>;
      void initial;
      void animate;
      void exit;
      void transition;
      return React.createElement("div", domProps, children);
    },
  },
}));

vi.mock("lucide-react", () => {
  const icon = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Terminal: icon("terminal"),
    CheckCircle2: icon("check-circle"),
    Copy: icon("copy"),
    ChevronRight: icon("chevron-right"),
    ChevronDown: icon("chevron-down"),
    ExternalLink: icon("external-link"),
    Info: icon("info"),
    Shield: icon("shield"),
    Settings: icon("settings"),
  };
});

// Mocked at the module boundary so the click tests below can assert the
// bounded install_command_copy event without a GA4 script ever loading
// (mirroring the HeroSection.gtag/DocsSourceActions.gtag mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  gtagEventMock.mockClear();
});

async function renderPage() {
  const { default: QuickInstallationPage } =
    await import("@/app/[locale]/quick-installation/page");
  return render(<QuickInstallationPage />);
}

// The closed InstallMethod union from the page component. Kept in sync by
// the vocabulary-lock test below, which fails if the page emits a method
// value outside this set.
const CLOSED_METHODS = [
  "start_script",
  "oauth_env",
  "env_reference",
  "homebrew",
  "docker",
  "helm",
  "deploy_script",
] as const;

describe("QuickInstallationPage — install_command_copy GA4 event", () => {
  it("fires once with method=start_script when the Step 1 install command is copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { getAllByLabelText } = await renderPage();
    // Step 1 renders the first CodeBlock; its copy button is the first
    // "Copy code" labeled button in DOM order. The page renders eight
    // CodeBlocks: start_script x2, oauth_env, env_reference, and the four
    // alternative methods (the FAQ section renders none).
    const copyButtons = getAllByLabelText("Copy code");
    expect(copyButtons.length).toBe(8);

    await act(async () => {
      fireEvent.click(copyButtons[0]);
      await Promise.resolve();
    });

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("install_command_copy", {
      method: "start_script",
    });
  });

  it("fires with method=homebrew/docker/helm/deploy_script for the four alternative methods, in DOM order", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { getAllByLabelText } = await renderPage();
    const copyButtons = getAllByLabelText("Copy code");
    // DOM order of the eight blocks: start_script, oauth_env, start_script,
    // env_reference, homebrew, docker, helm, deploy_script (see the page's
    // section order; the FAQ section renders no CodeBlock).
    const expected = [
      "start_script",
      "oauth_env",
      "start_script",
      "env_reference",
      "homebrew",
      "docker",
      "helm",
      "deploy_script",
    ];

    for (let i = 0; i < expected.length; i++) {
      gtagEventMock.mockClear();
      await act(async () => {
        fireEvent.click(copyButtons[i]);
        await Promise.resolve();
      });
      expect(gtagEventMock).toHaveBeenCalledTimes(1);
      expect(gtagEventMock).toHaveBeenCalledWith("install_command_copy", {
        method: expected[i],
      });
    }
  });

  it("emits no event on render (mount is silent; only clicks count)", async () => {
    await renderPage();
    expect(gtagEventMock).not.toHaveBeenCalled();
  });

  it("vocabulary lock: every emitted method stays inside the closed seven-value set", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { getAllByLabelText } = await renderPage();
    const copyButtons = getAllByLabelText("Copy code");

    for (const button of copyButtons) {
      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });
    }

    expect(gtagEventMock).toHaveBeenCalledTimes(8);
    for (const call of gtagEventMock.mock.calls) {
      expect(call[0]).toBe("install_command_copy");
      const method = (call[1] as { method: string }).method;
      expect(CLOSED_METHODS).toContain(method);
      // The bounded one-label payload: exactly method, nothing else —
      // no command text, no clipboard payload, no language, no index.
      expect(Object.keys(call[1] as Record<string, unknown>)).toEqual([
        "method",
      ]);
    }
  });

  it("payload no-leak: the event never carries the command text or a URL", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { getAllByLabelText } = await renderPage();
    await act(async () => {
      fireEvent.click(getAllByLabelText("Copy code")[0]);
      await Promise.resolve();
    });

    const payload = JSON.stringify(gtagEventMock.mock.calls[0][1]);
    expect(payload).not.toContain("raw.githubusercontent.com");
    expect(payload).not.toContain("start.sh");
    expect(payload).not.toContain("brew");
    expect(payload).not.toContain("docker");
    expect(payload).not.toContain("helm");
    expect(payload).not.toContain("GITHUB_CLIENT");
  });
});
