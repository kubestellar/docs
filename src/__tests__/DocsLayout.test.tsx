import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

/**
 * Coverage for src/app/docs/layout.tsx (kubestellar/docs quality finding).
 * Same root cause as LocaleLayout.test.tsx: this file imports
 * "../globals.css", which vitest/vite 8 can't transform through this
 * repo's string-form `@tailwindcss/postcss` postcss.config.mjs entry. It
 * previously had 0% unit coverage. Child components are mocked so only
 * this layout's own static metadata/composition is exercised.
 */

vi.mock("next/font/google", () => ({
  Inter: () => ({ variable: "--font-inter" }),
  JetBrains_Mono: () => ({ variable: "--font-jetbrains-mono" }),
}));

// The GA4 mount is itself the contract under test (issue #8019 — the
// /docs subtree must render GoogleAnalytics or every docs-surface GA4
// event stays a guaranteed no-op). The layout returns a JSX tree without
// rendering it, so the assertion is tree inspection: the mock function
// becomes the element's `type`, the same identity check LocaleLayout's
// barrel mocks rely on.
const GoogleAnalyticsMock = vi.fn(() => null);
vi.mock("@/components/GoogleAnalytics", () => ({
  default: GoogleAnalyticsMock,
}));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/components/docs/DocsProvider", () => ({
  DocsProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/components/docs/MobileOverlay", () => ({
  MobileOverlay: () => null,
}));

vi.mock("@/components/docs/index", () => ({
  DocsNavbar: () => null,
  DocsFooter: () => null,
  DocsBanner: () => null,
}));

const { default: DocsLayout, metadata } = await import("../app/docs/layout");

describe("docs layout metadata", () => {
  it("carries the KubeStellar Docs title, description and canonical path", () => {
    expect(metadata.title).toEqual({
      default: "KubeStellar Docs - Multi-Cluster Kubernetes Orchestration",
      template: "%s | KubeStellar Docs",
    });
    expect(metadata.alternates?.canonical).toBe("/docs");
    expect(metadata.openGraph?.url).toBe("https://kubestellar.io/docs");
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });
});

describe("DocsLayout", () => {
  it("renders the html/body wrapper with font variables and the children slot", async () => {
    const element = await DocsLayout({ children: "docs-children" });

    expect(element.type).toBe("html");
    expect(element.props.lang).toBe("en");
    expect(element.props.suppressHydrationWarning).toBe(true);

    const body = element.props.children;
    expect(body.type).toBe("body");
    expect(body.props.className).toContain("--font-inter");
    expect(body.props.className).toContain("--font-jetbrains-mono");
  });

  it("mounts GoogleAnalytics inside the body, so /docs pages load gtag.js (issue #8019)", async () => {
    const element = await DocsLayout({ children: "docs-children" });

    // The layout is a server component returning a JSX tree; the mock's
    // identity is the element's `type`, so finding it in the body's
    // children is the mount assertion. Red-first against the pre-fix
    // layout: no such element existed anywhere in the tree.
    const body = element.props.children;
    expect(body.type).toBe("body");
    expect(Array.isArray(body.props.children)).toBe(true);
    expect(body.props.children).toContainEqual(
      expect.objectContaining({ type: GoogleAnalyticsMock })
    );
  });
});
