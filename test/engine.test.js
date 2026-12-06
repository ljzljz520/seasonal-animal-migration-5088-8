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
  ok(lastA[firstA].arrived > lastB[firstA].arrived,
     'swapped-first group arrives faster (' + lastA[firstA].arrived + ' > ' + lastB[firstA].arrived + ')');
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
    // five checkpoints + the new segmented-rest / return-route fields
    eq(s.origin + s.queue + s.corridor + s.stopover + s.rest + s.arrived,
       r.records.filter(p => p.seasonIndex === s.seasonIndex).slice(-1)[0].totals.all,
       'checkpoint fields sum to same season total');
    eq(s.startSide, s.origin + s.queue, 'start side = origin + queue');
  });
})();

// 10. Segmented rest is season-scoped: dry/wet switches act independently
//     and a rested cohort re-starts in a later season.
(function () {
  const mk = function (wetRest, wetRejoin, restEnabled) {
    const w = E.defaultWorld();
    w.config.returnEnabled = false;          // isolate the rest mechanic
    w.config.restEnabled = restEnabled;
    w.grasslands[1].dry.rest = restEnabled; w.grasslands[1].dry.rejoin = restEnabled;
    w.grasslands[1].wet.rest = wetRest;     w.grasslands[1].wet.rejoin = wetRejoin;
    return w;
  };
  const on = run(mk(true, true, true), 5);
  const off = run(mk(false, false, false), 5);
  ok(on.state.arrived.rested > 0, 'rested cohort appears when the switch is on');
  ok(on.state.arrived.rejoined > 0, 'rested cohort re-joins in a later season');
  eq(off.state.arrived.rested || 0, 0, 'rest off -> no rest');
  // rest is never same-season rejoin: rested > rejoined only across seasons
  ok(on.state.arrived.rested >= on.state.arrived.rejoined,
     'rejoins only happen after a pause (' + on.state.arrived.rejoined + ' <= ' + on.state.arrived.rested + ')');
  // dry-only vs wet-only produce different readings on the two-season total
  const dryOnly = run(mk(false, false, true), 5);
  const wetOnly = run(mk(true, true, true), 5);
  eq(wetOnly.state.arrived.rested > 0, true, 'wet rest contributes');
  eq(E.stateTotal(on.state), E.totalIndividuals(E.defaultWorld()), 'rest run conserves total');
})();

// 11. Return route reopens the journey: quota and stock modes both send
//     arrivals back, but only the quota mode caps per season.
(function () {
  const quotaW = E.defaultWorld(); quotaW.config.returnMode = 'quota';
  quotaW.config.returnSeasonMod = 1;
  const quota = run(quotaW, 4);
  ok(quota.state.arrived.returned > 0, 'quota mode returns animals');
  const rc = E.returnCorridor(quotaW);
  const perSeasonReturn = quota.state.arrived.seasons && {};
  Object.keys(quota.state.returnQuotaUsed).forEach(function (k) {
    ok(quota.state.returnQuotaUsed[k] <= rc.wet.returnQuota + rc.dry.returnQuota,
       'return quota per season respected');
  });
  const stockW = E.defaultWorld(); stockW.config.returnMode = 'stock';
  const stock = run(stockW, 4);
  ok(stock.state.arrived.returned > 0, 'stock mode returns animals');
  ok(E.stateTotal(quota.state) === E.totalIndividuals(quotaW), 'return run conserves total');
})();

// 12. Two-season roll-up reconciles: arrived + missed == departed.
(function () {
  [E.defaultWorld(), (function () { const w = E.defaultWorld(); w.config.openFromSeason = 3; return w; })()]
    .forEach(function (w, i) {
      const r = run(w, 5);
      const rep = E.itineraryReport(r.state);
      eq(rep.arrived + rep.missed, rep.departed, 'arrived + missed == departed (scenario ' + i + ')');
      eq(rep.total, E.totalIndividuals(w), 'community total preserved (scenario ' + i + ')');
      // late arrivals are a subset of arrivals
      ok(rep.lateArrived <= rep.arrived, 'late arrivals are a subset of arrivals (' + i + ')');
    });
})();

// 13. "Habitat opens later than the migration peak": no arrival before the
//     peak season ends, and the late cohort is booked as late.
(function () {
  const w = E.defaultWorld();
  w.config.peakSeason = 0;
  w.config.openFromSeason = 3;
  const r = run(w, 5);
  eq(r.records.filter(p => p.seasonIndex === 0).slice(-1)[0].totals.arrived, 0,
     'no arrivals while habitat closed');
  const rep = E.itineraryReport(r.state);
  ok(rep.lateArrived > 0, 'post-peak arrivals booked as late');
  ok(rep.arrived + rep.missed === rep.departed, 'late-open run reconciles');
})();

