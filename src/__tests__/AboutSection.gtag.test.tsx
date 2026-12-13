// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import React from "react";

/**
 * GA4 click coverage for the AboutSection feature grid (issue #7955).
 *
 * AboutSection renders 8 feature cards through FeatureCard, and every card
 * is fully clickable: the FeatureCard root div carries the config's onClick
 * (a router.push for the 4 internal docs legs, a window.open for the 4
 * outbound console.kubestellar.io/from-* onboarding legs). Until #7955
 * every click on the grid left the site unmeasured while the hero above it
 * and every funnel downstream of it carried events.
 *
 * These tests pin the bounded feature_card_click contract: one event per
 * card click with the fixed 8-value feature_kind label, fired before the
 * navigation call (so a blocked window.open still records the click), and
 * never the raw href, resolved URL, titleKey, or translation text.
 */

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => `t.${key}`,
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("@/components/index", () => ({
  StarField: () => React.createElement("div", { "data-testid": "starfield" }),
  GridLines: () => React.createElement("div", { "data-testid": "gridlines" }),
}));
vi.mock("../components/index", () => ({
  StarField: () => React.createElement("div", { "data-testid": "starfield" }),
  GridLines: () => React.createElement("div", { "data-testid": "gridlines" }),
}));

// Mocked at the module boundary so the click tests below can assert the
// bounded feature_card_click event without a GA4 script ever loading
// (mirroring the HeroSection/DocsSourceActions gtagEvent mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

const pushMock = vi.fn();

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
  gtagEventMock.mockClear();
  pushMock.mockClear();
});

async function renderAbout() {
  const { default: AboutSection } = await import(
    "@/components/master-page/AboutSection"
  );
  return render(<AboutSection />);
}

// The closed 8-value feature_kind set, pinned by the FeatureCard type and
// carried one-per-card by AboutSection's featureCards array (issue #7955).
const CLOSED_SET = [
  "ai_features",
  "dashboards",
  "marketplace",
  "from_lens",
  "from_headlamp",
  "from_holmesgpt",
  "user_reviews",
  "white_label",
] as const;

