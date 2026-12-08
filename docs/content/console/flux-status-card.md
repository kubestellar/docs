---
title: "Flux Status Card"
linkTitle: "Flux Status Card"
weight: 19
description: >
  One health verdict for your entire Flux GitOps stack — all four Source kinds, Kustomizations, and HelmReleases across every cluster — in a single card.
keywords:
  - flux
  - gitops
  - kustomizations
  - helmreleases
  - sourcerepository
  - gitrepository
  - helmrepository
  - ocirepository
  - bucket
  - continuous delivery
---

# Flux Status Card

The **Flux Status** card (`flux_status`) is the GitOps dashboard's aggregate health view: a single verdict covering every Flux-managed resource across every cluster in your kubeconfig — all four Source kinds (GitRepository, HelmRepository, OCIRepository, Bucket), every Kustomization, and every HelmRelease.

The card lives in the built-in **GitOps** dashboard (`/gitops`) and can be added to any dashboard from **Console Studio**. It pairs with two sibling cards for drill-down: **Kustomization Status** (per-Kustomization detail: last-applied revision, source reference, reconcile interval) and **GitOps Drift** (divergence between Git and live cluster state).

## What the Card Shows

- **One health verdict** — `healthy`, `degraded`, or `not-installed`, computed across every Flux resource the card found. Any not-ready Source, Kustomization, or HelmRelease degrades the verdict.
- **Four metric tiles** — total counts for Sources, Kustomizations, Helm Releases, and a combined Not Ready count across all three.
- **Three resource sections** — Sources, Kustomizations, and Helm Releases, each row carrying a ready / not-ready badge, the resource's namespace and cluster, and the failure message inline when a resource is not ready (the same message `flux get sources all` would print).
- **Cluster scoping** — a cluster selector defaults to All Clusters; click a cluster name to scope the view.

All four Flux Source kinds are covered, not just Git: **GitRepository** and **HelmRepository** (GA at `source.toolkit.fluxcd.io/v1`), **OCIRepository** (`v1beta2`), and **Bucket** — so an OCI-registry-driven or S3-backed pipeline is as visible as a Git-driven one.

## Getting Started — Demo Mode

No Flux install required: the card ships demo data. Navigate to the **GitOps** dashboard (or add the card from **Console Studio** and search for "Flux Status") and you will see a realistic multi-cluster Flux setup with Sources, Kustomizations, Helm Releases, and some intentionally unhealthy resources.

## Live Mode

Prerequisites:

- Flux v2.x installed in one or more clusters, and `flux check` passing on them
- The console running (`./start.sh` locally, or a self-hosted deployment)
- `kc-agent` running and connected to your kubeconfig (it reads `~/.kube/config` automatically and discovers clusters within seconds)

The card then reads live state through `kc-agent`: the four Source kinds from the `source.toolkit.fluxcd.io` API group, Kustomizations, and HelmReleases, across every cluster in your kubeconfig at once. The console's cache-first architecture persists the last fetch to local storage in a Web Worker, so revisiting the dashboard shows the previous state instantly while a background refresh runs.

To add Flux to a cluster that does not have it, the console's AI missions include a Flux install mission (search "Flux" in the Missions view).

## Troubleshooting

- **`not-installed`** means zero Flux resources were found in the selected scope — either Flux is genuinely absent from those clusters, or `kc-agent`'s kubeconfig context points somewhere without Flux. Run `flux check` against the cluster to confirm which.
- **A fetch error is different from `not-installed`**: when the API queries themselves fail (RBAC denial, unreachable cluster), the card surfaces the failure rather than silently reporting an empty Flux install. Check the `kc-agent` connection and the cluster's reachability.
- **A degraded Source usually means a bad URL or credential** — the row's inline message names the exact failure; cross-check with `flux get sources all -A`.

## Related

- The **GitOps** dashboard (`/gitops`), which groups the Flux and ArgoCD cards as defaults
- The marketplace's Flux presets, for adding a ready-made GitOps dashboard layout
- The [partner-facing Flux integration guide](https://github.com/kubestellar/console/blob/main/docs/integrations/flux.md) in the console repository, aimed at platform builders integrating KubeStellar workspaces with Flux
