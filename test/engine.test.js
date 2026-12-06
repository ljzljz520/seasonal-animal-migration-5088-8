/* Engine unit tests — Node, no dependencies.  Run: node test/engine.test.js */
'use strict';
const E = require('../js/engine.js');
let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL: ' + msg); }
}
function eq(a, b, msg) { ok(a === b, msg + '  (got ' + a + ', want ' + b + ')'); }

function run(w, seasons, ticks) {
  return E.runScenario(w, { seasons: seasons, ticksPerSeason: ticks || E.TICKS_PER_SEASON });
}

// 1. Conservation: individuals never appear or vanish.
(function () {
  const w = E.defaultWorld();
  const r = run(w, 8);
  eq(E.stateTotal(r.state), E.totalIndividuals(w), 'conservation after 8 seasons');
  r.records.forEach(function (rec) {
    eq(rec.reconcile.ok, true, 'reconcile ok at ' + rec.label);
  });
})();

// 2. Reconciliation: arrivals + waiting reconciles against total.
(function () {
  const w = E.defaultWorld();
  const r = run(w, 5);
  const last = r.records[r.records.length - 1];
  eq(last.reconcile.check, last.totals.all, 'arrival+waiting identity holds');
  ok(last.reconcile.ok, 'reconcile.ok true');
})();

// 3. Determinism: identical inputs produce identical records.
(function () {
  const a = run(E.defaultWorld(), 6);
  const b = run(E.defaultWorld(), 6);
  const fa = E.worldFingerprint(a.world), fb = E.worldFingerprint(b.world);
  eq(fa, fb, 'fingerprint matches for repeated input');
  eq(JSON.stringify(a.records.map(p => p.totals)), JSON.stringify(b.records.map(p => p.totals)),
     'records match for repeated input');
})();

// 4. Halving destination food delays arrival; swapping order changes who lands.
(function () {
  const base = run(E.defaultWorld(), 4);
  const w2 = E.defaultWorld(); E.halveDestinationFood(w2);
  const small = run(w2, 4);
  const baseArr = base.records[base.records.length - 1].totals.destination;
  const smallArr = small.records[small.records.length - 1].totals.destination;
  ok(smallArr < baseArr, 'halved food reduces arrivals (' + smallArr + ' < ' + baseArr + ')');

  const wa = E.defaultWorld(); E.swapArrivalOrder(wa);
  const rb = run(E.defaultWorld(), 2), ra = run(wa, 2);
  const lastB = rb.records[rb.records.length - 1].groups;
  const lastA = ra.records[ra.records.length - 1].groups;
  const firstB = E.groupOrder(E.defaultWorld())[0];
  const firstA = E.groupOrder(wa)[0];
  ok(lastA[firstA].destination > lastB[firstA].destination,
     'swapped-first group arrives faster (' + lastA[firstA].destination + ' > ' + lastB[firstA].destination + ')');
})();

// 5. Destination closure ("habitat open later than peak").
(function () {
  const w = E.defaultWorld();
  w.config.openFromSeason = 3;
  const r = run(w, 4);
  eq(r.records.filter(p => p.seasonIndex === 0).slice(-1)[0].totals.destination, 0,
     'no arrivals while destination closed');
  ok(r.records.filter(p => p.seasonIndex >= 3).slice(-1)[0].totals.destination > 0,
     'arrivals resume after opening');
  // check season 2 (open at >=3) has zero dest arrivals
  eq(r.records.filter(p => p.seasonIndex === 2).slice(-1)[0].totals.destination, 0,
     'closed season 2: still no arrivals');
})();

// 6. Close all exits, then open narrowest -> queued passage resumes.
(function () {
  const w = E.defaultWorld();
  // add a second exit corridor so "narrowest" is meaningful
  w.corridors.push({ id: 'c3', role: 'exit', name: '北出口', from: 'pass', to: 'east',
    dry: { capacity: 9, open: true }, wet: { capacity: 11, open: true } });
  E.closeAllExits(w);
  const closed = run(E.clone(w), 3);
  eq(closed.records[closed.records.length - 1].totals.destination, 0, 'all exits closed -> zero arrivals');
  // animals fill the stopover while exits are shut
  ok(closed.records[closed.records.length - 1].totals.stopover > 0, 'stopover fills while exits shut');
  const n = E.openNarrowestExit(w);
  ok(n && n.capacity === 9, 'narrowest exit identified (cap 9)');
  const opened = run(w, 3);
  ok(opened.records.filter(p => p.seasonIndex === 1).slice(-1)[0].totals.destination > 0,
     'opening narrowest exit resumes arrivals in season 1');
  // and the narrow exit bounds per-season arrivals (never more than its capacity per season)
  const perSeason = opened.records.filter(p => p.seasonIndex === 0).slice(-1)[0].totals.destination;
  ok(perSeason <= n.capacity, 'narrow exit caps seasonal arrivals (' + perSeason + ' <= ' + n.capacity + ')');
})();

