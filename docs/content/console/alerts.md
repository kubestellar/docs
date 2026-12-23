---
title: "Alerts & Token Usage — Multi-Cluster Kubernetes Alerting with AI Token Tracking"
linkTitle: "Alerts"
weight: 11
description: >
  Configurable multi-cluster Kubernetes alerts with AI token tracking. Set up alerts across your entire fleet, get notified via browser, Slack, webhooks, PagerDuty, or OpsGenie, and track AI token usage to control costs. KubeStellar Console alerting saves you time and tokens.
keywords:
  - kubernetes alerts
  - multi-cluster kubernetes alerting
  - kubernetes notification system
  - AI token usage tracking
  - kubernetes fleet alerting
---

# Alerts & Token Usage

Stay informed about what's happening in your clusters with configurable alerts. Plus, track and control your AI token usage.

![Alerts Dashboard](images/alerts-mar05.jpg)

---

## Alerts Overview

Alerts tell you when something needs attention. You control:
- What triggers alerts
- How you get notified
- Whether AI should diagnose them

---

## Alert Types

These are the condition types the rule editor's dropdown offers when you create a rule:

| Type | What it watches |
|------|-----------------|
| **GPU Usage** | GPU utilization exceeds threshold |
| **GPU Health CronJob** | CronJob health checks detect issues on GPU nodes |
| **Node Not Ready** | A node becomes unavailable |
| **Pod Crash** | Pod enters CrashLoopBackOff |
| **Memory Pressure** | Memory usage is too high |
| **Weather Alerts** | Severe weather affecting a designated cluster |