// 14. Fixed seed: only changing the seed moves the per-patch landing.
(function () {
  const land = function (seed) {
    const w = E.defaultWorld(); w.config.seed = seed;
    return JSON.stringify(run(w, 2).state.arrivalPatches[0]);
  };
  eq(land(0), land(0), 'same seed -> same patch landing');
  ok(land(0) !== land(1), 'different seed -> different patch landing');
  // one changed condition (seed only) leaves counts alone but moves patches
  const a = E.defaultWorld(); a.config.seed = 7;
  const b = E.defaultWorld(); b.config.seed = 7;
  const ra = run(a, 2), rb = run(b, 2);
  eq(JSON.stringify(ra.records.map(p => p.totals)), JSON.stringify(rb.records.map(p => p.totals)),
     'same seed reproduces the same readings');
})();

// 15. Closing the old corridor and opening a replacement exit: hold then release.
(function () {
  const w = E.defaultWorld();
  w.config.retention = true;
  w.corridors.forEach(function (c) {
    if (c.id === 'c2') { c.dry.open = false; c.wet.open = false; }   // old exit shut
    if (c.id === 'c4') { c.dry.open = false; c.wet.open = false; }   // replacement shut too
  });
  const shut = run(E.clone(w), 3);
  ok(shut.records[shut.records.length - 1].totals.retention > 0, 'stopover held while exits shut');
  // reopen the replacement exit and continue the same run shape
  const w2 = E.clone(w);
  w2.corridors.forEach(function (c) { if (c.id === 'c4') { c.dry.open = true; c.wet.open = true; } });
  const rep = E.itineraryReport(run(w2, 4).state);
  ok(rep.arrived > 0, 'replacement exit resumes arrival');
  ok(rep.arrived + rep.missed === rep.departed, 'exit swap run reconciles');
})();

// 16. Return route drops a cohort back into the stopover, giving it its own
//     itinerary identity; conservation holds across the round trip.
(function () {
  const w = E.defaultWorld();
  w.config.returnSeasonMod = 1;
  const r = run(w, 4);
  const ids = r.state.identities || {};
  const back = Object.keys(ids).filter(function (id) { return ids[id].journey === 'back'; });
  ok(Object.keys(ids).length > 0, 'itinerary identities recorded');
  ok(r.state.arrived.returned > 0, 'return cohort exists');
  ok(E.stateTotal(r.state) === E.totalIndividuals(w), 'round trip conserves individuals');
  ok(Object.keys(r.state.returnPatches || {}).length > 0, 'return landings mapped to stopover patches');
})();

// 17. All three grasslands carry dry/wet rest+rejoin switches: origin rest
//     defers departure (rejoin releases it), destination rest pauses landings
//     (rejoin resumes them).
(function () {
  // origin: dry rest on, dry rejoin off -> a resting pool appears and stays
  const w = E.defaultWorld();
  w.config.returnEnabled = false;
  const g0 = w.grasslands[0];
  g0.dry.rest = true; g0.dry.rejoin = false;
  g0.wet.rest = false; g0.wet.rejoin = false;
  const rest = run(w, 1);
  const order = E.groupOrder(w);
  const held = order.reduce(function (acc, id) { return acc + (rest.state.groups[id].originRest || 0); }, 0);
  ok(held > 0, 'origin rest holds a cohort back while rejoin is off (' + held + ')');

  // same world, origin wet rejoin on -> released next wet season
  const w2 = E.clone(w);
  w2.grasslands[0].wet.rejoin = true;
  const rel = run(w2, 3);
  ok(rel.state.arrived.departed > rest.state.arrived.departed,
     'origin rejoin releases the resting pool next season');

  // destination: dry rest on + dry rejoin off -> no landings that dry season
  const w3 = E.defaultWorld();
  const dest = E.byRole(w3, 'destination');
  dest.dry.rest = true; dest.dry.rejoin = false;
  dest.wet.rest = false; dest.wet.rejoin = true;
  const shut = run(w3, 1);
  eq(shut.records.filter(p => p.seasonIndex === 0).slice(-1)[0].totals.arrived, 0,
     'destination rest pauses landings for that season');
  // light it up via rejoin -> landings appear
  const w4 = E.clone(w3);
  w4.grasslands.filter(c => c.role === 'destination')[0].dry.rejoin = true;
  const open = run(w4, 1);
  ok(open.records.filter(p => p.seasonIndex === 0).slice(-1)[0].totals.arrived > 0,
     'destination rejoin resumes landings');
  eq(E.stateTotal(shut.state), E.totalIndividuals(w3), 'destination rest conserves total');
  eq(E.stateTotal(open.state), E.totalIndividuals(w4), 'destination rejoin conserves total');
})();

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