// 7. Boundary shrink limits effective destination patches.
(function () {
  const w = E.defaultWorld();
  eq(E.effectiveDestPatches(w, 0), Math.min(w.config.boundaryPatches, w.grasslands[2].dry.patches),
     'effective patches = min(boundary, season patches)');
  w.config.boundaryPatches = 2;
  eq(E.effectiveDestPatches(w, 0), 2, 'boundary shrink bounds patches');
  // carrying capacity must track the effective patches for destination
  const c2 = E.carryingCapacity(w, 0);
  const wFull = E.defaultWorld(); wFull.config.boundaryPatches = 7;
  const c1 = E.carryingCapacity(wFull, 0);
  ok(c2 < c1, 'shrinking destination boundary lowers carrying capacity');
})();

// 8. Dual exhaustion: hold vs detour differ; detour fires only when congested.
(function () {
  const mk = function (policy) {
    const w = E.defaultWorld();
    w.grasslands[1].dry.patches = 1; w.grasslands[1].dry.foodPerPatch = 4;
    w.grasslands[1].wet.patches = 1; w.grasslands[1].wet.foodPerPatch = 5;
    w.corridors[0].dry.capacity = 8; w.corridors[0].wet.capacity = 8;
    w.grasslands[2].dry.patches = 1; w.grasslands[2].dry.foodPerPatch = 6;
    w.grasslands[2].wet.patches = 1; w.grasslands[2].wet.foodPerPatch = 6;
    w.config.policy = policy;
    return w;
  };
  const hold = run(mk('hold'), 4);
  const det = run(mk('detour'), 4);
  const hLast = hold.records[hold.records.length - 1].totals;
  const dLast = det.records[det.records.length - 1].totals;
  eq(hLast.detour, 0, 'hold policy never detours');
  ok(dLast.detour > 0, 'detour policy produces detours under dual exhaustion');
  ok(dLast.queue < hLast.queue, 'detour reduces stranded queue (' + dLast.queue + ' < ' + hLast.queue + ')');
  ok(E.stateTotal(det.state) === det.records[0].totals.all, 'detour run conserves individuals');
})();

// 9. Season snapshots show three checkpoints for one season.
(function () {
  const r = run(E.defaultWorld(), 3);
  ok(r.snapshots.length === 3, 'one snapshot per season');
  r.snapshots.forEach(s => {
    eq(s.sameSeason, true, 'snapshot flagged same-season');
    eq(s.origin + s.queue + s.corridor + s.stopover + s.destination,
       r.records.filter(p => p.seasonIndex === s.seasonIndex).slice(-1)[0].totals.all,
       'five checkpoint fields sum to same season total');
    eq(s.startSide, s.origin + s.queue, 'start side = origin + queue');
  });
})();

// 10. Return-route off by default; enabling it creates a return leg that
//     conserves individuals and keeps the forward regressions intact.
(function () {
  const w0 = E.defaultWorld();
  const off = run(w0, 4);
  eq(off.records[off.records.length - 1].totals.returning, 0, 'return leg off by default');
  eq(off.records[off.records.length - 1].totals.home, 0, 'no homing while return off');

  const w = E.defaultWorld();
  E.toggleReturnRoute(w, true);
  const r = run(w, 4);
  const t = r.records[r.records.length - 1].totals;
  ok(t.home > 0, 'return route sends individuals home (' + t.home + ')');
  eq(E.stateTotal(r.state), E.totalIndividuals(w), 'return route conserves individuals');
  r.records.forEach(function (rec) { eq(rec.reconcile.ok, true, 'reconcile ok with return leg at ' + rec.label); });
})();

// 11. Quota vs inventory acceptance: inventory admits by stopover stock.
(function () {
  const quotaW = E.defaultWorld();
  E.toggleReturnRoute(quotaW, true);
  E.setReturnMode(quotaW, 'quota');
  E.setReturnQuota(quotaW, 12);
  const q = run(quotaW, 4);
  const qHome = q.records[q.records.length - 1].totals.home;

  const invW = E.defaultWorld();
  E.toggleReturnRoute(invW, true);
  E.setReturnMode(invW, 'inventory');
  E.setReturnQuota(invW, 12);
  // starve the stopover so its per-season stock caps return admission
  invW.grasslands[1].dry.patches = 1; invW.grasslands[1].dry.foodPerPatch = 2;
  invW.grasslands[1].wet.patches = 1; invW.grasslands[1].wet.foodPerPatch = 2;
  const inv = run(invW, 4);
  const iHome = inv.records[inv.records.length - 1].totals.home;
  ok(iHome < qHome, 'inventory admits fewer than quota when stock is low (' + iHome + ' < ' + qHome + ')');
  eq(E.returnCapacity(invW, 0).allowed <= 2, true, 'inventory capacity bounded by stopover stock');
})();

// 12. Return route needs the three grasslands receptive in the season.
(function () {
  const w = E.defaultWorld();
  E.toggleReturnRoute(w, true);
  E.toggleGrassReturnOpen(w, 'east', 'dry', false);
  const rc = E.returnCapacity(w, 0);
  eq(rc.allowed, 0, 'closed destination return toggle blocks dry-season return');
  ok(E.returnCapacity(w, 1).allowed > 0, 'wet season still open for return');
  E.toggleGrassReturnOpen(w, 'pass', 'wet', false);
  eq(E.returnCapacity(w, 1).allowed, 0, 'closed stopover blocks wet-season return');
})();