Also evaluated (preset-only, not offered in the editor's dropdown): **Disk Pressure**, **Nightly E2E Failure**, **DNS Failure**, **Certificate Error**, and **Cluster Unreachable**. Each ships as a preset rule (see [Built-in Rules](#built-in-rules)) with a working evaluator, so you can enable, tune, or disable them, but you cannot create a new rule of these types through the editor.

---

## Alert Severity

Three levels:

| Severity | Color | Meaning |
|----------|-------|---------|
| **Critical** | Red | Needs immediate attention |
| **Warning** | Yellow | Should be addressed soon |
| **Info** | Blue | Good to know |

---

## Creating Alert Rules

### Built-in Rules

The console comes with 11 preset rules (severities shown as shipped):

| Rule | Condition | Severity |
|------|-----------|----------|
| GPU Usage Critical | >90% for 5 min | Critical |
| Node Not Ready | Any node, 1 min | Warning |
| Pod Crash Loop | >5 restarts in 10 min | Warning |
| Memory Pressure | >85% for 5 min | Info (disabled) |
| Disk Pressure | Node reporting DiskPressure | Critical |
| GPU Health CronJob | GPU node CronJob health issues | Warning (disabled) |
| Severe Weather Alert | Severe weather on a designated cluster | Warning (disabled) |
| Nightly E2E Failure | Scheduled end-to-end test failure | Warning |
| DNS Failure | CoreDNS pods not ready or crashing | Critical |
| Certificate Error | Cluster connection certificate error | Warning |
| Cluster Unreachable | Cluster cannot be reached | Critical |

Memory Pressure, GPU Health CronJob, and Severe Weather Alert ship with the rule itself disabled; the other eight seed enabled. Every preset's browser notification channel starts disabled except Disk Pressure, DNS Failure, Certificate Error, and Cluster Unreachable, which start enabled.

Preset rules whose condition type is missing from your stored rules are re-added on load, so deleting a preset rule and reloading the page brings it back. Disable a preset you do not want instead of deleting it.

### Custom Rules

Create your own rules:

1. Go to **Alerts** dashboard (`/alerts`)
2. Click **"Create Rule"**
3. Configure:
   - **Name** - What to call this rule
   - **Condition** - What triggers it
   - **Threshold** - The limit
   - **Duration** - How long before alerting
   - **Severity** - Critical, Warning, or Info
   - **Clusters** - Which clusters to watch (exact cluster names; matching is exact-name membership, not glob patterns)
4. Enable **AI Diagnose** for automatic analysis
5. Save

### Example: High Memory Alert

```yaml
Name: High Memory Usage
Condition: Memory > 80%
Duration: 10 minutes
Severity: Warning
Clusters: production
AI Diagnose: Enabled
```

---

## Notification Channels

Choose how you want to be notified:

### Browser Notifications

- Pop-up notifications in your browser
- Click to jump to the alert
- Works even when the tab is in background

**How to enable:**
1. Go to Settings
2. Allow browser notifications when prompted

### Slack

- Send alerts to a Slack channel
- Include alert details
- Great for team visibility

**How to set up:**
1. Create a Slack webhook URL
2. Go to Settings > Alert Channels
3. Add Slack webhook
4. Select which alerts go to Slack

### Webhooks

- Send alerts to any URL
- Use for custom integrations
- JSON payload with alert details

**Webhook payload:**

```json
{
  "alert": {
    "name": "GPU Usage Critical",
    "severity": "critical",
    "status": "firing",
    "cluster": "prod-east",
    "message": "GPU usage at 95%"
  },
  "timestamp": "2024-01-15T10:30:00Z"
}
```

### PagerDuty

- Send alerts to PagerDuty for on-call paging
- Best for critical severity rules that need a human response
- Configure in Settings, under Notifications

### OpsGenie

- Send alerts to OpsGenie for on-call scheduling and escalation
- Alternative paging destination alongside PagerDuty
- Configure in Settings, under Notifications

---

## AI Diagnosis for Alerts

When enabled, AI automatically analyzes alerts.

### What AI Provides

- **Summary** - Quick overview of the issue
- **Root Cause** - What's likely causing it
- **Suggestions** - How to fix it
- **Mission Link** - Click to start AI troubleshooting

### Example AI Diagnosis

```text
Alert: Pod Crash Loop

Summary: The nginx-abc123 pod has restarted 7 times
in the last 10 minutes.

Root Cause: The container is exiting with code 137,
indicating an OOM (Out of Memory) kill.

Suggestions:
1. Increase memory limit from 128Mi to 256Mi
2. Check application for memory leaks
3. Review recent deployments for changes
```

---

## Managing Alerts

### Alert Statuses

| Status | Meaning |
|--------|---------|
| **Firing** | Alert is active |
| **Pending** | Condition met, waiting for duration |
| **Resolved** | Issue no longer present |

### Acknowledging Alerts

Click **Acknowledge** to:
- Record that you've seen it
- Track who acknowledged and when
- Keep for future reference

### Clearing Alerts

Alerts auto-resolve when the condition clears. You can also manually close alerts that are no longer relevant.

---

## Token Usage

AI features use tokens. Track and control your usage.

### Where to See Usage

- **Header bar** - Quick percentage view
- **Settings page** - Detailed breakdown

### Understanding Tokens

Tokens are like words that AI reads and writes:
- Reading your question uses tokens
- AI's response uses tokens
- Longer conversations use more tokens

### Token Limits

Set limits to control costs:

| Setting | What it does |
|---------|--------------|
| **Monthly Limit** | Maximum tokens per month |
| **Warning Threshold** | % when to show warning |
| **Critical Threshold** | % when to restrict features |

### What Happens at Limits

- **At Warning (e.g., 80%)** - You see a notification
- **At Critical (e.g., 95%)** - Some AI features disabled
- **At Limit (100%)** - AI features pause until next month

### Reducing Token Usage

- Use **Low AI mode** for routine work
- Keep mission conversations focused
- Avoid asking the same question repeatedly
- Use direct kubectl for simple queries

---

## Settings Page

![Settings Page](images/settings-page.png)

The Settings page shows:
- Current AI mode
- Token usage this month
- Alert notification preferences
- Connected channels (browser, Slack, webhook, PagerDuty, OpsGenie)

---

## Best Practices

### For Alerts

1. **Start with defaults** - Built-in rules are a good starting point
2. **Don't over-alert** - Too many alerts leads to alert fatigue
3. **Use severity wisely** - Reserve Critical for real emergencies
4. **Enable AI diagnose** - Let AI help understand issues

### For Token Usage

1. **Match mode to task** - High mode for troubleshooting, Low for monitoring
2. **Review usage weekly** - Stay ahead of limits
3. **Set reasonable limits** - Balance cost vs. usefulness

### For Notifications

1. **Use Slack for teams** - Everyone sees important alerts
2. **Keep browser on** - For personal notifications
3. **Don&#39;t over-notify** - Only critical to Slack, rest to browser

---

## Alert Deduplication (New in March 2026)

The alert system now includes **type-aware deduplication** to prevent duplicate alerts from flooding the dashboard during cluster-wide events.

### How Deduplication Works

Alerts are deduplicated based on a composite key combining:

- Alert type (e.g., `PodCrashLoopBackOff`, `NodeNotReady`)
- Source cluster name
- Affected resource identifier
- Severity level

When duplicate alerts arrive (e.g., multiple pods reporting the same issue), the system:

1. Increments a count on the existing alert
2. Updates the timestamp to the most recent occurrence
3. Preserves the original alert context for investigation

### Benefits

- **Cleaner dashboard** during cascading failures (e.g., a node going down triggers alerts for all its pods)
- **Accurate counts** without inflation from duplicate sources
- **Faster rendering** with fewer DOM elements in the alert list

---

## macOS Native Notifications (New in March 2026)

Console alerts now integrate with macOS native notifications:

- Critical and warning alerts trigger native macOS notification banners
- **Clicking a notification opens the console** and navigates directly to the relevant alert or resource
- Notifications are grouped by severity level to reduce notification noise
- Configure notification preferences in **Settings > User & Alerts > Notifications**

### Requirements

- macOS with notification permissions granted to the browser
- Browser notifications must be enabled in Settings
