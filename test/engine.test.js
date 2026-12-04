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

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
