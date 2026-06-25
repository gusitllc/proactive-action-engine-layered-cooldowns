/**
 * proactive-engine.js
 * ───────────────────────────────────────────────────────────────────────────
 * Illustrative, clean-room reference implementation of the
 * "Proactive-Action Engine with Layered Cooldowns".
 *
 * This file is original and self-contained (Node.js standard library only).
 * It is published as part of a DEFENSIVE PUBLICATION to demonstrate the novel
 * mechanism — NOT production code, and containing no proprietary source.
 *
 * The novel mechanism it demonstrates:
 *
 *   1. SINGLE-PASS MULTI-SOURCE SCAN: per scan tick, a plurality of
 *      heterogeneous signal sources each emit typed candidate actions, which
 *      are aggregated into one candidate set.
 *
 *   2. PRE-LLM ROLE-AVAILABILITY GATE: each candidate is checked against a
 *      role-availability rule BEFORE any (here stubbed) model invocation, so a
 *      class disallowed for an agent's role costs nothing.
 *
 *   3. PER-ACTION-TYPE ("layered") COOLDOWN: the cooldown is keyed on the
 *      action TYPE (class), not the item — a single cooldown spans all
 *      instances of a class. An optional per-item key may be layered beneath.
 *
 *   4. CONFIG-BRIDGE CADENCE: scan interval, per-type cooldowns, and per-type
 *      allowed roles are read from an injected configuration bridge.
 *
 *   5. ENQUEUE-ONLY: the engine never executes; it only enqueues items for a
 *      separate cognitive loop to consume.
 *
 * Copyright 2026 Gus IT LLC (Florida, USA). Licensed under AGPL-3.0-or-later.
 */

'use strict';

// ── Configuration bridge ────────────────────────────────────────────────────
// Externalises cadence/policy. In a real deployment this would read from env,
// a config service, or Helm values. Here it is a small in-memory object.

class ConfigBridge {
  constructor(config = {}) {
    this._scanIntervalMs = config.scanIntervalMs ?? 120_000;
    // Per-action-TYPE cooldown durations (ms). The keys are action CLASSES.
    this._cooldowns = Object.assign(
      {
        'deadline-reminder': 60 * 60 * 1000, //  1 h
        'stale-review': 4 * 60 * 60 * 1000, //  4 h
        'self-improvement': 12 * 60 * 60 * 1000, // 12 h
        'team-checkin': 8 * 60 * 60 * 1000, //  8 h
      },
      config.cooldowns || {},
    );
    // Per-action-TYPE allowed roles. Empty/absent => available to all roles.
    this._availability = Object.assign(
      { 'team-checkin': ['lead'] },
      config.availability || {},
    );
    this._deadlineWarningMs = config.deadlineWarningMs ?? 4 * 60 * 60 * 1000;
    this._staleItemHours = config.staleItemHours ?? 24;
  }

  get scanIntervalMs() { return this._scanIntervalMs; }
  get deadlineWarningMs() { return this._deadlineWarningMs; }
  get staleItemHours() { return this._staleItemHours; }

  /** Cooldown for an action CLASS (type), in ms. Defaults to 0 (no cooldown). */
  cooldownFor(type) { return this._cooldowns[type] ?? 0; }

  /** Roles permitted to perform an action class. Empty => all roles allowed. */
  rolesFor(type) { return this._availability[type] || []; }
}

// ── Cooldown ledger ─────────────────────────────────────────────────────────
// Per-(agent, TYPE) last-execution timestamp. The composite key is the crux:
// it is keyed on the action CLASS, never on the individual item.

class CooldownLedger {
  constructor(now = () => Date.now()) {
    this._now = now;
    this._last = new Map(); // agentId -> Map(type -> lastExecutedAtMs)
  }

  _key(agentId) {
    if (!this._last.has(agentId)) this._last.set(agentId, new Map());
    return this._last.get(agentId);
  }

  lastExecuted(agentId, type) {
    return this._key(agentId).get(type) ?? null;
  }

  markExecuted(agentId, type) {
    this._key(agentId).set(type, this._now());
  }

  /** Has enough time elapsed since the last enqueue of this CLASS? */
  cooldownPassed(agentId, type, cooldownMs) {
    const last = this.lastExecuted(agentId, type);
    if (last === null) return true;
    return this._now() - last >= cooldownMs;
  }

  snapshot() {
    const out = {};
    for (const [agentId, m] of this._last) out[agentId] = Object.fromEntries(m);
    return out;
  }
}

// ── The engine ──────────────────────────────────────────────────────────────

/**
 * @param {object} opts
 * @param {ConfigBridge} opts.config
 * @param {CooldownLedger} opts.ledger
 * @param {Array<{type:string, scan:(agent)=>Array}>} opts.sources  signal sources
 * @param {(item)=>void} opts.enqueue   work-queue sink (enqueue-only contract)
 * @param {(event)=>void} [opts.emit]   observability event sink
 * @param {()=>number} [opts.now]
 * @param {(level,msg)=>void} [opts.log]
 */
