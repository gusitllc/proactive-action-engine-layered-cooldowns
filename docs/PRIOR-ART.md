# Prior-Art Landscape

*Companion to [../DEFENSIVE-PUBLICATION.md](../DEFENSIVE-PUBLICATION.md). This document expands the prior-art analysis and states an explicit honesty attestation about the limits of the searches behind it.*

---

## 1. Purpose

This publication does not claim invention *ex nihilo*. It builds on a body of well-established primitives and isolates a specific, combinable contribution. This document separates the **well-trodden** ground (named explicitly so the contribution is not overstated) from the **candidate-novel** combination that the defensive publication seeks to protect as public prior art.

## 2. Well-trodden ground (NOT claimed in isolation)

| Area | Representative prior art | What it establishes |
|---|---|---|
| Time-driven scheduling | Unix `cron`, Quartz Scheduler, Kubernetes `CronJob` | Periodic firing of predetermined jobs at predetermined times. |
| Workflow orchestration | Apache Airflow, Temporal, Argo Workflows | Typed tasks, DAG dependencies, retries, exponential backoff, idempotency keys. |
| Rate limiting | Token-bucket / leaky-bucket algorithms; API-gateway throttles | Bounding the frequency of *requests*. |
| Reactive agents | ReAct, tool-calling LLM agents, AutoGPT-style planners | Acting on inbound observations/goals with typed tool calls; enqueue-then-execute separation. |
| Deliberative agents | BDI (Belief–Desire–Intention); PRS, Jadex | Intrinsic desires producing intentions through deliberation. |
| Alerting hygiene | Alertmanager grouping/inhibition; notification snooze/digest | Suppressing/grouping duplicate notifications. |
| Reminders | PM-tool deadline reminders | Firing a reminder as a deadline approaches. |
| Config externalisation | Twelve-Factor "config in environment" | Separating tunable policy from code. |

Each of these, alone, is prior art and is **not** part of the claimed contribution.

## 3. Candidate-novel synthesis (the contribution)

The contribution is the **specific combination** of three features under one control loop:

1. **Single-pass, multi-source semantic fusion.** Within one scan tick, semantically distinct sources (deadline, stale-item, pattern/remediation, peer-coordination) each emit typed candidate actions that are then filtered *as a set*. This is not cron (no discovery), not Airflow (no idle-time self-generation), not BDI (no concrete operational cooldown control).

2. **Per-action-TYPE (class-level) layered cooldown.** The cooldown is keyed on the *action class*, not the item and not the request. One cooldown spans all instances of a class (ten stale items → one nudge). This differs from per-task backoff (Airflow), per-item dedup, and per-request rate limiting (token bucket). An optional per-item key may be *layered beneath* it.

3. **Pre-LLM, role-keyed availability gate.** Whole action classes are suppressed for personas whose role does not permit them, decided *before any model invocation* — saving inference cost, not merely deferring it.

## 4. Prior-Art Delta Table

| Prior source | What it has | What it LACKS | What THIS adds |
|---|---|---|---|
| Cron / K8s CronJob | Periodic firing of fixed jobs | Discovery of *what* to do; source fusion; class cooldown; role gate | Single tick discovering typed candidates from many sources, filtered by class-cooldown + role |
| Airflow / Temporal | Typed tasks, retries, per-instance backoff | Idle-time self-generation; per-*class* cooldown; pre-inference role gate | Class-level cooldown over all instances; gating before any LLM/tool call |
| Token-bucket limiter | Bounds request frequency | Keyed on requests not classes; call-time not pre-generation; no role dimension | Cooldown keyed on action-type during candidate filtering, layered with role availability |
| ReAct / tool-calling agent | Reactive typed tool calls | Trigger-free initiation; cooldown over self-generated classes | Idle-time initiation with class cooldowns + role gates into the same execution loop |
| BDI architectures | Desires → intentions | Operational per-action-type cooldown; config-bridge cadence; single-pass scan contract | Concrete configurable loop turning multi-source signals into bounded intentions |
| Alertmanager grouping | Suppress/group duplicate alerts | Operates on alerts not agent work candidates; no role gate; post-hoc | Suppression of candidate work *classes* pre-generation, keyed on persona role |
| PM deadline reminders | Fires reminders near deadlines | Single source; per-item; no fusion; no role gate | Deadline source as one of several fused sources under a unified two-gate filter |

## 5. Honesty Attestation

The prior-art searches behind this document are **directional, not exhaustive**. They reflect a good-faith review of widely-known scheduling, orchestration, rate-limiting, and agent-architecture literature and products, but:

- **No** formal freedom-to-operate (FTO) analysis was performed.
- **No** professional novelty/patentability search by qualified counsel or a search firm is asserted.
- The novelty characterisation is offered to **delineate the contribution** and to function as **defensive prior art**, not as a legal opinion.

It remains possible that closer prior art exists. The value of this publication does not depend on the contribution being absolutely novel — it depends on the disclosure being **public, dated, and enabling**, which is sufficient to establish prior art and to keep the described combination freely practiceable.
