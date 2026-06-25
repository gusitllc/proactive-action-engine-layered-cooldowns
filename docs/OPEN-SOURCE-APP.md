# Planned Open-Source Reference App

*This defensive publication is intended to seed one small, self-contained open-source reference application. This document describes what that app does, its minimal architecture, how each part maps to the invention, and a generic Kubernetes/AKS deployment sketch. No internal cluster identifiers, namespaces, registries, or hostnames appear here.*

---

## 1. What the app does

**`proactive-engine-demo`** is a runnable service that hosts the Proactive-Action Engine over a small synthetic fleet of agents. It:

- Runs the scan loop on a configurable interval.
- Hosts four signal sources (deadline, stale-item, pattern/remediation, peer-coordination) over a simple in-memory or SQLite-backed state.
- Applies the **role-availability gate** and the **per-action-type layered cooldown gate** before enqueuing.
- Exposes a tiny HTTP dashboard/API showing, per tick: candidates emitted, which gate dropped each, which were enqueued, and the current cooldown ledger.
- Emits structured `proactive:action` events to stdout for observability.

The app is a teaching/reference artifact: it demonstrates the mechanism end-to-end and is safe to fork as a starting point for a production engine.

## 2. Minimal architecture

```mermaid
flowchart LR
    subgraph App[proactive-engine-demo]
      direction TB
      API[HTTP API / Dashboard]
      ENG[Proactive Engine<br/>scan loop + 2 gates]
      SRC[4 Signal Sources]
      LED[(Cooldown Ledger<br/>in-mem or SQLite)]
      CFG[Config Bridge<br/>env / config file]
      ENG --> SRC
      ENG --> LED
      CFG --> ENG
      ENG --> QUEUE[(Work Queue<br/>in-mem or SQLite)]
      API --> ENG
      API --> QUEUE
    end
    OPS[Operator / Browser] --> API
    QUEUE --> CONSUMER[Stub Cognitive Loop<br/>logs 'acted on item']
```

Components:

| Component | Responsibility | Maps to invention |
|---|---|---|
| Config bridge | Provides interval, per-type cooldowns, per-type allowed roles, look-ahead window, staleness threshold from env/file | R5; Claims 5, 14 |
| Signal sources | Emit typed candidate actions in a single pass | R1, R2; Claims 2, 12, 13 |
| Availability gate | Pre-LLM `(role, type)` permission check | R4; Claims 3, 6 |
| Cooldown gate + ledger | Per-(agent, type) class-level cooldown | R3, R10; Claims 1, 4, 7 |
| Enqueuer | Writes survivors to the work queue, emits events | R6, R9; Claims 8, 11 |
| Stub cognitive loop | Consumes queue items; logs that it "acted" | R6; Claim 8 |

## 3. How it maps to the invention

The demo is a faithful, minimal embodiment of Claim 1: a single-pass multi-source scan whose candidates pass a role-availability gate then a **per-action-type** cooldown gate, enqueuing only survivors. The dashboard makes the inventive behaviour observable: changing `cooldown.stale-review` in config visibly changes how often the `stale-review` *class* can be enqueued regardless of how many stale items exist (Claim 12), and toggling a persona's role visibly suppresses `team-checkin` *before* any (stubbed) model call (Claim 6).

## 4. Deployment sketch (generic Kubernetes / AKS)

> Generic and illustrative. Replace placeholders like `<your-registry>` and `<your-namespace>`. No real identifiers are included.

**Container build:**

```bash
docker build -t <your-registry>/proactive-engine-demo:1.0 .
docker push <your-registry>/proactive-engine-demo:1.0
```

**Deployment (`k8s/deployment.yaml`):**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: proactive-engine-demo
spec:
  replicas: 1
  selector:
    matchLabels: { app: proactive-engine-demo }
  template:
    metadata:
      labels: { app: proactive-engine-demo }
    spec:
      containers:
        - name: app
          image: <your-registry>/proactive-engine-demo:1.0
          ports: [{ containerPort: 8080 }]
          env:
            - name: SCAN_INTERVAL_MS
              value: "120000"
            - name: COOLDOWN_STALE_REVIEW_MS
              value: "14400000"
            - name: COOLDOWN_DEADLINE_REMINDER_MS
              value: "3600000"
            - name: AVAILABILITY_TEAM_CHECKIN_ROLES
              value: "lead"
          readinessProbe:
            httpGet: { path: /healthz, port: 8080 }
---
apiVersion: v1
kind: Service
metadata:
  name: proactive-engine-demo
spec:
  selector: { app: proactive-engine-demo }
  ports: [{ port: 80, targetPort: 8080 }]
```

**Apply:**

```bash
kubectl apply -n <your-namespace> -f k8s/deployment.yaml
kubectl rollout status -n <your-namespace> deployment/proactive-engine-demo
```

**Helm alternative:** a minimal chart can template the same Deployment/Service with `values.yaml` exposing `scanIntervalMs`, the per-type cooldowns, and per-type availability roles — making the engine's cadence tunable via `helm upgrade --set` (R5).

## 5. Roadmap

1. Persistable cooldown ledger (SQLite/Postgres) for restart-correct cooldowns (R10).
2. A pluggable source SDK so third parties can add signal sources.
3. A minimum-cooldown floor and config-change audit (anti-tamper, §11).
4. An evaluation harness implementing the methodology in the whitepaper §13.
5. Priority-aware queue backpressure.
