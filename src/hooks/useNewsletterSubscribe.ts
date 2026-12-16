"use client";

import { useState, FormEvent } from "react";
import { gtagEvent } from "@/components/GoogleAnalytics";

export interface UseNewsletterSubscribeResult {
  email: string;
  setEmail: (email: string) => void;
  handleSubscribe: (e: FormEvent) => void;
}

/**
 * useNewsletterSubscribe owns the footer newsletter form's email state and
 * submit handler (placeholder — subscriptions are not wired to a backend
 * yet, so submit just alerts and clears the field).
 *
 * Extracted from Footer.tsx and DocsFooter.tsx, which each open-coded a
 * byte-identical copy of this state + handler, following the same
 * hook-extraction pattern as useBackToTop (#7238/#7239) and useContactForm.
 *
 * Fires a bounded `newsletter_subscribe` GA4 event on the placeholder
 * arm (see #8030): the submit is the only proof of subscription intent
 * this surface produces (no backend exists yet), and it was previously
 * unmeasured end to end. Bounded label rule matches
 * `contact_form_submit`/`marketplace_registry_load`: `status` is a
 * one-value closed set today ("unavailable", the placeholder's only
 * outcome, designed to grow to success/error when a backend lands) —
 * never the email address or any form content. Fired BEFORE the alert
 * so a blocked alert still records the click. The empty/whitespace
 * early return records nothing, same as useContactForm's privacy gate.
 */
export function useNewsletterSubscribe(): UseNewsletterSubscribeResult {
  const [email, setEmail] = useState("");

  const handleSubscribe = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    gtagEvent("newsletter_subscribe", { status: "unavailable" });
    window.alert("Subscriptions are not available yet. Please try again later.");
    setEmail("");
  };

  return { email, setEmail, handleSubscribe };
}