function createProactiveEngine(opts) {
  const {
    config, ledger, sources, enqueue,
    emit = () => {},
    now = () => Date.now(),
    log = () => {},
  } = opts;

  const registered = new Map(); // agentId -> agent descriptor {id, role, activityTier}
  let timer = null;

  function register(agent) { registered.set(agent.id, agent); }
  function unregister(agentId) { registered.delete(agentId); }

  // ── gate 1: pre-LLM role-availability ──
  function availabilityPasses(role, type) {
    const allowed = config.rolesFor(type);
    return allowed.length === 0 || allowed.includes(role);
  }

  // ── gate 2: per-action-TYPE cooldown ──
  function cooldownPasses(agentId, type) {
    return ledger.cooldownPassed(agentId, type, config.cooldownFor(type));
  }

  /**
   * One scan pass. Returns an array of decision records (for inspection):
   *   { agentId, type, decision: 'enqueued'|'dropped:role'|'dropped:cooldown' }
   */
  function scan() {
    const decisions = [];

    for (const agent of registered.values()) {
      // R8: skip idle / cold agents entirely.
      if (agent.activityTier === 'cold') continue;

      try {
        // R1: single-pass multi-source scan -> aggregated candidate set.
        const candidates = [];
        for (const source of sources) {
          try {
            const emitted = source.scan(agent, { config, now }) || [];
            for (const c of emitted) candidates.push(c);
          } catch (err) {
            // R7: a failing source emits nothing; the scan continues.
            log('error', `[source ${source.type}] ${err.message}`);
          }
        }

        // Filter the candidate set through both gates.
        for (const cand of candidates) {
          const type = cand.type;

          // Gate 1 BEFORE any model call (R4): role availability.
          if (!availabilityPasses(agent.role, type)) {
            decisions.push({ agentId: agent.id, type, decision: 'dropped:role' });
            continue;
          }

          // Gate 2: per-action-TYPE cooldown (R3) — the inventive keystone.
          if (!cooldownPasses(agent.id, type)) {
            decisions.push({ agentId: agent.id, type, decision: 'dropped:cooldown' });
            continue;
          }

          // R6: enqueue ONLY — never execute here.
          enqueue({
            agentId: agent.id,
            type,
            channel: 'proactive',
            source_app: 'proactive-engine',
            priority: cand.priority || 'normal',
            subject: cand.subject,
            body: cand.body,
            metadata: cand.metadata || {},
            created_at: new Date(now()).toISOString(),
          });
          ledger.markExecuted(agent.id, type); // set last(agent, TYPE)=now
          emit({ event: 'proactive:action', agentId: agent.id, type, ts: now() });
          decisions.push({ agentId: agent.id, type, decision: 'enqueued' });
        }
      } catch (err) {
        // R7: a failing agent scan does not abort the fleet scan.
        log('error', `[agent ${agent.id}] ${err.message}`);
      }
    }

    return decisions;
  }

  function start() {
    if (timer) return;
    timer = setInterval(scan, config.scanIntervalMs);
    if (timer.unref) timer.unref();
    log('info', `[proactive] started (interval=${config.scanIntervalMs}ms)`);
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function status() {
    return {
      registeredAgents: registered.size,
      scanning: !!timer,
      scanIntervalMs: config.scanIntervalMs,
    };
  }

  return Object.freeze({ register, unregister, scan, start, stop, status });
}

// ── Illustrative signal sources ─────────────────────────────────────────────
// Each emits zero or more TYPED candidate actions for one agent.

/** Deadline source: emits a deadline-reminder when a goal is within the window. */
function deadlineSource(getGoals) {
  return {
    type: 'deadline-reminder',
    scan(agent, { config, now }) {
      const out = [];
      const goals = getGoals(agent.id) || [];
      for (const g of goals) {
        if (!g.deadline) continue;
        const remaining = new Date(g.deadline).getTime() - now();
        if (remaining <= 0 || remaining > config.deadlineWarningMs) continue;
        out.push({
          type: 'deadline-reminder',
          subject: `Deadline approaching: ${g.title}`,
          body: `"${g.title}" is due in ${Math.round(remaining / 60_000)} min.`,
          priority: remaining <= 60 * 60 * 1000 ? 'urgent' : 'high',
          metadata: { goalId: g.id, deadline: g.deadline },
        });
      }
      return out;
    },
  };
}

/**
 * Stale-item source: emits AT MOST ONE stale-review candidate for the CLASS,
 * regardless of how many stale items exist (Claim 12). The count rides along
 * in metadata.
 */
function staleItemSource(getQueue) {
  return {
    type: 'stale-review',
    scan(agent, { config, now }) {
      const items = getQueue(agent.id) || [];
      const cutoff = now() - config.staleItemHours * 60 * 60 * 1000;
      const stale = items.filter((i) => new Date(i.created_at || 0).getTime() < cutoff);
      if (stale.length < 3) return [];
      return [{
        type: 'stale-review',
        subject: `${stale.length} stale items in your queue`,
        body: `You have ${stale.length} items pending over ${config.staleItemHours}h.`,
        priority: 'normal',
        metadata: { staleCount: stale.length },
      }];
    },
  };
}

/** Pattern/remediation source: emits a self-improvement candidate. */
function patternSource(getPatterns) {
  return {
    type: 'self-improvement',
    scan(agent) {
      const pats = (getPatterns(agent.id) || []).filter((p) => p.remediation);
      if (pats.length === 0) return [];
      const p = pats[0];
      return [{
        type: 'self-improvement',
        subject: `Strategy suggestion: ${p.type}`,
        body: p.remediation,
        priority: 'low',
        metadata: { patternId: p.id, patternType: p.type },
      }];
    },
  };
}

/** Peer-coordination source: emits team-checkin (gated to leads downstream). */
function peerCoordinationSource(getTeams) {
  return {
    type: 'team-checkin',
    scan(agent) {
      const teams = (getTeams(agent.id) || []).filter((t) => t.leadId === agent.id);
      return teams.map((t) => ({
        type: 'team-checkin',
        subject: `Team check-in: ${t.name}`,
        body: `As lead of "${t.name}" (${t.memberCount} members), request status.`,
        priority: 'low',
        metadata: { teamId: t.id, memberCount: t.memberCount },
      }));
    },
  };
}

module.exports = {
  ConfigBridge,
  CooldownLedger,
  createProactiveEngine,
  deadlineSource,
  staleItemSource,
  patternSource,
  peerCoordinationSource,
};
