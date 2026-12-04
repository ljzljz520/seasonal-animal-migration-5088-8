/* Seasonal migration engine — pure, deterministic, no randomness.
 * Exposed as MigEngine (browser) and module.exports (Node tests).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MigEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SEASONS = [
    { key: 'dry', name: '旱季', tone: 'dry' },
    { key: 'wet', name: '湿季', tone: 'wet' }
  ];
  const ROLES = ['origin', 'stopover', 'destination'];

  function seasonAt(index) { return SEASONS[((index | 0) % 2 + 2) % 2]; }
  function clampInt(v, lo, hi, fallback) {
    const n = Number(v);
    const base = Number.isFinite(n) ? Math.round(n) : (fallback || 0);
    return Math.max(lo, Math.min(hi, base));
  }
  function sum(arr) { return arr.reduce(function (a, b) { return a + b; }, 0); }

  function defaultWorld() {
    return {
      version: 1,
      name: '分旱湿季·三片草原',
      grasslands: [
        { id: 'west', role: 'origin', name: '西原草原', x: 0,
          dry: { patches: 6, foodPerPatch: 8, capacityPerPatch: 24, open: true },
          wet: { patches: 9, foodPerPatch: 10, capacityPerPatch: 30, open: true } },
        { id: 'pass', role: 'stopover', name: '走廊草原', x: 1,
          dry: { patches: 4, foodPerPatch: 6, capacityPerPatch: 20, open: true },
          wet: { patches: 6, foodPerPatch: 7, capacityPerPatch: 24, open: true } },
        { id: 'east', role: 'destination', name: '东岸草原', x: 2,
          dry: { patches: 7, foodPerPatch: 9, capacityPerPatch: 22, open: true },
          wet: { patches: 10, foodPerPatch: 11, capacityPerPatch: 28, open: true } }
      ],
      corridors: [
        { id: 'c1', role: 'migration', name: '迁徙通廊', from: 'west', to: 'pass',
          dry: { capacity: 30, open: true }, wet: { capacity: 36, open: true } },
        { id: 'c2', role: 'exit', name: '东出口', from: 'pass', to: 'east',
          dry: { capacity: 24, open: true }, wet: { capacity: 30, open: true } }
      ],
      groups: [
        { id: 'A', name: '群 A', individuals: 120, color: '#e07a45' },
        { id: 'B', name: '群 B', individuals: 80, color: '#5aa9e6' }
      ],
      arrivalOrder: ['A', 'B'],
      config: {
        peakSeason: 0,
        openFromSeason: 0,
        boundaryPatches: 7,
        policy: 'hold',
        detourCapacity: 12
      }
    };
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  function byRole(world, role) {
    return world.grasslands.filter(function (g) { return g.role === role; })[0];
  }
  function corridorByRole(world, role) {
    return world.corridors.filter(function (c) { return c.role === role; })[0];
  }
  function totalIndividuals(world) {
    return sum(world.groups.map(function (g) { return Math.max(0, g.individuals | 0); }));
  }
  function groupOrder(world) {
    const order = (world.arrivalOrder || []).filter(function (id) {
      return world.groups.some(function (g) { return g.id === id; });
    });
    world.groups.forEach(function (g) { if (order.indexOf(g.id) < 0) order.push(g.id); });
    return order;
  }

  /* ---- season / habitat conditions ---------------------------------- */

  function destinationOpen(world, index) {
    const dest = byRole(world, 'destination');
    const openFrom = clampInt(world.config.openFromSeason, 0, 99, 0);
    return !!dest[seasonAt(index).key].open && index >= openFrom;
  }

  function effectiveDestPatches(world, index) {
    const dest = byRole(world, 'destination');
    const cfg = dest[seasonAt(index).key];
    const b = clampInt(world.config.boundaryPatches, 0, cfg.patches, cfg.patches);
    return destinationOpen(world, index) ? Math.min(b, cfg.patches) : 0;
  }

  function activePatches(world, grass, index) {
    const cfg = grass[seasonAt(index).key];
    if (grass.role === 'destination') return effectiveDestPatches(world, index);
    return cfg.open ? Math.max(0, cfg.patches) : 0;
  }

  function carryingCapacity(world, index) {
    return world.grasslands.reduce(function (acc, g) {
      const cfg = g[seasonAt(index).key];
      const patches = activePatches(world, g, index);
      return acc + patches * Math.max(0, cfg.capacityPerPatch | 0);
    }, 0);
  }

  function seasonConditions(world, index) {
    const sd = seasonAt(index);
    const openFrom = clampInt(world.config.openFromSeason, 0, 99, 0);
    const dOpen = destinationOpen(world, index);
    return {
      index: index,
      seasonKey: sd.key,
      seasonName: sd.name,
      peakSeason: clampInt(world.config.peakSeason, 0, 99, 0),
      openFromSeason: openFrom,
      boundaryPatches: clampInt(world.config.boundaryPatches, 0, 99, 0),
      policy: world.config.policy === 'detour' ? 'detour' : 'hold',
      detourCapacity: clampInt(world.config.detourCapacity, 0, 999, 0),
      arrivalOrder: groupOrder(world),
      grasslands: world.grasslands.map(function (g) {
        const cfg = g[sd.key];
        const patches = activePatches(world, g, index);
        return {
          id: g.id, role: g.role, name: g.name,
          seasonOpen: g.role === 'destination' ? dOpen : !!cfg.open,
          patches: Math.max(0, cfg.patches | 0),
          activePatches: patches,
          foodPerPatch: Math.max(0, cfg.foodPerPatch | 0),
          foodSeason: patches * Math.max(0, cfg.foodPerPatch | 0),
          capacityPerPatch: Math.max(0, cfg.capacityPerPatch | 0),
          capacitySeason: patches * Math.max(0, cfg.capacityPerPatch | 0)
        };
      }),
      corridors: world.corridors.map(function (c) {
        const cfg = c[sd.key];
        return {
          id: c.id, role: c.role, name: c.name,
          open: !!cfg.open,
          capacity: Math.max(0, cfg.capacity | 0),
          activeCapacity: cfg.open ? Math.max(0, cfg.capacity | 0) : 0
        };
      })
    };
  }

  function initialState(world) {
    const groups = {};
    world.groups.forEach(function (g) {
      groups[g.id] = { origin: Math.max(0, g.individuals | 0), queue: 0,
        stopover: 0, corridor: 0, detour: 0, destination: 0 };
    });
    return { seasonIndex: clampInt(world.config.seasonIndex, 0, 9999, 0), groups: groups };
  }

  function emptyGroups(world) {
    const groups = {};
    world.groups.forEach(function (g) {
      groups[g.id] = { origin: 0, queue: 0, stopover: 0, corridor: 0, detour: 0, destination: 0 };
    });
    return groups;
  }

  /* total individuals carried by a state (conservation invariant) */
  function stateTotal(state) {
    return Object.keys(state.groups).reduce(function (acc, id) {
      const g = state.groups[id];
      return acc + g.origin + g.queue + g.stopover + g.corridor + g.detour + g.destination;
    }, 0);
  }

  function flowTotals(groups) {
    const t = { origin: 0, queue: 0, stopover: 0, corridor: 0, detour: 0, destination: 0 };
    Object.keys(groups).forEach(function (id) {
      Object.keys(t).forEach(function (k) { t[k] += groups[id][k]; });
    });
    t.startSide = t.origin + t.queue;
    t.corridorSide = t.corridor + t.detour;
    t.inFlow = t.queue + t.stopover + t.corridor + t.detour;
    t.all = t.startSide + t.stopover + t.corridorSide + t.destination;
    return t;
  }

  const TICKS_PER_SEASON = 4;

  function seasonResources(world, index, carryFood) {
    const cond = seasonConditions(world, index);
    const res = { destination: 0, stopover: 0 };
    cond.grasslands.forEach(function (g) {
      const f = g.foodSeason;
      if (g.role === 'destination') res.destination += f;
      else if (g.role === 'stopover') res.stopover += f;
    });
    if (carryFood) {
      res.destination = Math.min(res.destination, Math.max(0, carryFood.destination | 0));
      res.stopover = Math.min(res.stopover, Math.max(0, carryFood.stopover | 0));
    }
    return res;
  }

  /* Apply one tick. `st` is mutated in place and also returned.
   * Deterministic: processes groups strictly in arrivalOrder. */
  function applyTick(world, st) {
    const idx = st.seasonIndex;
    const T = seasonAt(idx);
    const cond = seasonConditions(world, idx);
    // resource buckets live on the state per season
    if (!st.resources || st.resources.seasonIndex !== idx) {
      st.resources = seasonResources(world, idx, null);
      st.resources.seasonIndex = idx;
      st.foodUsed = { destination: 0, stopover: 0 };
    }
    const order = cond.arrivalOrder;
    const corridor = cond.corridors.filter(function (c) { return c.role === 'migration'; })[0]
      || cond.corridors[0];
    const exits = cond.corridors.filter(function (c) { return c.role === 'exit'; });
    const dest = cond.grasslands.filter(function (g) { return g.role === 'destination'; })[0];
    const stop = cond.grasslands.filter(function (g) { return g.role === 'stopover'; })[0];
    const corrCap = corridor ? corridor.activeCapacity : 0;
    const exitCap = exits.length
      ? sum(exits.map(function (c) { return c.activeCapacity; }))
      : Infinity;
    const destCap = dest ? dest.capacitySeason : 0;
    const stopCap = stop ? stop.capacitySeason : 0;
    const policy = cond.policy;
    let exitUsed = 0;

    const snap = { seasonIndex: idx, seasonKey: T.key, tick: st.tick || 0 };
    const perGroup = {};

    order.forEach(function (id) {
      const g = st.groups[id];
      if (!g) return;
      const destUsed = sum(order.map(function (o) { return st.groups[o].destination; }));
      const stopUsed = sum(order.map(function (o) { return st.groups[o].stopover; }));
      const corrUsed = sum(order.map(function (o) { return st.groups[o].corridor; }));

      const rec = { moved: 0, arrived: 0, queued: 0, detoured: 0, bounced: 0, consumedStopover: 0 };

      // 1) stopover -> destination: destination food, destination capacity,
      //    AND the exit corridor throughput all bound the same move.
      const absorbCap = Math.min(destCap - destUsed, st.resources.destination,
        Math.max(0, exitCap - exitUsed));
      const absorbed = Math.max(0, Math.min(g.stopover, absorbCap));
      g.stopover -= absorbed; g.destination += absorbed;
      exitUsed += absorbed;
      st.resources.destination -= absorbed; st.foodUsed.destination += absorbed;
      rec.arrived = absorbed;

      // 2) corridor -> stopover (limited by stopover capacity; food consumed separately)
      const deliverCap = Math.max(0, stopCap - stopUsed);
      const delivered = Math.max(0, Math.min(g.corridor, deliverCap));
      const sustained = Math.max(0, Math.min(delivered, st.resources.stopover));
      g.corridor -= delivered;
      g.stopover += sustained;
      st.resources.stopover -= sustained; st.foodUsed.stopover += sustained;
      rec.consumedStopover = sustained;
      rec.bounced = delivered - sustained;      // could not be fed, fall back to queue
      g.queue += rec.bounced;

      // 3) queue -> corridor (corridor throughput capacity)
      const moveCap = Math.max(0, corrCap - corrUsed);
      const moved = Math.max(0, Math.min(g.queue, moveCap));
      g.queue -= moved; g.corridor += moved;
      rec.moved = moved;

      // 4) origin -> queue (emigrants enter waiting queue by corridor capacity)
      const qin = Math.min(g.origin, corrCap);
      g.origin -= qin; g.queue += qin;
      rec.queued = qin;

      // 5) congested choice: corridor saturated AND stopover food spent.
      //    hold  -> retain at origin (滞留)
      //    detour -> bypass around the corridor (绕行), bounded per season
      const foodExhausted = st.resources.stopover <= 0;
      const corridorBlocked = corrCap === 0 || corrUsed + moved >= corrCap;
      rec.congested = foodExhausted && corridorBlocked;
      if (policy === 'detour' && rec.congested) {
        const detourLeft = Math.max(0, cond.detourCapacity -
          sum(order.map(function (o) { return st.groups[o].detour; })));
        const fromQueue = Math.min(g.queue, detourLeft);
        g.queue -= fromQueue; g.detour += fromQueue;
        const fromOrigin = Math.min(g.origin, detourLeft - fromQueue);
        g.origin -= fromOrigin; g.detour += fromOrigin;
        rec.detoured = fromQueue + fromOrigin;
      }
      perGroup[id] = rec;
    });

    st.tick = (st.tick || 0) + 1;
    st.lastTick = { seasonIndex: idx, seasonKey: T.key, tick: st.tick, order: order, perGroup: perGroup };
    return st;
  }

  function advanceSeason(world, st) {
    st.seasonIndex += 1;
    st.tick = 0;
    st.resources = null;
    st.foodUsed = null;
    return st;
  }

  function cloneState(st) { return clone(st); }

  /* Run n ticks (each tick is 1/4 season); advance seasons automatically. */
  function runTicks(world, st, n, onTick) {
    for (let i = 0; i < n; i++) {
      applyTick(world, st);
      if (onTick) onTick(cloneState(st), clone(st.lastTick));
      if (st.tick >= TICKS_PER_SEASON) advanceSeason(world, st);
    }
    return st;
  }

  /* ---- records / reconciliation ------------------------------------- */

  function makeRecord(st, tickInfo, cond, label) {
    const totals = flowTotals(st.groups);
    const period = {
      label: label || ('第 ' + (st.seasonIndex + 1) + ' 季 · 第 ' + (st.tick || 0) + ' 拍'),
      seasonIndex: tickInfo.seasonIndex,
      seasonKey: tickInfo.seasonKey,
      tick: tickInfo.tick,
      groups: clone(st.groups),
      totals: totals
    };
    period.reconcile = reconcilePeriod(period);
    return period;
  }

  function reconcilePeriod(period) {
    const t = period.totals;
    const arrived = t.destination;
    const waiting = t.queue;
    const start = t.origin;
    const corridor = t.corridorSide;
    const stopover = t.stopover;
    const total = t.all;
    const check = arrived + corridor + stopover + start + waiting;
    return {
      arrivals: arrived, waiting: waiting, start: start, corridor: corridor,
      stopover: stopover, total: total,
      check: check, ok: check === total,
      note: '到达 ' + arrived + ' + 候迁 ' + waiting + ' + 起点 ' + start +
        ' + 途中 ' + (corridor + stopover) + ' = ' + check
    };
  }

  /* Same-season totals at the three checkpoints (origin / corridor / destination). */
  function seasonSnapshot(periods, seasonIndex) {
    const inSeason = periods.filter(function (p) { return p.seasonIndex === seasonIndex; });
    if (!inSeason.length) return null;
    const last = inSeason[inSeason.length - 1];
    const t = last.totals;
    return {
      seasonIndex: seasonIndex,
      seasonKey: last.seasonKey,
      origin: t.origin,           // 起点（未迁出）
      queue: t.queue,             // 候迁队列
      startSide: t.startSide,     // origin + queue
      corridor: t.corridorSide,   // 廊道 (通廊 + 绕行)
      destination: t.destination, // 终点
      stopover: t.stopover,
      sameSeason: true,
      label: last.label
    };
  }

  /* ---- world-editing helpers used by exercises --------------------- */

  function halveDestinationFood(world) {
    const dest = byRole(world, 'destination');
    SEASONS.forEach(function (s) {
      const cfg = dest[s.key];
      cfg.foodPerPatch = Math.max(0, Math.floor((cfg.foodPerPatch | 0) / 2));
    });
    return world;
  }

  function swapArrivalOrder(world) {
    const order = groupOrder(world);
    if (order.length < 2) return world;
    const a = order[0];
    world.arrivalOrder = order.slice(1).concat([a]);   // rotate
    return world;
  }

  function exitCorridors(world) {
    return world.corridors.filter(function (c) {
      return c.role === 'exit' || c.to === byRole(world, 'destination').id;
    });
  }

  function closeAllExits(world) {
    exitCorridors(world).forEach(function (c) {
      SEASONS.forEach(function (s) { c[s.key].open = false; });
    });
    return world;
  }

  function narrowestExit(world) {
    let best = null, bestCap = Infinity;
    exitCorridors(world).forEach(function (c) {
      const cap = Math.min(c.dry.capacity | 0, c.wet.capacity | 0);
      if (cap < bestCap) { bestCap = cap; best = c; }
    });
    return best ? { corridor: best, capacity: bestCap } : null;
  }

  function openNarrowestExit(world) {
    const n = narrowestExit(world);
    if (n) SEASONS.forEach(function (s) { n.corridor[s.key].open = true; });
    return n;
  }

  /* Deterministic full run: returns a flat list of per-tick records plus
   * per-season snapshots. Same world => same records. */
  function runScenario(world, options) {
    options = options || {};
    const seasons = clampInt(options.seasons, 0, 999, 4);
    const ticks = clampInt(options.ticksPerSeason, 1, 99, TICKS_PER_SEASON);
    const st = initialState(world);
    if (options.seasonIndex != null) st.seasonIndex = clampInt(options.seasonIndex, 0, 9999, 0);
    const records = [];
    let n = 1;
    for (let s = 0; s < seasons; s++) {
      for (let t = 0; t < ticks; t++) {
        applyTick(world, st);
        const cond = seasonConditions(world, st.lastTick.seasonIndex);
        records.push(makeRecord(st, {
          seasonIndex: st.lastTick.seasonIndex, seasonKey: st.lastTick.seasonKey,
          tick: st.lastTick.tick
        }, cond, '第 ' + (st.lastTick.seasonIndex + 1) + ' 季 · 第 ' + st.lastTick.tick + ' 拍'));
        n++;
      }
      advanceSeason(world, st);
    }
    const snapshots = [];
    for (let i = 0; i <= st.seasonIndex; i++) {
      const snap = seasonSnapshot(records, i);
      if (snap) snapshots.push(snap);
    }
    return { world: world, state: st, records: records, snapshots: snapshots };
  }

  /* Fingerprint of the input world; used to prove practice reproducibility. */
  function worldFingerprint(world) {
    return JSON.stringify({
      g: world.grasslands.map(function (x) {
        return [x.id, x.role, x.dry.patches, x.dry.foodPerPatch, x.dry.capacityPerPatch, x.dry.open,
          x.wet.patches, x.wet.foodPerPatch, x.wet.capacityPerPatch, x.wet.open];
      }),
      c: world.corridors.map(function (x) {
        return [x.id, x.from, x.to, x.dry.capacity, x.dry.open, x.wet.capacity, x.wet.open];
      }),
      o: groupOrder(world),
      p: [world.config.peakSeason, world.config.openFromSeason, world.config.boundaryPatches,
        world.config.policy, world.config.detourCapacity],
      a: world.groups.map(function (g) { return [g.id, g.individuals]; })
    });
  }

  return {
    SEASONS: SEASONS,
    ROLES: ROLES,
    TICKS_PER_SEASON: TICKS_PER_SEASON,
    seasonAt: seasonAt,
    defaultWorld: defaultWorld,
    clone: clone,
    byRole: byRole,
    corridorByRole: corridorByRole,
    groupOrder: groupOrder,
    totalIndividuals: totalIndividuals,
    destinationOpen: destinationOpen,
    effectiveDestPatches: effectiveDestPatches,
    activePatches: activePatches,
    carryingCapacity: carryingCapacity,
    seasonConditions: seasonConditions,
    initialState: initialState,
    emptyGroups: emptyGroups,
    stateTotal: stateTotal,
    flowTotals: flowTotals,
    seasonResources: seasonResources,
    applyTick: applyTick,
    advanceSeason: advanceSeason,
    runTicks: runTicks,
    cloneState: cloneState,
    makeRecord: makeRecord,
    reconcilePeriod: reconcilePeriod,
    seasonSnapshot: seasonSnapshot,
    halveDestinationFood: halveDestinationFood,
    swapArrivalOrder: swapArrivalOrder,
    exitCorridors: exitCorridors,
    closeAllExits: closeAllExits,
    narrowestExit: narrowestExit,
    openNarrowestExit: openNarrowestExit,
    runScenario: runScenario,
    worldFingerprint: worldFingerprint
  };
});
