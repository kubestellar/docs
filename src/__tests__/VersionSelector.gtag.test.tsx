// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import React from "react";

/**
 * GA4 switch coverage for src/components/docs/VersionSelector.tsx.
 *
 * The version selector is the docs site's one interactive surface that
 * navigates the reader off the current deployment: every option click in
 * handleVersionChange does a full window.location.href navigation to
 * kubestellar.io (latest/default), a Netlify branch deploy (a pinned
 * docs/{version} branch), or a legacy external URL. Until this event, the
 * click that self-selects a reader into a per-version docs site was the one
 * outbound-usage surface on the docs site with no GA4 signal at all — the
 * funnel could only be inferred from per-host page_view counts.
 *
 * These tests pin the bounded docs_version_switch contract: one event per
 * option click, target_kind drawn from the fixed four-value navigation-arm
 * set (not_found/external/latest/branch_deploy), project_id from the fixed
 * ProjectId union, and never the raw version key, branch slug, pathname, or
 * resolved URL (branch slugs would grow a label per branch).
 */

let mockResolvedTheme: string | undefined = "dark";
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: mockResolvedTheme }),
}));

let mockPathname = "/docs/kubestellar/getting-started";
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

const kubestellarProject = {
  id: "kubestellar",
  name: "KubeStellar",
  basePath: "",
  currentVersion: "0.30.0",
  contentPath: "docs/content",
} as unknown;

let mockCurrentProject: Record<string, unknown> = kubestellarProject;
let mockStaticVersions = [
  {
    key: "latest",
    label: "v0.30.0 (Latest)",
    branch: "docs/0.30.0",
    isDefault: true,
  },
  { key: "main", label: "main (dev)", branch: "main", isDev: true },
  { key: "0.29.0", label: "v0.29.0", branch: "docs/0.29.0" },
  {
    key: "legacy",
    label: "Legacy (v0.15)",
    branch: "",
    externalUrl: "https://legacy.example.com",
  },
];

vi.mock("@/config/versions", () => ({
  getProjectFromPath: (_p: string) => mockCurrentProject,
  getProjectVersions: (_id: string) => mockStaticVersions,
  getVersionUrl: (versionKey: string, pathname: string, projectId: string) =>
    `https://fallback.example.com/${projectId}/${versionKey}${pathname}`,
}));

let mockSharedConfig: unknown = null;
vi.mock("@/hooks/useSharedConfig", () => ({
  useSharedConfig: () => ({ config: mockSharedConfig }),
  getVersionsForProject: (_config: unknown, _id: string) => mockStaticVersions,
}));

// Mocked at the module boundary so the click tests below can assert the
// bounded docs_version_switch event without a GA4 script ever loading
// (mirroring the DocsSourceActions/InstallModal gtagEvent mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

import { VersionSelector } from "@/components/docs/VersionSelector";

function setHostname(host: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, hostname: host, href: "" },
  });
}