// 13. Journeys: independent identities, two-season cumulative arrivals and
//     missed-breeding counts.
(function () {
  const w = E.defaultWorld();
  E.toggleReturnRoute(w, true);
  E.setReturnQuota(w, 12);
  const r = run(w, 4);
  const last = r.records[r.records.length - 1];
  ok(last.journey.outbound > 0, 'outbound journeys recorded');
  ok(last.journey.ret > 0, 'return journeys recorded (' + last.journey.ret + ')');
  const retJourneys = last.journeys.filter(function (j) { return j.direction === 'return'; });
  ok(retJourneys.length > 0, 'return journeys carry their own ids');
  // a return journey that departs while prior-season stragglers remain records
  // the queue it encountered.
  ok(retJourneys.some(function (j) { return j.encounteredQueue > 0; }),
     'return journey records encountered prior queue');
  // two-season cumulative check
  const cum = E.twoSeasonCumulative(r.records, 1);
  ok(cum.ok, 'two-season window available');
  ok(cum.windowArrived >= 0, 'window arrived computed');
  ok(cum.missed >= 0, 'missed-breeding computed for window end');
  // cumulative arrival counter is non-decreasing across the window
  const endA = r.records.filter(function (p) { return p.seasonIndex === 1; }).slice(-1)[0].totals.destination;
  const endB = r.records.filter(function (p) { return p.seasonIndex === 2; }).slice(-1)[0].totals.destination;
  ok(endB >= endA, 'cumulative destination arrivals do not decrease');
})();

// 14. Seeded attribution: pinned to concrete patches, sums to community count,
//     same seed reproduces the same placement.
(function () {
  const w = E.defaultWorld();
  const r = run(w, 3);
  const groups = r.records.filter(function (p) { return p.seasonIndex === 1; }).slice(-1)[0].groups;
  const a = E.communityAttribution(E.clone(w), { seasonIndex: 1, groups: groups });
  eq(a.grassSum, a.total, 'per-grassland attribution sums to community total');
  ok(a.territories.every(function (t) { return t.cells.length === t.patches; }),
     'each grassland gets its active patch count');
  const b = E.communityAttribution(E.clone(w), { seasonIndex: 1, groups: groups });
  eq(JSON.stringify(a.perGrass), JSON.stringify(b.perGrass), 'same seed reproduces placement');
  // changing exactly one condition (seed) shifts placement, not the total
  const c = E.communityAttribution(E.clone(w), { seasonIndex: 1, groups: groups, seed: 999 });
  eq(c.grassSum, a.grassSum, 'one-condition change keeps community total');
  ok(JSON.stringify(c.territories.map(function (t) { return t.cells; })) !==
     JSON.stringify(a.territories.map(function (t) { return t.cells; })), 'seed change re-pins patches');
})();

// 15. Close old corridor + open alternate: emigrated / arrived / stranded.
(function () {
  const w = E.defaultWorld();
  // alternate exit added so closing the old one leaves a route open
  w.corridors.push({ id: 'c3', role: 'exit', name: '北出口', from: 'pass', to: 'east',
    dry: { capacity: 20, open: true }, wet: { capacity: 24, open: true } });
  E.setCorridorOpen(w, 'c2', false);         // close old exit
  E.setCorridorOpen(w, 'c3', true);          // open alternate
  const r = run(w, 4);
  const d = E.scenarioDigest(w, r.state);
  eq(d.origin + d.all, E.totalIndividuals(w) - 0, 'digest totals stay conserved-ish');
  ok(d.emigrated > 0, 'emigration recorded (' + d.emigrated + ')');
  ok(d.arrived > 0, 'arrivals through alternate exit recorded (' + d.arrived + ')');
  ok(d.stranded >= 0, 'stranded mass recorded (' + d.stranded + ')');
  eq(E.stateTotal(r.state), E.totalIndividuals(w), 'corridor swap conserves individuals');
})();

// 16. Read/write guard: partially-written state and legacy world normalize.
(function () {
  const w = E.defaultWorld();
  const raw = { seasonIndex: 2, groups: { A: { origin: 10 }, B: { origin: 5, destination: 2 } } };
  const st = E.normalizeState(raw, w);
  ok(st.groups.A.stopover === 0 && st.groups.A.returning === 0, 'missing buckets filled to zero');
  ok(Array.isArray(st.journeys), 'journeys array created');
  E.applyTick(w, st);
  eq(E.stateTotal(st), 17, 'normalized state conserves written individuals');
  // legacy world without returnRoute backfills defaults
  const legacy = E.defaultWorld();
  delete legacy.config.returnRoute;
  legacy.grasslands.forEach(function (g) { delete g.dry.returnOpen; delete g.wet.returnOpen; });
  E.ensureWorld(legacy);
  eq(legacy.config.returnRoute.enabled, false, 'legacy world gets disabled return route');
  eq(legacy.grasslands[0].dry.returnOpen, true, 'legacy grassland gets open return toggle');
})();


console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
