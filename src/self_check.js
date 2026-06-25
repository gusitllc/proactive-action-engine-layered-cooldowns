/**
 * self_check.js — minimal invariant checks for the reference implementation.
 *
 * Asserts the three core invariants of the invention and exits non-zero on
 * failure. This reduces the mechanism to practice and provides a runnable
 * proof of the claimed behaviour.
 *
 *   INV-1  Per-action-TYPE cooldown suppresses duplicate CLASS enqueues
 *          (many stale items => one stale-review; second tick in-window => 0).
 *   INV-2  The role-availability gate suppresses a class BEFORE enqueue
 *          (a non-lead never enqueues team-checkin).
 *   INV-3  Config-bridge cadence drives cooldowns (changing the cooldown
 *          changes when a class may re-enqueue).
 *
 * Run:  node self_check.js
 *
 * Copyright 2026 Gus IT LLC (Florida, USA). Licensed under AGPL-3.0-or-later.
 */

'use strict';

const assert = require('assert');
const {
  ConfigBridge,
  CooldownLedger,
  createProactiveEngine,
  staleItemSource,
  peerCoordinationSource,
} = require('./proactive-engine');

const HOUR = 60 * 60 * 1000;
let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); }
  catch (e) { failures++; console.error(`  FAIL  ${name}: ${e.message}`); }
}

function buildEngine({ role, cooldowns, clockRef }) {
  const now = () => clockRef.t;
  const config = new ConfigBridge({ cooldowns });
  const ledger = new CooldownLedger(now);
  const enqueued = [];
  const queue = Array.from({ length: 6 }, (_, i) => ({
    id: `s${i}`, created_at: new Date(clockRef.t - 30 * HOUR).toISOString(),
  }));
  const teams = [{ id: 't1', name: 'T', leadId: 'a1', memberCount: 3 }];
  const engine = createProactiveEngine({
    config, ledger, now,
    sources: [
      staleItemSource(() => queue),
      peerCoordinationSource(() => teams),
    ],
    enqueue: (item) => enqueued.push(item),
  });
  engine.register({ id: 'a1', role, activityTier: 'warm' });
  return { engine, enqueued, clockRef };
}

console.log('Proactive-Action Engine — self-check\n');

// INV-1: class cooldown suppresses duplicates across items and across ticks.
check('INV-1 per-action-type cooldown suppresses class spam', () => {
  const clockRef = { t: Date.parse('2026-06-25T00:00:00Z') };
  const { engine, enqueued } = buildEngine({ role: 'lead', cooldowns: {}, clockRef });

  engine.scan(); // tick 0
  const staleAfterT0 = enqueued.filter((e) => e.type === 'stale-review').length;
  assert.strictEqual(staleAfterT0, 1, '6 stale items must yield exactly 1 stale-review at tick 0');

  clockRef.t += 2 * 60 * 1000; // +2 min, inside the 4h default cooldown
  engine.scan(); // tick 1
  const staleAfterT1 = enqueued.filter((e) => e.type === 'stale-review').length;
  assert.strictEqual(staleAfterT1, 1, 'no new stale-review inside the cooldown window');
});

// INV-2: role-availability gate suppresses team-checkin for a non-lead.
check('INV-2 role-availability gate suppresses class pre-enqueue', () => {
  const clockRef = { t: Date.parse('2026-06-25T00:00:00Z') };
  // role 'member' but the team lists this agent as lead — availability rule
  // (team-checkin -> ['lead']) must still block the 'member' role.
  const { engine, enqueued } = buildEngine({ role: 'member', cooldowns: {}, clockRef });
  engine.scan();
  const checkins = enqueued.filter((e) => e.type === 'team-checkin').length;
  assert.strictEqual(checkins, 0, 'a non-lead role must never enqueue team-checkin');

  // A lead, by contrast, does enqueue it.
  const ref2 = { t: Date.parse('2026-06-25T00:00:00Z') };
  const lead = buildEngine({ role: 'lead', cooldowns: {}, clockRef: ref2 });
  lead.engine.scan();
  assert.ok(lead.enqueued.some((e) => e.type === 'team-checkin'), 'a lead enqueues team-checkin');
});

// INV-3: config-driven cadence — a longer cooldown delays re-enqueue.
check('INV-3 config bridge drives cooldown cadence', () => {
  const clockRef = { t: Date.parse('2026-06-25T00:00:00Z') };
  // Set a tiny 1h cooldown for stale-review.
  const { engine, enqueued } = buildEngine({
    role: 'lead', cooldowns: { 'stale-review': 1 * HOUR }, clockRef,
  });
  engine.scan();                 // tick 0 -> 1 stale-review
  clockRef.t += 90 * 60 * 1000;  // +90 min > 1h cooldown
  engine.scan();                 // tick 1 -> another stale-review allowed
  const count = enqueued.filter((e) => e.type === 'stale-review').length;
  assert.strictEqual(count, 2, 'with a 1h cooldown, a re-enqueue is allowed after 90 min');
});

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