describe("VersionSelector — docs_version_switch GA4 event", () => {
  beforeEach(() => {
    mockResolvedTheme = "dark";
    mockPathname = "/docs/kubestellar/getting-started";
    mockCurrentProject = kubestellarProject;
    mockStaticVersions = [
      {
        key: "latest",
        label: "v0.30.0 (Latest)",
        branch: "docs/0.30.0",
        isDefault: true,
      },
      { key: "main", label: "main (dev)", branch: "main", isDev: true },
      { key: "0.29.0", label: "v0.29.0", branch: "docs/0.29.0" },
      {
        key: "legacy",
        label: "Legacy (v0.15)",
        branch: "",
        externalUrl: "https://legacy.example.com",
      },
    ];
    mockSharedConfig = null;
    setHostname("kubestellar.io");
  });

  afterEach(() => {
    cleanup();
    gtagEventMock.mockClear();
    vi.clearAllMocks();
  });

  it("fires once with target_kind=latest when the default version option is clicked", () => {
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    const latest = getAllByRole("option").find(o =>
      o.textContent?.includes("v0.30.0 (Latest)")
    )!;
    fireEvent.click(latest);
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_version_switch", {
      project_id: "kubestellar",
      target_kind: "latest",
    });
  });

  it("fires once with target_kind=branch_deploy when a pinned version option is clicked", () => {
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    const v29 = getAllByRole("option").find(o =>
      o.textContent?.includes("v0.29.0")
    )!;
    fireEvent.click(v29);
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_version_switch", {
      project_id: "kubestellar",
      target_kind: "branch_deploy",
    });
  });

  it("fires once with target_kind=external when the legacy externalUrl option is clicked", () => {
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    const legacy = getAllByRole("option").find(o =>
      o.textContent?.includes("Legacy")
    )!;
    fireEvent.click(legacy);
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_version_switch", {
      project_id: "kubestellar",
      target_kind: "external",
    });
  });

  it("pins the closed target_kind vocabulary across every reachable interaction", () => {
    // handleVersionChange's fourth arm (target_kind=not_found, the
    // static-config fallback) is only reachable in production through a
    // sharedConfig race: the clicked key disappearing from the list between
    // the render that drew the option and the click. In jsdom the option
    // node and its handler always come from the same render, so that arm
    // cannot be driven through the public DOM; the fallback navigation
    // itself is already locked by the companion suite
    // (VersionSelector.test.tsx, getVersionUrl arm). What this test pins
    // instead is that every event the component CAN emit carries a
    // target_kind from the fixed four-value set, so a future edit that
    // grows the label (a per-version or per-branch value) fails here.
    const ALLOWED = ["not_found", "external", "latest", "branch_deploy"];
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    // Each option click closes the dropdown (setIsOpen(false)), so click
    // one option and reopen between clicks to keep every node mounted.
    for (let i = 0; i < 4; i++) {
      fireEvent.click(getByRole("button")); // open (first) / reopen (rest)
      const opts = getAllByRole("option");
      expect(opts.length).toBe(4);
      fireEvent.click(opts[i]);
    }
    expect(gtagEventMock.mock.calls.length).toBeGreaterThan(0);
    for (const [, payload] of gtagEventMock.mock.calls) {
      const { target_kind } = payload as { target_kind: string };
      expect(ALLOWED).toContain(target_kind);
    }
    // The three DOM-reachable arms all fired, one per non-current option:
    // the four sorted options are default(latest), main(dev ->
    // branch_deploy), 0.29.0(branch_deploy), legacy(external).
    const kinds = gtagEventMock.mock.calls
      .map(([, p]) => (p as { target_kind: string }).target_kind)
      .sort();
    expect(kinds).toEqual([
      "branch_deploy",
      "branch_deploy",
      "external",
      "latest",
    ]);
  });

  it("carries only the two bounded labels — never the version key, branch slug, pathname, or resolved URL", () => {
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    const v29 = getAllByRole("option").find(o =>
      o.textContent?.includes("v0.29.0")
    )!;
    fireEvent.click(v29);
    const [eventName, payload] = gtagEventMock.mock.calls[0];
    expect(eventName).toBe("docs_version_switch");
    expect(Object.keys(payload as Record<string, unknown>).sort()).toEqual([
      "project_id",
      "target_kind",
    ]);
    // Neither the branch slug nor the resolved Netlify URL nor the pathname
    // may leak into the event stream (unbounded; a branch slug would grow a
    // label per branch).
    const serialised = JSON.stringify(gtagEventMock.mock.calls);
    expect(serialised).not.toContain("docs/0.29.0");
    expect(serialised).not.toContain("docs-0-29-0");
    expect(serialised).not.toContain("netlify.app");
    expect(serialised).not.toContain("getting-started");
  });

  it("fires in the mobile expandable-list variant too (the DocsNavbar extraContent surface)", () => {
    const { container } = render(<VersionSelector isMobile />);
    // Mobile needs the expandable list opened before options render.
    const trigger = container.querySelector("button")!;
    fireEvent.click(trigger);
    const v29 = Array.from(container.querySelectorAll("button")).find(b =>
      b.textContent?.includes("v0.29.0")
    )!;
    fireEvent.click(v29);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_version_switch", {
      project_id: "kubestellar",
      target_kind: "branch_deploy",
    });
  });

  it("carries the project_id of a non-kubestellar project (a2a)", () => {
    mockCurrentProject = {
      ...kubestellarProject,
      id: "a2a",
      name: "A2A",
      currentVersion: "0.1.0",
    };
    const { getByRole, getAllByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    const latest = getAllByRole("option").find(o =>
      o.textContent?.includes("v0.30.0 (Latest)")
    )!;
    fireEvent.click(latest);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_version_switch", {
      project_id: "a2a",
      target_kind: "latest",
    });
  });

  it("stays silent on render and on dropdown open: no event fires until an option is clicked", () => {
    const { getByRole, queryByRole } = render(<VersionSelector />);
    fireEvent.click(getByRole("button"));
    expect(queryByRole("listbox")).not.toBeNull();
    expect(gtagEventMock).not.toHaveBeenCalled();
  });
});