describe("AboutSection — feature_card_click GA4 event", () => {
  it("fires exactly one event per card click, every card labeled, 8 events for 8 cards", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    const cards = container.querySelectorAll(".feature-card");
    expect(cards.length).toBe(8);

    for (const card of cards) {
      fireEvent.click(card);
    }

    expect(gtagEventMock).toHaveBeenCalledTimes(8);
    // every call is the one event name
    for (const call of gtagEventMock.mock.calls) {
      expect(call[0]).toBe("feature_card_click");
    }
    openSpy.mockRestore();
  });

  it("labels match the documented targets: each card's feature_kind is emitted with its navigation", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    const cards = container.querySelectorAll(".feature-card");
    const emittedKinds: string[] = [];

    cards.forEach((card, i) => {
      fireEvent.click(card);
      const call = gtagEventMock.mock.calls[i];
      expect(call[0]).toBe("feature_card_click");
      const payload = call[1] as { feature_kind: string };
      emittedKinds.push(payload.feature_kind);

      // navigation behavior is unchanged: router.push for the 4 internal
      // legs, window.open for the 4 outbound legs, per the documented
      // source-order targets (AboutSection.clicks.test.tsx's table).
      if (payload.feature_kind === "ai_features") {
        expect(pushMock).toHaveBeenLastCalledWith(
          "/docs/console/ai-integration/ai-features"
        );
      } else if (payload.feature_kind === "dashboards") {
        expect(pushMock).toHaveBeenLastCalledWith(
          "/docs/console/features/dashboards"
        );
      } else if (payload.feature_kind === "marketplace") {
        expect(pushMock).toHaveBeenLastCalledWith(
          "/docs/console/programs/marketplace"
        );
      } else if (payload.feature_kind === "user_reviews") {
        expect(pushMock).toHaveBeenLastCalledWith("docs/news/reviews");
      } else if (payload.feature_kind === "from_lens") {
        expect(openSpy).toHaveBeenLastCalledWith(
          "https://console.kubestellar.io/from-lens",
          "_blank"
        );
      } else if (payload.feature_kind === "from_headlamp") {
        expect(openSpy).toHaveBeenLastCalledWith(
          "https://console.kubestellar.io/from-headlamp",
          "_blank"
        );
      } else if (payload.feature_kind === "from_holmesgpt") {
        expect(openSpy).toHaveBeenLastCalledWith(
          "https://console.kubestellar.io/from-holmesgpt",
          "_blank"
        );
      } else if (payload.feature_kind === "white_label") {
        expect(openSpy).toHaveBeenLastCalledWith(
          "https://console.kubestellar.io/white-label",
          "_blank"
        );
      }
    });

    // all 8 labels distinct: one card, one label
    expect(new Set(emittedKinds).size).toBe(8);
    openSpy.mockRestore();
  });

  it("vocabulary lock: every emitted feature_kind stays inside the closed 8-value set", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    const cards = container.querySelectorAll(".feature-card");
    for (const card of cards) {
      fireEvent.click(card);
    }

    expect(gtagEventMock).toHaveBeenCalledTimes(8);
    const kinds = gtagEventMock.mock.calls.map(
      call => (call[1] as { feature_kind: string }).feature_kind
    );
    for (const kind of kinds) {
      expect(CLOSED_SET).toContain(kind);
    }
    // The bounded two-field payload: exactly feature_kind, nothing else —
    // no href, no URL, no locale, no pathname, no translation text.
    for (const call of gtagEventMock.mock.calls) {
      expect(Object.keys(call[1] as Record<string, unknown>)).toEqual([
        "feature_kind",
      ]);
    }
    openSpy.mockRestore();
  });

  it("payload no-leak: no label, key, or value ever carries a URL, href, or translation text", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    const cards = container.querySelectorAll(".feature-card");
    for (const card of cards) {
      fireEvent.click(card);
    }

    for (const call of gtagEventMock.mock.calls) {
      // The payload carries exactly one bounded label; its serialized form
      // must never carry a URL, href, titleKey, or translation text (the
      // event name itself is the fixed feature_card_click string).
      const payload = JSON.stringify(call[1]);
      expect(payload).not.toContain("http");
      expect(payload).not.toContain("kubestellar.io");
      expect(payload).not.toContain("/docs/");
      expect(payload).not.toContain("Title");
      expect(payload).not.toContain("t.");
      expect(payload).not.toContain("/");
    }
    openSpy.mockRestore();
  });

  it("still fires when window.open is blocked (the click itself is the signal)", async () => {
    // A blocked popup: window.open returns null and the navigation never
    // happens, but the click was a real self-selection into the onboarding
    // path — the event must already have fired before the call.
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    const cards = container.querySelectorAll(".feature-card");
    // card 4 in source order is the first outbound leg (from_lens)
    fireEvent.click(cards[3]);

    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("feature_card_click", {
      feature_kind: "from_lens",
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
    openSpy.mockRestore();
  });

  it("still fires when router.push throws inside the same handler", async () => {
    // The thrown navigation error surfaces as an uncaught window error in
    // this jsdom setup, which vitest reports as an unhandled error; capture
    // it so the run stays green and the assertion stays on the event.
    const windowErrorSpy = vi.fn();
    window.addEventListener("error", windowErrorSpy);

    const { container } = await renderAbout();

    // Make push throw for the next click: card 1 (ai_features) navigates
    // via router.push.
    pushMock.mockImplementationOnce(() => {
      throw new Error("navigation failed");
    });

    const cards = container.querySelectorAll(".feature-card");
    fireEvent.click(cards[0]);

    // The event fired before the throwing navigation call: the click is
    // the signal, not the navigation's success (the LanguageSwitcher
    // throw-arm pattern).
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("feature_card_click", {
      feature_kind: "ai_features",
    });
    expect(pushMock).toHaveBeenCalledTimes(1);
    window.removeEventListener("error", windowErrorSpy);
  });

  it("emits no event on render (mount is silent; only clicks count)", async () => {
    await renderAbout();
    expect(gtagEventMock).not.toHaveBeenCalled();
  });

  it("emits no event on the learn-more Link inside a card (only the card's own handler is wired)", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = await renderAbout();

    // The learn-more anchor navigates through next/link; clicking it must
    // not double-fire the card event (the anchor sits inside the clickable
    // card div, so the event bubbles to the card's onClick — that single
    // bubbled event is the card's own, and this test pins that the anchor
    // adds no second emission source).
    const links = container.querySelectorAll(
      ".feature-card a"
    );
    expect(links.length).toBe(8);

    // Clicking an anchor inside the card bubbles to the card div's onClick:
    // exactly one event fires, the card's own (no separate link emitter).
    fireEvent.click(links[0]);
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("feature_card_click", {
      feature_kind: "ai_features",
    });
    openSpy.mockRestore();
  });
});
