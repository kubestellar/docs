---
title: "KubeStellar Glossary"
description: "A comprehensive, beginner-friendly glossary of multi-cluster Kubernetes concepts, acronyms, and custom resources across KubeStellar."
---

# KubeStellar Glossary

Welcome to the KubeStellar glossary. Multi-cluster Kubernetes introduces powerful orchestration capabilities, but it also relies on specialized terminology, architectural abstractions, and custom resources.

This page breaks down core concepts across KubeStellar Core, KubeStellar Console, KubeFlex, and A2A into plain English, accompanied by real-life analogies and direct links to authoritative documentation.

---

### Jump to Letter

[A](#a) · [B](#b) · [C](#c) · [D](#d) · [E](#e) · [F](#f) · [G](#g) · [H](#h) · [I](#i) · [K](#k) · [M](#m) · [O](#o) · [P](#p) · [S](#s) · [V](#v) · [W](#w)

---

## A <a id="a"></a>

### [A2A — Agent-to-Agent Multi-Cluster Management](a2a/intro.md) <a id="a2a"></a>

An Agent-to-Agent (A2A) platform in the KubeStellar ecosystem providing both an MCP server and a CLI tool with an interactive agent mode for multi-cluster Kubernetes discovery, Helm deployments, and operations.

* **Real-Life Analogy:** Air-traffic controllers at regional airports communicating over a shared dispatch channel to coordinate flight handoffs smoothly.
* **Why It Matters:** Allows users and AI assistants to manage multi-cluster fleets through natural language commands or scriptable CLI functions.

### [ACMM — AI Codebase Maturity Model](console/acmm-dashboard.md) <a id="acmm"></a>

A five-level framework (L1 Assisted through L5 Self-Evolving) with 33 feedback loops—augmented in KubeStellar Console with criteria from `fullsend`, `agentic-engineering-framework`, and `claude-reflect`—that assesses how well any GitHub repository leverages AI-assisted development via the `/acmm` dashboard.

* **Real-Life Analogy:** A structured training scorecard that rates a workshop across five capability stages, showing which quality checks are already in place and which to adopt next.
* **Why It Matters:** Shows a repository's current AI maturity level, tracks the weekly balance of AI-generated versus human-authored contributions, inventories detected versus missing feedback loops, and prioritizes recommendations to reach the next level.

### [AI Missions — AI-Guided Cluster Workflows](console/ai-missions-setup.md) <a id="ai-missions"></a>

Interactive AI-assisted workflows in KubeStellar Console covering five mission types (`Troubleshoot`, `Analyze`, `Repair`, `Upgrade`, and `Deploy`) that inspect cluster state, identify root causes, and propose cluster actions for your explicit approval.

* **Real-Life Analogy:** An automated roadside assistance unit that diagnoses an engine belt fault, retrieves the replacement part, and asks for your one-tap approval before installing it.
* **Why It Matters:** Reduces manual debugging and operational effort across clusters while ensuring the AI never applies changes without explicit user confirmation.

### [AppliedManifestWork — OCM Applied Resource](/docs/overview/architecture) <a id="appliedmanifestwork"></a>

An Open Cluster Management resource generated on a Workload Execution Cluster (WEC) verifying that all resources packaged in a ManifestWork have been unpacked and applied locally.

* **Real-Life Analogy:** A signed and stamped delivery acknowledgment slip confirming every crate has arrived and been placed on store shelves.
* **Why It Matters:** Proves to the central control plane that the application is running on the target cluster rather than lost in transit.

### [ArgoCD to WDS — GitOps Multi-Cluster Integration](/docs/user-guide/usage/third-party-integrations/argocd-to-wds) <a id="argocd-to-wds"></a>

A GitOps integration pattern where ArgoCD commits repository manifests into KubeStellar's Workload Description Space (WDS), allowing KubeStellar to fan out distribution across target clusters.

* **Real-Life Analogy:** An author delivering their master manuscript to a central publisher who handles printing and global distribution to 500 bookstores.
* **Why It Matters:** Removes the complexity of configuring ArgoCD to manage credentials for dozens of individual remote clusters.

---

## B <a id="b"></a>

### [Binding — Resolved Binding Object](/docs/user-guide/usage/kubestellar-api/binding) <a id="binding"></a>

An internal compiled object created by the KubeStellar Controller Manager listing the exact resolved workloads and the exact target clusters selected by an active BindingPolicy.

* **Real-Life Analogy:** A finalized shipping manifest listing carton IDs paired with specific truck license plates ready for departure.
* **Why It Matters:** Serves as the concrete order used by transport controllers to deliver manifests to execution clusters.

### [BindingPolicy — Multi-Cluster Placement Rule](/docs/user-guide/usage/kubestellar-api/binding) <a id="bindingpolicy"></a>

A Kubernetes Custom Resource (CRD) (`bindingpolicies.control.kubestellar.io`) specifying which application workloads should be deployed to which target clusters based on cluster label selectors.

* **Real-Life Analogy:** Fulfillment center routing rules — "All packages labeled 'Refrigerated' must automatically be placed in temperature-controlled trucks."
* **Why It Matters:** Enables dynamic deployment — when a new cluster with matching labels is registered, workloads deploy to it automatically without manual commands.

### [BindingPolicyResolver — Policy Evaluation Component](/docs/overview/architecture) <a id="bindingpolicyresolver"></a>

An internal data structure in the Binding Controller used during reconciliation to track which `Binding` objects should exist by matching inventory objects and workload objects against active `BindingPolicy` rules.

* **Real-Life Analogy:** An automated conveyor belt scanner reading barcodes on incoming boxes and flipping mechanical switches to slide each box into the correct loading bay.
* **Why It Matters:** Dynamically updates `Binding` objects whenever clusters or workloads are created, modified, or deleted.

---

## C <a id="c"></a>

### [Claude Code Plugin — Anthropic CLI Agent Integration](/docs/user-guide/usage/third-party-integrations/claude-code) <a id="claude-code"></a>

An MCP-based plugin and kubectl extension (`kubectl-claude`) connecting Anthropic's Claude Code agent to Kubernetes for natural-language multi-cluster queries, pod diagnostics, RBAC analysis, and security audits.

* **Real-Life Analogy:** A licensed bilingual interpreter sitting next to a chief engineer, translating spoken English instructions into precise machine diagnostics.
* **Why It Matters:** Gives developers an AI pair-programmer that can directly inspect, analyze, and diagnose multi-cluster issues from the terminal.

### [clusteradm — OCM Administration CLI](/docs/user-guide/general-setup/workload-execution-clusters/register-a-workload-execution-cluster) <a id="clusteradm"></a>

The CLI utility for Open Cluster Management (OCM) used to initialize hubs, generate join tokens, and register or accept spoke clusters (WECs) with an ITS space.

* **Real-Life Analogy:** A corporate security officer's badge-issuing desk that verifies and registers new branch offices into the central directory.
* **Why It Matters:** Required to establish the cluster inventory and communication channels in an ITS space.

### [CombinedStatus — Aggregated Workload Status](/docs/user-guide/usage/kubestellar-api/combining-reported-state) <a id="combinedstatus"></a>

A custom status aggregation mechanism in KubeStellar that rolls up workload execution states from dozens of clusters into a single unified summary inside the WDS.

* **Real-Life Analogy:** A national election tally board consolidating precinct votes into a single summary percentage on live television.
* **Why It Matters:** Eliminates the need for engineers to inspect pod statuses across 50 clusters individually.

### [ControlPlane — KubeFlex Virtual API Server](kubeflex/architecture.md) <a id="controlplane"></a>

A custom resource managed by KubeFlex representing a dedicated, virtual Kubernetes API server instance running inside the hosting cluster.

* **Real-Life Analogy:** An independent virtual private office inside a co-working space that has its own reception desk and filing cabinet while sharing utilities.
* **Why It Matters:** The underlying building block that powers KubeStellar's isolated WDS and ITS spaces.

### [CustomTransform — Workload Field Transformation](/docs/user-guide/usage/kubestellar-api/transforming-desired-state) <a id="customtransform"></a>

A KubeStellar custom resource (`control.kubestellar.io/v1alpha1`) defining WEC-independent manifest transformations—currently removing specified fields via JSONPath rules (such as `$.spec.suspend`)—before workload delivery.

* **Real-Life Analogy:** A pre-shipping inspection station that strips factory-only tags from every product box before dispatching it to regional warehouses.
* **Why It Matters:** Lets operators remove environment-specific or conflicting fields cleanly without maintaining duplicate source YAML manifests.

---

## D <a id="d"></a>

### [DCO — Developer Certificate of Origin](contributing/contributing.md) <a id="dco"></a>

A legal verification standard in open-source projects asserting that a contributor created the code and has rights to submit it, indicated via `git commit -s`.

* **Real-Life Analogy:** Signing an authenticity waiver on an artwork before donating it to a museum, affirming you painted it yourself.
* **Why It Matters:** Mandatory for all code and documentation pull requests submitted to KubeStellar.

### [Downsync — Manifest Distribution Process](/docs/overview/architecture) <a id="downsync"></a>

The automated process of pushing desired application manifests from the central WDS down to target execution clusters (WECs).

* **Real-Life Analogy:** A restaurant franchise headquarters transmitting new seasonal recipes downstream to all local restaurant kitchens.
* **Why It Matters:** The primary delivery mechanism that keeps all your remote clusters synchronized with the desired state.

### [Drasi Integration — Reactive Data Pipelines](console/drasi-dashboard.md) <a id="drasi"></a>

Integration in KubeStellar Console (`/drasi`) with Drasi—a CNCF Sandbox project for continuous, event-driven queries over changing data—providing visualization, CRUD management, and live SSE streaming across Sources, Continuous Queries, and Reactions.

* **Real-Life Analogy:** An intelligent motion-sensor security panel that watches incoming sensor feeds, evaluates continuous rules, and triggers instant alerts the moment a condition changes.
* **Why It Matters:** Delivers real-time reactive pipeline visibility and event streaming in the Console without polling loops.

### [Drift Detection — GitOps Configuration Drift](kubestellar-mcp/commands/gitops-drift.md) <a id="drift-detection"></a>

Comparison of Git repository manifests against live cluster state via the `detect_drift` MCP tool to identify missing or modified resources and field-level differences.

* **Real-Life Analogy:** A quality auditor checking retail store shelves against the corporate planogram to catch missing items or unauthorized local changes.
* **Why It Matters:** Surfaces configuration discrepancies between your Git source of truth and running clusters before they cause outages.

---

## E <a id="e"></a>

### [Edge Cluster — Remote Resource-Constrained Cluster](/docs/user-guide/general-setup/workload-execution-clusters/about-workload-execution-clusters) <a id="edge-cluster"></a>

A Kubernetes cluster (such as a lightweight MicroShift deployment) located at remote or resource-constrained edge sites, registered as a WEC and targeted via labels such as `location-group=edge`.

* **Real-Life Analogy:** A compact branch kiosk at a remote retail site — sized to run on limited local hardware while still managed as part of a centrally coordinated store fleet.
* **Why It Matters:** Allows KubeStellar to target and manage lightweight clusters at edge locations alongside cloud and data-center WECs using standard cluster labels.

---

## F <a id="f"></a>

### [Fleet Management — Multi-Cluster Operations](console/readme.md) <a id="fleet-management"></a>

The operational practice of deploying, configuring, and monitoring dozens or hundreds of distributed Kubernetes clusters as a unified system rather than one-by-one.

* **Real-Life Analogy:** An airline's central dispatch center overseeing maintenance, routes, and fuel levels for 500 airplanes across 50 airports from one room.
* **Why It Matters:** Allows lean engineering teams to operate massive distributed footprints without scaling headcount proportionally.

---

## G <a id="g"></a>

### [GVRC Discovery — Groups, Versions, Resources, and Categories](a2a/intro.md) <a id="gvrc"></a>

The API resource discovery mechanism used by KubeStellar A2A (`gvrc_discovery`) to resolve Kubernetes API Groups, Versions, Resources, and Categories across an entire multi-cluster topology.

* **Real-Life Analogy:** A universal directory at an international organization that looks up every department's division, edition, resource type, and category across all member offices.
* **Why It Matters:** Enables AI agents and CLI workflows to discover standard and custom Kubernetes API resources dynamically across clusters without hardcoding schemas.

---

## H <a id="h"></a>

### [Hosting Cluster — KubeFlex Base Cluster](/docs/user-guide/general-setup/kubeflex-hosting-cluster/acquire-cluster-for-kubeflex-hosting) <a id="hosting-cluster"></a>

The base Kubernetes cluster on which KubeFlex and the core KubeStellar controllers run. It hosts the virtual spaces (WDS, ITS) without running user workloads itself.

* **Real-Life Analogy:** The main corporate headquarters building that houses executive offices and planning departments, distinct from regional manufacturing plants.
* **Why It Matters:** Serves as the control hub running management controllers while keeping compute workloads separated on execution clusters.

---

## I <a id="i"></a>

### [ITS — Inventory and Transport Space](/docs/user-guide/general-setup/core-spaces/inventory-and-transport-spaces) <a id="its"></a>

A dedicated control space that tracks registered clusters, evaluates inventory, and coordinates manifest delivery to execution clusters via OCM.

* **Real-Life Analogy:** A central postal sorting depot and delivery garage — it doesn't write letters, but it maintains all branch addresses and runs delivery trucks.
* **Why It Matters:** Provides the reliable, decoupled transport layer between workload definitions and remote execution clusters.

---

## K <a id="k"></a>

### [Kagenti — In-Cluster AI Agent Platform](console/kagenti-llm-provider-setup.md) <a id="kagenti"></a>

An in-cluster AI agent backend (`kagenti-backend`) that KubeStellar Console discovers and connects to via its AI Agents dashboard, supporting hosted LLM providers (Google Gemini, Anthropic Claude, and OpenAI) configured through `LLM_PROVIDER` and the `kagenti-llm-secrets` Kubernetes Secret.

* **Real-Life Analogy:** An on-site specialist team stationed inside each regional office that connects to whichever approved external advisor you configure in the office directory.
* **Why It Matters:** Brings cluster-native AI agent orchestration into KubeStellar Console while keeping LLM provider credentials managed inside Kubernetes Secrets.

### [kc-agent — Kubeconfig Bridge Daemon](console/architecture.md) <a id="kc-agent"></a>

A local background helper that bridges the web-based Console browser to your local cluster credentials safely.

* **Real-Life Analogy:** An authorized bank teller at a drive-through window who takes your paper slip through a tube and accesses the vault without giving you the vault key.
* **Why It Matters:** Enforces security by preventing the web browser from directly accessing or exposing sensitive credentials over external networks.

### [KubeFlex — Virtual Control Plane Platform](kubeflex/readme.md) <a id="kubeflex"></a>

A platform that runs multiple lightweight, virtual Kubernetes control planes inside a single hosting cluster without needing separate physical machines.

* **Real-Life Analogy:** A modern co-working building that partitions a single floor into private, locked office suites sharing the same power and plumbing.
* **Why It Matters:** Drastically cuts infrastructure costs by hosting WDS and ITS spaces as virtual control planes on a single machine.

### [KubeStellar Console — Web Management Interface](console/readme.md) <a id="kubestellar-console"></a>

The web-based visual management interface for KubeStellar featuring fleet health monitoring, interactive cards, and AI Mission control.

* **Real-Life Analogy:** An airport air-traffic control tower displaying live radars and flight paths of all incoming and outgoing planes on unified screens.
* **Why It Matters:** Allows non-coders, managers, and platform engineers to operate multi-cluster fleets with intuitive graphical controls rather than raw terminals.

### [KubeStellar Core — Foundational Controller Engine](/docs/overview/architecture) <a id="kubestellar-core"></a>

The core multi-cluster orchestration engine consisting of the controller managers, pluggable transport controllers, and CRDs that deliver declarative multi-cluster automation.

* **Real-Life Analogy:** An aircraft's jet engine and automated hydraulic systems — invisible to passengers in the cabin, but doing the mechanical work keeping the plane flying.
* **Why It Matters:** Runs headless in the background to guarantee that desired states are continuously reconciled across clusters.

### [KubeStellar-MCP — Model Context Protocol Suite](kubestellar-mcp/index.md) <a id="kubestellar-mcp"></a>

The Model Context Protocol plugin suite (`kubestellar-ops` and `kubestellar-deploy`) allowing AI coding agents to discover cluster topologies and perform deployments.

* **Real-Life Analogy:** A universal diagnostic cable that allows any computer to plug directly into an engine's internal sensor computer.
* **Why It Matters:** Connects AI agents like Claude Code directly to KubeStellar operations safely.

### [KubeVirt Integration — VM-Based Data Plane Isolation](kubeflex/multi-tenancy.md) <a id="kubevirt"></a>

KubeFlex's integration with KubeVirt (for example via the `kubevirt-nodes` `PostCreateHook`) to provision dedicated virtual-machine worker nodes as an isolated data plane for tenant control planes.

* **Real-Life Analogy:** A shared office building that gives high-security tenants their own dedicated, locked annex floor with separate compute walls rather than shared cubicles.
* **Why It Matters:** Provides strong tenant isolation and dedicated compute resources at the data-plane layer while KubeFlex manages the control plane.

---

## M <a id="m"></a>

### [Mailbox Namespace — Per-WEC Delivery Inbox](/docs/overview/architecture) <a id="mailbox-namespace"></a>

A dedicated namespace created inside the ITS for each registered WEC where manifests destined for that cluster are placed as ManifestWork objects.

* **Real-Life Analogy:** A dedicated, labeled pigeonhole cubby in an office mailroom designated for a specific branch office's mail.
* **Why It Matters:** Isolates cluster delivery pipelines so clusters cannot interfere with or see each other's workloads.

### [ManagedCluster — OCM Registered Spoke Cluster](/docs/overview/architecture) <a id="managedcluster"></a>

An OCM custom resource inside the ITS representing a registered spoke cluster and holding its metadata, labels, and connection status.

* **Real-Life Analogy:** An official employee personnel file in HR listing employee qualifications, work location, and badge status.
* **Why It Matters:** Where cluster labels reside for BindingPolicy selectors to evaluate.

### [ManifestWork — OCM Transport Package Envelope](/docs/overview/architecture) <a id="manifestwork"></a>

An Open Cluster Management resource created in the mailbox namespace packaging Kubernetes manifests for delivery to a target spoke cluster.

* **Real-Life Analogy:** A sealed, tamper-evident courier envelope containing the blueprints and assembly instructions for a local machine.
* **Why It Matters:** Bundles individual Kubernetes YAML manifests into an atomic unit for reliable transmission.

### [Model Context Protocol (MCP)](console/architecture.md) <a id="mcp"></a>

A standard protocol for calling external tools that allows MCP-compatible AI coding agents (such as Claude Code, GitHub Copilot, Cursor, and Gemini CLI) and the Console Backend to invoke Kubernetes operations consistently.

* **Real-Life Analogy:** Standard electrical wall sockets — ensuring any compatible device can plug in and interact using the same interface without custom wiring.
* **Why It Matters:** Powers the tool execution layer shared by KubeStellar Console's MCP Bridge and external AI coding agents.

### [MCP Bridge — Console In-Process Tool Host](console/architecture.md) <a id="mcp-bridge"></a>

A child process spawned by the KubeStellar Console binary at startup that hosts the `kubestellar-ops` and `kubestellar-deploy` MCP servers in-process and exposes them over HTTP/MCP so the Backend can query cluster state.

* **Real-Life Analogy:** An internal voltage transformer built into an appliance converting wall current into the exact power needed by internal components.
* **Why It Matters:** Allows the Console Backend to query cluster state through the exact same tool implementations that AI coding agents use.

### [Multi-WEC Aggregated Status — Cross-Cluster Rollup](/docs/user-guide/usage/kubestellar-api/multi-wec-aggregated-status) <a id="multi-wec-aggregated-status"></a>

A feature that rolls up workload status across multiple execution clusters into concise conditions within the WDS.

* **Real-Life Analogy:** A school principal's attendance screen showing "98% present" instead of listing 1,500 individual student names.
* **Why It Matters:** Protects the management plane from being flooded by thousands of raw status events.

---

## O <a id="o"></a>

### [Open Cluster Management (OCM)](/docs/overview/architecture) <a id="ocm"></a>

A CNCF sandbox project providing modular multi-cluster infrastructure, used by KubeStellar as its default pluggable transport layer.

* **Real-Life Analogy:** The national highway system and postal truck fleet that provides roads and vehicles between cities.
* **Why It Matters:** Supplies the underlying spoke registration and manifest distribution protocols.

### [OCM Agent — Klusterlet Spoke Worker](/docs/overview/architecture) <a id="ocm-agent"></a>

An agent running on each Workload Execution Cluster that pulls `ManifestWork` resources from its ITS mailbox namespace and applies them locally.

* **Real-Life Analogy:** The local dockmaster at a seaport who unloads incoming cargo containers and stores them in local warehouses.
* **Why It Matters:** Enables execution clusters to pull workloads asynchronously without opening inbound firewall ports.

### [OCM Status Add-On — OSA Status Telemetry Agent](/docs/overview/ocm-status-addon) <a id="ocm-status-addon"></a>

An add-on controller and agent that extracts pod execution statuses from WECs and writes `WorkStatus` updates back to the ITS.

* **Real-Life Analogy:** A field reporter stationed at a regional news desk filing nightly dispatches back to the capital headquarters.
* **Why It Matters:** Provides feedback so the management cluster knows whether containers are healthy.

### [OpenZiti — Zero-Trust Overlay Networking](community/partners/openziti.md) <a id="openziti"></a>

An open-source zero-trust overlay networking platform (`ziti-host` and `ziti-edge-tunnel` tunnelers) covered in an actively developing KubeStellar partner integration guide for connecting the control plane to firewalled or privately networked edge clusters without public IPs or VPNs, and distributing OpenZiti identity `Secret`s via `BindingPolicy`.

* **Real-Life Analogy:** A private, identity-authenticated subterranean tunnel connecting branch offices across town, invisible to public street traffic.
* **Why It Matters:** Aims to let KubeStellar reach and orchestrate edge clusters behind strict firewalls without exposing public endpoints or opening inbound ports.

---

## P <a id="p"></a>

### [Pluggable Transport Controller — Modular Delivery Coordinator](/docs/overview/architecture) <a id="pluggable-transport"></a>

A modular controller in KubeStellar that decouples the workload definition API from the underlying transport mechanism, allowing alternative transport backends beyond OCM.

* **Real-Life Analogy:** A modular dispatch manager who can hand parcels to FedEx, DHL, or rail freight without changing box labels.
* **Why It Matters:** Ensures KubeStellar's architecture is not locked into any single transport provider.

### [Post Office Model — Asynchronous Mailbox Architecture](/docs/overview/architecture) <a id="post-office-model"></a>

The asynchronous delivery pattern where management clusters and execution clusters communicate exclusively through mailbox namespaces rather than synchronous RPC calls.

* **Real-Life Analogy:** Dropping outgoing envelopes into a roadside mailbox for couriers to collect rather than driving to each recipient's house.
* **Why It Matters:** Prevents cluster network hiccups from freezing the central management plane.

### [PostCreateHook — Automated Space Initialization Hook](/docs/contributing/packaging) <a id="postcreatehook"></a>

A cluster-scoped KubeFlex hook executed automatically after a `ControlPlane` is created to run initialization Jobs, start controllers, or install Helm charts (such as initializing OCM and installing the OCM Status Addon on an ITS, or deploying KubeStellar controllers for a WDS).

* **Real-Life Analogy:** A smart-home welcome sequence that automatically turns on utilities and configures appliances when a new suite is provisioned.
* **Why It Matters:** Automates the bootstrapping of WDS and ITS control planes without manual post-creation setup.

---

## S <a id="s"></a>

### [Space — Virtual API Server Abstraction](/docs/overview/architecture) <a id="space"></a>

An abstraction representing a Kubernetes API service that behaves like a standard kube-apiserver without managing containers directly (e.g., WDS or ITS).

* **Real-Life Analogy:** A virtual digital whiteboard where you can write and organize project sticky notes without buying physical bulletin boards.
* **Why It Matters:** Allows KubeStellar to maintain separate workspaces for definition and transport.

### [StatusCollector — Status Extraction Specification](/docs/user-guide/usage/kubestellar-api/combining-reported-state) <a id="statuscollector"></a>

A KubeStellar custom resource defining which specific fields from workloads running on remote clusters should be reported back into the WDS.

* **Real-Life Analogy:** A medical checklist for visiting nurses specifying: "Only report blood pressure and heart rate back to the doctor; ignore room temperature."
* **Why It Matters:** Keeps reporting lightweight by filtering out unneeded status noise.

---

## V <a id="v"></a>

### [vcluster — Virtual Kubernetes Cluster](kubeflex/architecture.md) <a id="vcluster"></a>

A virtual Kubernetes cluster (based on the vCluster project) running on a KubeFlex hosting cluster with an embedded etcd backend, used for lightweight control planes such as an ITS.

* **Real-Life Analogy:** A flight simulator cockpit inside an airplane hangar — you get authentic controls without needing another runway.
* **Why It Matters:** Allows KubeFlex to run isolated control planes on shared hosting cluster infrastructure.

---

## W <a id="w"></a>

### [wantSingletonReportedState — Single Cluster Pass-Through Rule](/docs/user-guide/usage/kubestellar-api/combining-reported-state) <a id="wantsingletonreportedstate"></a>

A boolean field in a `BindingPolicy` downsync clause specifying that when a workload object is distributed to a qualified WEC set of size 1, that WEC's `.status` section should be propagated directly into the `.status` of the object in the WDS.

* **Real-Life Analogy:** A live video feed from a solitary satellite — because there is only one camera, you stream it directly to the monitor without merging.
* **Why It Matters:** Makes single-cluster deployments behave like standard Kubernetes when inspecting workload `.status` in the WDS.

### [WDS — Workload Description Space](/docs/user-guide/general-setup/core-spaces/workload-description-spaces) <a id="wds"></a>

A Kubernetes API server and storage space where users author and store native workload definitions, control objects (`BindingPolicy`, `Binding`, `StatusCollector`, `CombinedStatus`, and `CustomTransform`), and returned workload status.

* **Real-Life Analogy:** An architect's master drafting table — this is where the blueprint is designed once, before being copied to individual construction sites.
* **Why It Matters:** Eliminates the tedious task of manually logging into dozens of clusters to apply and manage the same configuration repeatedly.

### [WEC — Workload Execution Cluster](/docs/user-guide/general-setup/workload-execution-clusters/about-workload-execution-clusters) <a id="wec"></a>

The actual physical, cloud, or edge Kubernetes clusters where application containers are scheduled, executed, and served to end users.

* **Real-Life Analogy:** Regional factory floors and restaurant branches where goods are physically manufactured and served to customers.
* **Why It Matters:** These are the destination compute targets that KubeStellar automatically coordinates and synchronizes.

### [WorkStatus — Execution Condition Record](/docs/overview/architecture) <a id="workstatus"></a>

A resource generated in the ITS mailbox namespace capturing the execution condition and sync status of an applied workload inside a WEC.

* **Real-Life Analogy:** A machine status beacon on a factory floor that signals green (running) or red (error) back to the maintenance dispatch room.
* **Why It Matters:** Serves as the raw telemetry source that feeds into CombinedStatus and health monitoring dashboards.
