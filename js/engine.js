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

  /* Deterministic seeded RNG (mulberry32). Used only for patch attribution,
   * never for the conservation flow itself, so the model stays reproducible. */
  function mulberry32(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < String(s).length; i++) {
      h ^= String(s).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function defaultReturnRoute() {
    return {
      enabled: false,          // 返迁规则总开关
      mode: 'quota',           // 'quota' 预留配额 | 'inventory' 按停歇地实际库存
      quota: 12,               // 每季预留返迁通道配额
      breedingDeadlineSeason: 1, // 繁殖期截止（季序号，含）
      seed: 20260101           // 地块落位随机种子（固定后仅条件变化才重排）
    };
  }

  /* Backfill fields introduced by the return-route feature so older project
   * files (and hand-built test worlds) keep loading unchanged. */
  function ensureWorld(world) {
    if (!world || typeof world !== 'object') return world;
    world.grasslands = world.grasslands || [];
    world.corridors = world.corridors || [];
    world.groups = world.groups || [];
    world.config = world.config || {};
    const rr = world.config.returnRoute;
    const base = defaultReturnRoute();
    if (!rr || typeof rr !== 'object') {
      world.config.returnRoute = base;
    } else {
      if (typeof rr.enabled !== 'boolean') rr.enabled = base.enabled;
      if (rr.mode !== 'quota' && rr.mode !== 'inventory') rr.mode = base.mode;
      if (!Number.isFinite(Number(rr.quota))) rr.quota = base.quota;
      if (!Number.isFinite(Number(rr.breedingDeadlineSeason))) rr.breedingDeadlineSeason = base.breedingDeadlineSeason;
      if (!Number.isFinite(Number(rr.seed))) rr.seed = base.seed;
    }
    world.grasslands.forEach(function (g) {
      SEASONS.forEach(function (s) {
        if (!g[s.key]) g[s.key] = {};
        if (typeof g[s.key].returnOpen !== 'boolean') g[s.key].returnOpen = true;
      });
    });
    return world;
  }

  function defaultWorld() {
    const world = {
      version: 1,
      name: '分旱湿季·三片草原',
      grasslands: [
        { id: 'west', role: 'origin', name: '西原草原', x: 0,
          dry: { patches: 6, foodPerPatch: 8, capacityPerPatch: 24, open: true, returnOpen: true },
          wet: { patches: 9, foodPerPatch: 10, capacityPerPatch: 30, open: true, returnOpen: true } },
        { id: 'pass', role: 'stopover', name: '走廊草原', x: 1,
          dry: { patches: 4, foodPerPatch: 6, capacityPerPatch: 20, open: true, returnOpen: true },
          wet: { patches: 6, foodPerPatch: 7, capacityPerPatch: 24, open: true, returnOpen: true } },
        { id: 'east', role: 'destination', name: '东岸草原', x: 2,
          dry: { patches: 7, foodPerPatch: 9, capacityPerPatch: 22, open: true, returnOpen: true },
          wet: { patches: 10, foodPerPatch: 11, capacityPerPatch: 28, open: true, returnOpen: true } }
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
        detourCapacity: 12,
        returnRoute: defaultReturnRoute()
      }
    };
    return ensureWorld(world);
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
    ensureWorld(world);
    const sd = seasonAt(index);
    const openFrom = clampInt(world.config.openFromSeason, 0, 99, 0);
    const dOpen = destinationOpen(world, index);
    const rr = world.config.returnRoute;
    const returnQuota = clampInt(rr.quota, 0, 9999, 0);
    const breedingDeadline = clampInt(rr.breedingDeadlineSeason, 0, 99, 0);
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
      returnRoute: {
        enabled: !!rr.enabled,
        mode: rr.mode === 'inventory' ? 'inventory' : 'quota',
        quota: returnQuota,
        breedingDeadlineSeason: breedingDeadline,
        pastDeadline: index > breedingDeadline,
        seed: clampInt(rr.seed, -2147483648, 2147483647, 0)
      },
      grasslands: world.grasslands.map(function (g) {
        const cfg = g[sd.key];
        const patches = activePatches(world, g, index);
        return {
          id: g.id, role: g.role, name: g.name,
          seasonOpen: g.role === 'destination' ? dOpen : !!cfg.open,
          returnOpen: !!cfg.returnOpen,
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

  /* Return-leg acceptance for a season. Quota mode reserves a fixed
   * per-season passage; inventory mode admits by the stopover's actual
   * food stock for that season, and is further bounded by that reservation. */
  function returnCapacity(world, index) {
    const cond = seasonConditions(world, index);
    const rr = cond.returnRoute;
    if (!rr.enabled) return { allowed: 0, quota: rr.quota, inventory: 0, open: false };
    const stop = cond.grasslands.filter(function (g) { return g.role === 'stopover'; })[0];
    const dest = cond.grasslands.filter(function (g) { return g.role === 'destination'; })[0];
    // return path needs the stopover receptive in this season on both ends
    const destOpen = dest ? dest.returnOpen : false;
    const stopOpen = stop ? stop.returnOpen : false;
    const destCap = dest ? dest.capacitySeason : 0;
    const inventory = stop ? stop.foodSeason : 0;
    let allowed = 0;
    if (destOpen && stopOpen) {
      allowed = rr.mode === 'inventory'
        ? Math.min(rr.quota, inventory, destCap)
        : Math.min(rr.quota, destCap);
    }
    return { allowed: allowed, quota: rr.quota, inventory: inventory, open: destOpen && stopOpen };
  }

  function initialState(world) {
    ensureWorld(world);
    const groups = {};
    world.groups.forEach(function (g) {
      groups[g.id] = { origin: Math.max(0, g.individuals | 0), queue: 0,
        stopover: 0, corridor: 0, detour: 0, destination: 0, returning: 0, home: 0 };
    });
    const seasonIndex = clampInt(world.config.seasonIndex, 0, 9999, 0);
    const st = { seasonIndex: seasonIndex, groups: groups,
      journeys: [], breedingMissed: {}, returnUsed: 0, resources: null, foodUsed: null };
    // one outbound journey per group, carrying an independent identity
    world.groups.forEach(function (g) {
      const size = Math.max(0, g.individuals | 0);
      if (size > 0) {
        st.journeys.push({
          id: 'J-out-' + g.id + '-s' + seasonIndex, groupId: g.id, direction: 'outbound',
          departSeason: seasonIndex, departTick: 0, size: size, arrived: 0,
          missed: 0, status: 'active', encounteredQueue: 0
        });
      }
    });
    return st;
  }

  function emptyGroups(world) {
    const groups = {};
    world.groups.forEach(function (g) {
      groups[g.id] = { origin: 0, queue: 0, stopover: 0, corridor: 0, detour: 0, destination: 0,
        returning: 0, home: 0 };
    });
    return groups;
  }

  const STATE_BUCKETS = ['origin', 'queue', 'stopover', 'corridor', 'detour',
    'destination', 'returning', 'home'];

  /* Read/write guard for the new state fields: fill missing buckets, journeys
   * and cumulative counters so partially written records stay loadable. */
  function normalizeState(st, world) {
    if (!st || typeof st !== 'object') return st;
    if (world) ensureWorld(world);
    st.groups = st.groups || {};
    const ids = world ? world.groups.map(function (g) { return g.id; })
      : Object.keys(st.groups);
    ids.forEach(function (id) {
      const g = st.groups[id] || (st.groups[id] = {});
      STATE_BUCKETS.forEach(function (k) { if (!Number.isFinite(Number(g[k]))) g[k] = 0; });
      STATE_BUCKETS.forEach(function (k) { g[k] = Math.max(0, Math.round(Number(g[k]))); });
    });
    if (!Array.isArray(st.journeys)) st.journeys = [];
    st.journeys.forEach(function (j) {
      if (!Number.isFinite(Number(j.size))) j.size = 0;
      if (!Number.isFinite(Number(j.arrived))) j.arrived = 0;
      if (!Number.isFinite(Number(j.missed))) j.missed = 0;
      if (!Number.isFinite(Number(j.encounteredQueue))) j.encounteredQueue = 0;
    });
    if (!st.breedingMissed || typeof st.breedingMissed !== 'object') st.breedingMissed = {};
    if (!Number.isFinite(Number(st.returnUsed))) st.returnUsed = 0;
    if (!Number.isFinite(Number(st.seasonIndex))) st.seasonIndex = 0;
    if (!Number.isFinite(Number(st.tick))) st.tick = 0;
    return st;
  }

  /* total individuals carried by a state (conservation invariant) */
  function stateTotal(state) {
    return Object.keys(state.groups).reduce(function (acc, id) {
      const g = state.groups[id];
      return acc + STATE_BUCKETS.reduce(function (s, k) { return s + (g[k] || 0); }, 0);
    }, 0);
  }

  function flowTotals(groups) {
    const t = { origin: 0, queue: 0, stopover: 0, corridor: 0, detour: 0, destination: 0,
      returning: 0, home: 0 };
    Object.keys(groups).forEach(function (id) {
      Object.keys(t).forEach(function (k) { t[k] += groups[id][k] || 0; });
    });
    t.startSide = t.origin + t.queue;
    t.corridorSide = t.corridor + t.detour;
    t.returnSide = t.returning + t.home;
    t.inFlow = t.queue + t.stopover + t.corridor + t.detour + t.returning;
    t.all = t.startSide + t.stopover + t.corridorSide + t.destination + t.returnSide;
    return t;
  }

  /* ---- journeys ----------------------------------------------------- */

  function journeySummary(st) {
    const list = st.journeys || [];
    const out = { outbound: 0, ret: 0, total: 0, arrived: 0, stranded: 0, missed: 0, journeys: [] };
    list.forEach(function (j) {
      const arrived = Math.min(j.arrived | 0, j.size | 0);
      const row = {
        id: j.id, groupId: j.groupId, direction: j.direction, departSeason: j.departSeason,
        size: j.size | 0, arrived: arrived, stranded: Math.max(0, (j.size | 0) - arrived),
        missed: j.missed | 0, status: j.status, encounteredQueue: j.encounteredQueue | 0
      };
      out.journeys.push(row);
      out.total += row.size; out.arrived += row.arrived;
      out.stranded += row.stranded; out.missed += row.missed;
      if (j.direction === 'outbound') out.outbound += row.size; else out.ret += row.size;
    });
    return out;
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
    ensureWorld(world);
    normalizeState(st, world);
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
    const origin = cond.grasslands.filter(function (g) { return g.role === 'origin'; })[0];
    const corrCap = corridor ? corridor.activeCapacity : 0;
    const exitCap = exits.length
      ? sum(exits.map(function (c) { return c.activeCapacity; }))
      : Infinity;
    const destCap = dest ? dest.capacitySeason : 0;
    const stopCap = stop ? stop.capacitySeason : 0;
    const homeCap = origin ? origin.capacitySeason : 0;
    const policy = cond.policy;
    const retRoute = cond.returnRoute;
    const retCap = returnCapacity(world, idx);
    let exitUsed = 0;
    let retFlowUsed = 0;   // reverse channel throughput this tick
    let homeUsed = sum(order.map(function (o) { return st.groups[o].home || 0; }));

    const snap = { seasonIndex: idx, seasonKey: T.key, tick: st.tick || 0 };
    const perGroup = {};

    order.forEach(function (id) {
      const g = st.groups[id];
      if (!g) return;
      const destUsed = sum(order.map(function (o) { return st.groups[o].destination; }));
      const stopUsed = sum(order.map(function (o) { return st.groups[o].stopover; }));
      const corrUsed = sum(order.map(function (o) { return st.groups[o].corridor; }));
      const retUsed = sum(order.map(function (o) { return st.groups[o].returning || 0; }));

      const rec = { moved: 0, arrived: 0, queued: 0, detoured: 0, bounced: 0,
        consumedStopover: 0, returned: 0, homed: 0, restPaused: 0 };

      // 0) return leg: destination -> returning (bounded by season quota and,
      //    in inventory mode, by the stopover's season stock). A new return
      //    journey identity is opened; it records the not-yet-arrived outbound
      //    queue it encounters (last season's stragglers).
      if (retRoute.enabled && retCap.allowed > 0) {
        const budget = Math.max(0, retCap.allowed - (st.returnUsed || 0));
        const inv = retRoute.mode === 'inventory'
          ? Math.max(0, st.resources.stopover) : Infinity;
        const take = Math.max(0, Math.min(g.destination, budget, inv));
        if (take > 0) {
          g.destination -= take; g.returning += take;
          st.returnUsed = (st.returnUsed || 0) + take;
          st.seasonReturned = (st.seasonReturned || 0) + take;
          rec.returned = take;
          const pending = g.queue + g.corridor + g.stopover;
          let jr = st.journeys.filter(function (j) {
            return j.groupId === id && j.direction === 'return' && j.departSeason === idx;
          })[0];
          if (!jr) {
            jr = { id: 'J-ret-' + id + '-s' + idx, groupId: id, direction: 'return',
              departSeason: idx, departTick: st.tick || 0, size: 0, arrived: 0,
              missed: 0, status: 'active', encounteredQueue: pending };
            st.journeys.push(jr);
          }
          jr.size += take;
        }
      }

      // 0b) returning -> home, through the reverse of the migration channel
      //     and bounded by the origin grassland's season capacity.
      const retFlowCap = corridor ? corridor.activeCapacity : 0;
      const retMoveCap = Math.max(0, retFlowCap - retFlowUsed);
      const homeMoveCap = Math.max(0, homeCap - homeUsed);
      const homed = Math.max(0, Math.min(g.returning, retMoveCap, homeMoveCap));
      if (homed > 0) {
        g.returning -= homed; g.home += homed;
        retFlowUsed += homed; homeUsed += homed;
        rec.homed = homed;
        const jr = st.journeys.filter(function (j) {
          return j.groupId === id && j.direction === 'return' && j.departSeason === idx;
        })[0];
        if (jr) jr.arrived += homed;
      }

      // 1) stopover -> destination: destination food, destination capacity,
      //    AND the exit corridor throughput all bound the same move.
      const absorbCap = Math.min(destCap - destUsed, st.resources.destination,
        Math.max(0, exitCap - exitUsed));
      const absorbed = Math.max(0, Math.min(g.stopover, absorbCap));
      g.stopover -= absorbed; g.destination += absorbed;
      exitUsed += absorbed;
      st.resources.destination -= absorbed; st.foodUsed.destination += absorbed;
      rec.arrived = absorbed;
      if (absorbed > 0) {
        st.seasonArrived = (st.seasonArrived || 0) + absorbed;
        const j = st.journeys.filter(function (x) {
          return x.groupId === id && x.direction === 'outbound' && x.status === 'active';
        })[0];
        if (j) j.arrived += absorbed;
      }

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
      // segmented rest: the stopover only accepts what this season's stock can
      // feed; the rest is recorded as paused at the stopover leg.
      rec.restPaused = Math.max(0, delivered - sustained);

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
    st.lastTick = { seasonIndex: idx, seasonKey: T.key, tick: st.tick, order: order,
      perGroup: perGroup, returnCapacity: retCap.allowed };
    return st;
  }

  /* Nothing that did not reach the destination by the breeding deadline can
   * breed this cycle; record it once against each outbound journey. */
  function finalizeBreeding(world, st, endedIndex) {
    const deadline = clampInt(world.config.returnRoute.breedingDeadlineSeason, 0, 99, 0);
    if (endedIndex < deadline) return;
    st.breedingMissed = st.breedingMissed || {};
    (st.journeys || []).forEach(function (j) {
      if (j.direction !== 'outbound' || j.status !== 'active') return;
      const stranded = Math.max(0, (j.size | 0) - (j.arrived | 0));
      j.missed = stranded;
      j.status = stranded > 0 ? 'missed' : 'complete';
      st.breedingMissed[j.groupId] = (st.breedingMissed[j.groupId] || 0) + stranded;
    });
  }

  function advanceSeason(world, st) {
    ensureWorld(world);
    normalizeState(st, world);
    finalizeBreeding(world, st, st.seasonIndex);
    st.seasonIndex += 1;
    st.tick = 0;
    st.resources = null;
    st.foodUsed = null;
    st.returnUsed = 0;
    st.seasonArrived = 0;
    st.seasonReturned = 0;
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
    const js = journeySummary(st);
    const deadline = cond && cond.returnRoute ? cond.returnRoute.breedingDeadlineSeason : 0;
    const pastDeadline = tickInfo.seasonIndex > deadline;
    const missedNow = js.journeys.reduce(function (acc, j) {
      return acc + (j.direction === 'outbound' ? j.stranded : 0);
    }, 0);
    const period = {
      label: label || ('第 ' + (st.seasonIndex + 1) + ' 季 · 第 ' + (st.tick || 0) + ' 拍'),
      seasonIndex: tickInfo.seasonIndex,
      seasonKey: tickInfo.seasonKey,
      tick: tickInfo.tick,
      groups: clone(st.groups),
      totals: totals,
      journeys: js.journeys,
      journey: js,
      breedingMissed: st.breedingMissed || {},
      missedBreeding: pastDeadline ? missedNow : 0,
      seasonArrived: st.seasonArrived || 0,
      seasonReturned: st.seasonReturned || 0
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
    const returning = t.returning || 0;
    const home = t.home || 0;
    const total = t.all;
    const check = arrived + corridor + stopover + start + waiting + returning + home;
    return {
      arrivals: arrived, waiting: waiting, start: start, corridor: corridor,
      stopover: stopover, returning: returning, home: home, total: total,
      check: check, ok: check === total,
      note: '到达 ' + arrived + ' + 候迁 ' + waiting + ' + 起点 ' + start +
        ' + 途中 ' + (corridor + stopover) + ' + 返迁 ' + (returning + home) + ' = ' + check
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
      returning: t.returning || 0,
      home: t.home || 0,
      seasonArrived: last.seasonArrived || 0,
      seasonReturned: last.seasonReturned || 0,
      missed: (last.journey && last.journey.missed) || 0,
      sameSeason: true,
      label: last.label
    };
  }

  /* Which grassland / patch each individual of a community occupies this
   * season. Pure and seeded: same world + same seed => same attribution.
   * Stage buckets are placed on their matching grassland so the per-grassland
   * totals sum back to the community count (checkable). Args:
   *   { seasonIndex, seed, groups }  (groups defaults to a full outbound
   *   start at that season so the helper is self-contained). */
  function stageToGrassRole(bucket) {
    if (bucket === 'origin' || bucket === 'queue' || bucket === 'detour' || bucket === 'home') return 'origin';
    if (bucket === 'corridor' || bucket === 'stopover' || bucket === 'returning') return 'stopover';
    return 'destination';
  }

  function communityAttribution(world, args) {
    ensureWorld(world);
    args = args || {};
    const seasonIndex = clampInt(args.seasonIndex, 0, 9999, 0);
    const seed = clampInt(args.seed != null ? args.seed : world.config.returnRoute.seed,
      -2147483648, 2147483647, 0);
    const groups = args.groups || initialState(world).groups;
    const sd = seasonAt(seasonIndex);

    const territories = world.grasslands.map(function (g) {
      const cfg = g[sd.key];
      const open = g.role === 'destination' ? destinationOpen(world, seasonIndex) : !!cfg.open;
      return {
        id: g.id, name: g.name, role: g.role,
        patches: open ? activePatches(world, g, seasonIndex) : 0, cells: []
      };
    });
    territories.forEach(function (t) {
      t.cells = Array.from({ length: Math.max(0, t.patches) }, function () { return 0; });
    });
    const byRole = {};
    territories.forEach(function (t) { byRole[t.role] = t; });

    let placed = 0, unplaced = 0;
    const perGroup = {};
    Object.keys(groups).forEach(function (gid) {
      const g = groups[gid];
      perGroup[gid] = {};
      STATE_BUCKETS.forEach(function (bucket) {
        const n = Math.max(0, Math.round(Number(g[bucket]) || 0));
        if (!n) return;
        const terr = byRole[stageToGrassRole(bucket)];
        if (!terr || !terr.cells.length) { unplaced += n; return; }
        const rnd = mulberry32(seed ^ hashString(gid) ^ hashString(bucket) ^ (seasonIndex * 2654435761));
        for (let k = 0; k < n; k++) {
          const i = Math.min(terr.cells.length - 1, Math.floor(rnd() * terr.cells.length));
          terr.cells[i] += 1;
        }
        perGroup[gid][bucket] = n;
        placed += n;
      });
    });

    const perGrass = {};
    territories.forEach(function (t) {
      perGrass[t.id] = t.cells.reduce(function (a, b) { return a + b; }, 0);
    });
    const total = placed + unplaced;
    return {
      seasonIndex: seasonIndex, seasonKey: sd.key, seed: seed,
      total: total, placed: placed, unplaced: unplaced,
      territories: territories.map(function (t) {
        return { id: t.id, name: t.name, role: t.role, patches: t.patches,
          cells: t.cells.slice(), count: perGrass[t.id] };
      }),
      perGrass: perGrass, perGroup: perGroup,
      grassSum: sum(Object.keys(perGrass).map(function (k) { return perGrass[k]; }))
    };
  }

  function toggleReturnRoute(world, enabled) {
    ensureWorld(world);
    world.config.returnRoute.enabled = !!enabled;
    return world;
  }

  function setReturnMode(world, mode) {
    ensureWorld(world);
    world.config.returnRoute.mode = mode === 'inventory' ? 'inventory' : 'quota';
    return world;
  }

  function setReturnQuota(world, n) {
    ensureWorld(world);
    world.config.returnRoute.quota = clampInt(n, 0, 9999, 0);
    return world;
  }

  function toggleGrassReturnOpen(world, id, seasonKey, open) {
    ensureWorld(world);
    const g = world.grasslands.filter(function (x) { return x.id === id; })[0];
    if (g && g[seasonKey]) g[seasonKey].returnOpen = !!open;
    return world;
  }

  function setCorridorOpen(world, id, open) {
    ensureWorld(world);
    const c = world.corridors.filter(function (x) { return x.id === id; })[0];
    if (c) SEASONS.forEach(function (s) { c[s.key].open = !!open; });
    return world;
  }

  /* Emigrated / arrived / stranded digest for a state: used by the close-old-
   * corridor / open-alternate exit exercise and by the eco view. */
  function scenarioDigest(world, st) {
    ensureWorld(world);
    normalizeState(st, world);
    const groups = emptyGroups(world);
    world.groups.forEach(function (wg) {
      const g = st.groups[wg.id] || groups[wg.id];
      Object.keys(groups[wg.id]).forEach(function (k) { groups[wg.id][k] = g[k] || 0; });
    });
    const t = flowTotals(groups);
    const originStart = world.groups.reduce(function (a, g) { return a + Math.max(0, g.individuals | 0); }, 0);
    return {
      emigrated: Math.max(0, originStart - t.origin),
      arrived: t.destination,
      returnedHome: t.home,
      returning: t.returning,
      stranded: t.queue + t.corridor + t.detour + t.stopover,
      strandedDetail: { queue: t.queue, corridor: t.corridor, detour: t.detour, stopover: t.stopover },
      origin: t.origin, all: t.all
    };
  }

  /* Cumulative arrivals over a two-season window (inclusive), plus missed
   * breeding count at the window's end. */
  function twoSeasonCumulative(records, firstSeason) {
    const a = firstSeason | 0, b = a + 1;
    const inWindow = records.filter(function (r) { return r.seasonIndex === a || r.seasonIndex === b; });
    const lastA = inWindow.filter(function (r) { return r.seasonIndex === a; }).slice(-1)[0];
    const lastB = inWindow.filter(function (r) { return r.seasonIndex === b; }).slice(-1)[0];
    const arrA = lastA ? (lastA.seasonArrived || 0) : 0;
    const arrB = lastB ? (lastB.seasonArrived || 0) : 0;
    const retA = lastA ? (lastA.seasonReturned || 0) : 0;
    const retB = lastB ? (lastB.seasonReturned || 0) : 0;
    const missed = lastB ? (lastB.missedBreeding || 0)
      : (lastA ? (lastA.missedBreeding || 0) : 0);
    const cumArrived = lastB ? (lastB.totals.destination + lastB.totals.home) : 0;
    return {
      firstSeason: a, secondSeason: b,
      seasonArrived0: arrA, seasonArrived1: arrB,
      windowArrived: arrA + arrB,
      windowReturned: retA + retB,
      missed: missed,
      cumulativeArrived: cumArrived,
      endTotals: lastB ? lastB.totals : null,
      ok: !!(lastA && lastB)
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
    ensureWorld(world);
    const rr = world.config.returnRoute;
    return JSON.stringify({
      g: world.grasslands.map(function (x) {
        return [x.id, x.role, x.dry.patches, x.dry.foodPerPatch, x.dry.capacityPerPatch, x.dry.open,
          x.dry.returnOpen, x.wet.patches, x.wet.foodPerPatch, x.wet.capacityPerPatch, x.wet.open,
          x.wet.returnOpen];
      }),
      c: world.corridors.map(function (x) {
        return [x.id, x.from, x.to, x.dry.capacity, x.dry.open, x.wet.capacity, x.wet.open];
      }),
      o: groupOrder(world),
      p: [world.config.peakSeason, world.config.openFromSeason, world.config.boundaryPatches,
        world.config.policy, world.config.detourCapacity],
      r: [rr.enabled, rr.mode, rr.quota, rr.breedingDeadlineSeason, rr.seed],
      a: world.groups.map(function (g) { return [g.id, g.individuals]; })
    });
  }

  return {
    SEASONS: SEASONS,
    ROLES: ROLES,
    TICKS_PER_SEASON: TICKS_PER_SEASON,
    STATE_BUCKETS: STATE_BUCKETS,
    seasonAt: seasonAt,
    defaultWorld: defaultWorld,
    defaultReturnRoute: defaultReturnRoute,
    ensureWorld: ensureWorld,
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
    returnCapacity: returnCapacity,
    initialState: initialState,
    emptyGroups: emptyGroups,
    normalizeState: normalizeState,
    stateTotal: stateTotal,
    flowTotals: flowTotals,
    journeySummary: journeySummary,
    seasonResources: seasonResources,
    applyTick: applyTick,
    advanceSeason: advanceSeason,
    runTicks: runTicks,
    cloneState: cloneState,
    makeRecord: makeRecord,
    reconcilePeriod: reconcilePeriod,
    seasonSnapshot: seasonSnapshot,
    toggleReturnRoute: toggleReturnRoute,
    setReturnMode: setReturnMode,
    setReturnQuota: setReturnQuota,
    toggleGrassReturnOpen: toggleGrassReturnOpen,
    setCorridorOpen: setCorridorOpen,
    scenarioDigest: scenarioDigest,
    twoSeasonCumulative: twoSeasonCumulative,
    communityAttribution: communityAttribution,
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
