/**
 * demo.js — a runnable scenario for the Proactive-Action Engine.
 *
 * Prints, per scan tick, which candidates were emitted, which gate dropped
 * each, and which were enqueued — making the per-action-type ("layered")
 * cooldown behaviour visible (many stale items => ONE stale-review enqueue;
 * a second tick within the cooldown window => zero).
 *
 * Run:  node demo.js
 *
 * Copyright 2026 Gus IT LLC (Florida, USA). Licensed under AGPL-3.0-or-later.
 */

'use strict';

const {
  ConfigBridge,
  CooldownLedger,
  createProactiveEngine,
  deadlineSource,
  staleItemSource,
  patternSource,
  peerCoordinationSource,
} = require('./proactive-engine');

// A controllable clock so the demo is deterministic.
let CLOCK = Date.parse('2026-06-25T09:00:00Z');
const now = () => CLOCK;
const advance = (ms) => { CLOCK += ms; };

const HOUR = 60 * 60 * 1000;

// ── Synthetic state ──────────────────────────────────────────────────────────
const goals = {
  'agent-bob': [
    { id: 'g1', title: 'Submit Q3 plan', deadline: new Date(CLOCK + 50 * 60 * 1000).toISOString() },
  ],
  'agent-ana': [],
};

const queues = {
  // 7 stale items (created 30h ago) — should still yield ONLY ONE stale-review.
  'agent-ana': Array.from({ length: 7 }, (_, i) => ({
    id: `a${i}`, created_at: new Date(CLOCK - 30 * HOUR).toISOString(),
  })),
  'agent-bob': Array.from({ length: 7 }, (_, i) => ({
    id: `b${i}`, created_at: new Date(CLOCK - 30 * HOUR).toISOString(),
  })),
};

const patterns = { 'agent-ana': [], 'agent-bob': [] };

const teams = {
  'agent-ana': [{ id: 't1', name: 'Platform', leadId: 'agent-ana', memberCount: 4 }],
  'agent-bob': [], // bob is a member, not a lead
};

// ── Wiring ───────────────────────────────────────────────────────────────────
const config = new ConfigBridge({ scanIntervalMs: 120_000 });
const ledger = new CooldownLedger(now);
const enqueued = [];

const engine = createProactiveEngine({
  config,
  ledger,
  now,
  sources: [
    deadlineSource((id) => goals[id]),
    staleItemSource((id) => queues[id]),
    patternSource((id) => patterns[id]),
    peerCoordinationSource((id) => teams[id]),
  ],
  enqueue: (item) => enqueued.push(item),
  emit: () => {},
  log: (lvl, msg) => console.log(`  [${lvl}] ${msg}`),
});

engine.register({ id: 'agent-ana', role: 'lead', activityTier: 'warm' });
engine.register({ id: 'agent-bob', role: 'member', activityTier: 'warm' });

function printTick(label, decisions) {
  console.log(`\n=== ${label} (t=${new Date(CLOCK).toISOString()}) ===`);
  for (const d of decisions) {
    console.log(`  ${d.agentId.padEnd(10)} ${d.type.padEnd(18)} -> ${d.decision}`);
  }
}

// ── Tick 0 ───────────────────────────────────────────────────────────────────
printTick('TICK 0', engine.scan());

// ── Tick 1: +2 min — within every cooldown window ────────────────────────────
advance(2 * 60 * 1000);
printTick('TICK 1 (+2 min)', engine.scan());

// ── Tick 2: +5 h — stale-review cooldown (4h) has elapsed, others not ─────────
advance(5 * HOUR);
printTick('TICK 2 (+5 h total)', engine.scan());

console.log('\n--- Enqueued items ---');
for (const it of enqueued) {
  console.log(`  ${it.agentId.padEnd(10)} ${it.type.padEnd(18)} "${it.subject}"`);
}
console.log('\nLedger snapshot:', JSON.stringify(ledger.snapshot(), null, 2));
