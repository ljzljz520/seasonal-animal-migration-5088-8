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

  /* ---- optional rules (segment rest / return route / retention) --------
   * Each rule may be switched per season on a grassland ("分旱湿季 ... 开关").
   * config.<name> is the master switch; grassland[season].<name> the local one.
   * A rule is active only when both the master and the local switch are on. */
  const RULE_FLAGS = ['rest', 'rejoin'];
  const RULE_CONFIG = { rest: 'restEnabled', rejoin: 'rejoinEnabled' };

  function ruleOn(world, grass, seasonKey, rule) {
    if (!grass) return false;
    const cfg = world.config || {};
    if (cfg[RULE_CONFIG[rule]] === false) return false;
    const s = grass[seasonKey];
    return !!s && s[rule] !== false;
  }

  function restActive(world, index) {
    return ruleOn(world, byRole(world, 'stopover'), seasonAt(index).key, 'rest');
  }
  function rejoinActive(world, index) {
    return ruleOn(world, byRole(world, 'stopover'), seasonAt(index).key, 'rejoin');
  }
  /* origin-side rest: a share of the seed population defers departure when the
   * origin grassland has rest switched on for that season.  It resumes only
   * when the origin grassland's rejoin switch is on. */
  function originRestActive(world, index) {
    return ruleOn(world, byRole(world, 'origin'), seasonAt(index).key, 'rest');
  }
  function originRejoinActive(world, index) {
    return ruleOn(world, byRole(world, 'origin'), seasonAt(index).key, 'rejoin');
  }
  /* destination-side rest: the terminal habitat pauses new landings for that
   * season (rest), and its rejoin switch lets landings resume. */
  function destinationResting(world, index) {
    const dest = byRole(world, 'destination');
    const key = seasonAt(index).key;
    return ruleOn(world, dest, key, 'rest') && !ruleOn(world, dest, key, 'rejoin');
  }
  function returnActive(world, index) {
    const cfg = world.config || {};
    if (cfg.returnEnabled === false) return false;
    if (((index | 0) % 2 + 2) % 2 !== clampInt(cfg.returnSeasonMod, 0, 1, 1)) return false;
    return !!returnCorridor(world);
  }
  function retentionActive(world, index) {
    const cfg = world.config || {};
    return cfg.retention === true;
  }
  function returnCorridor(world) {
    const want = world.config && world.config.returnCorridorId;
    const c = world.corridors.filter(function (x) { return x.role === 'return' && x.id === want; })[0]
      || world.corridors.filter(function (x) { return x.role === 'return'; })[0];
    return c || null;
  }
  function returnMode(world) {
    return world.config.returnMode === 'stock' ? 'stock' : 'quota';
  }

  /* ---- fixed-seed, deterministic patch landing ------------------------- */
  function strHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h ^= h << 13; h ^= h >> 17; h ^= h << 5;
      h = (h >>> 0);
    }
    return h >>> 0;
  }
  function mix32(a, b) {
    let h = (a ^ (b + 0x9e3779b9 + (a << 6) + (a >> 2)) >>> 0);
    h ^= h << 13; h ^= h >> 17; h ^= h << 5;
    return h >>> 0;
  }
  function hashState(seed, seasonIndex, groupId, op) {
    return mix32(mix32(strHash(String(groupId)), seed | 0),
      mix32(seasonIndex | 0, strHash(op || 'pos')) | 0);
  }
  /* Which patch (1..n) a group lands on; fixed by seed, season and identity. */
  function patchFor(world, index, groupId, n, op) {
    if (n <= 0) return 0;
    const seed = clampInt(world.config && world.config.seed, 0, 2147483647, 0);
    return (hashState(seed, index, groupId, op) % n) + 1;
  }
  /* Spread a count across n patches, deterministic order, may leave some patches empty. */
  function spreadAcrossPatches(seed, seasonIndex, groupId, n, count, op) {
    const patches = [];
    if (n <= 0 || count <= 0) return patches;
    for (let k = 0; k < n && count > 0; k++) {
      const h = hashState(seed, seasonIndex, groupId, (op || 'pos') + ':' + k);
      if (h % 3 === 0 && patches.length < count - 1) continue;   // leave a gap
      const put = Math.min(count, 1 + (h % 5));
      patches.push({ patch: k + 1, count: put });
      count -= put;
    }
    if (patches.length && count > 0) patches[0].count += count;
    else if (count > 0) patches.push({ patch: 1, count: count });
    return patches;
  }

  function defaultWorld() {
    return {
      version: 1,
      name: '分旱湿季·三片草原',
      grasslands: [
        { id: 'west', role: 'origin', name: '西原草原', x: 0,
          dry: { patches: 6, foodPerPatch: 8, capacityPerPatch: 24, open: true, rest: false, rejoin: false },
          wet: { patches: 9, foodPerPatch: 10, capacityPerPatch: 30, open: true, rest: false, rejoin: false } },
        { id: 'pass', role: 'stopover', name: '走廊草原', x: 1,
          dry: { patches: 4, foodPerPatch: 6, capacityPerPatch: 20, open: true, rest: true, rejoin: true },
          wet: { patches: 6, foodPerPatch: 7, capacityPerPatch: 24, open: true, rest: true, rejoin: true } },
        { id: 'east', role: 'destination', name: '东岸草原', x: 2,
          dry: { patches: 7, foodPerPatch: 9, capacityPerPatch: 22, open: true, rest: false, rejoin: false },
          wet: { patches: 10, foodPerPatch: 11, capacityPerPatch: 28, open: true, rest: false, rejoin: false } }
      ],
      corridors: [
        { id: 'c1', role: 'migration', name: '迁徙通廊', from: 'west', to: 'pass',
          dry: { capacity: 30, open: true, returnQuota: 0 }, wet: { capacity: 36, open: true, returnQuota: 0 } },
        { id: 'c2', role: 'exit', name: '东出口', from: 'pass', to: 'east',
          dry: { capacity: 24, open: true, returnQuota: 0 }, wet: { capacity: 30, open: true, returnQuota: 0 } },
        { id: 'c3', role: 'return', name: '返迁备用通道', from: 'east', to: 'pass', active: true,
          dry: { capacity: 12, open: true, returnQuota: 6 }, wet: { capacity: 14, open: true, returnQuota: 7 } },
        { id: 'c4', role: 'exit', name: '替代出口', from: 'pass', to: 'east',
          dry: { capacity: 16, open: false, returnQuota: 0 }, wet: { capacity: 18, open: false, returnQuota: 0 } }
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
        seed: 0,
        restEnabled: true,
        returnEnabled: true,
        rejoinEnabled: true,
        returnMode: 'quota',
        returnQuota: 6,
        returnSeasonMod: 1,
        retention: false,
        retentionTap: false,
        returnCorridorId: 'c3'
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
    const rc = returnCorridor(world);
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
      seed: clampInt(world.config.seed, 0, 2147483647, 0),
      restEnabled: !!world.config.restEnabled,
      rejoinEnabled: !!world.config.rejoinEnabled,
      returnEnabled: !!world.config.returnEnabled,
      returnSeasonMod: clampInt(world.config.returnSeasonMod, 0, 1, 1),
      returnMode: returnMode(world),
      returnQuota: clampInt(world.config.returnQuota, 0, 999, 0),
      retention: !!world.config.retention,
      retentionTap: !!world.config.retentionTap,
      restActive: restActive(world, index),
      rejoinActive: rejoinActive(world, index),
      returnActive: returnActive(world, index),
      retentionActive: retentionActive(world, index),
      returnCorridor: rc ? { id: rc.id, name: rc.name, from: rc.from, to: rc.to,
        active: !!rc[sd.key].open, capacity: rc[sd.key].capacity | 0,
        open: !!rc[sd.key].open, quota: rc[sd.key].returnQuota | 0,
        activeCapacity: rc[sd.key].open ? Math.max(0, rc[sd.key].capacity | 0) : 0,
        activeQuota: rc[sd.key].open ? Math.max(0, rc[sd.key].returnQuota | 0) : 0 } : null,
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
          capacitySeason: patches * Math.max(0, cfg.capacityPerPatch | 0),
          rest: !!cfg.rest, rejoin: !!cfg.rejoin,
          restActive: ruleOn(world, g, sd.key, 'rest'),
          rejoinActive: ruleOn(world, g, sd.key, 'rejoin')
        };
      }),
      corridors: world.corridors.map(function (c) {
        const cfg = c[sd.key];
        return {
          id: c.id, role: c.role, name: c.name,
          active: !!cfg.open,
          open: !!cfg.open,
          capacity: Math.max(0, cfg.capacity | 0),
          returnQuota: Math.max(0, cfg.returnQuota | 0),
          activeCapacity: cfg.open ? Math.max(0, cfg.capacity | 0) : 0
        };
      })
    };
  }

  const GROUP_SLOTS = ['origin', 'queue', 'corridor', 'stopover', 'detour', 'rest',
    'originRest', 'retention', 'returning', 'arrived', 'lateArrived'];

  function freshGroup(individuals) {
    const g = {};
    GROUP_SLOTS.forEach(function (k) { g[k] = 0; });
    g.origin = Math.max(0, individuals | 0);
    g.restSince = null;
    return g;
  }

  function initialState(world) {
    const groups = {};
    const itin = {};
    world.groups.forEach(function (g) {
      groups[g.id] = freshGroup(g.individuals);
      itin[g.id] = null;
    });
    return {
      seasonIndex: clampInt(world.config.seasonIndex, 0, 9999, 0),
      groups: groups,
      identities: itin,
      // cumulative two-season accounting, never reset by season rollover
      arrived: itinTracking(world, null),
      returnQuotaUsed: {}
    };
  }

  /* cumulative counters kept per run: arrived, lateArrived, returned, missed */
  function itinTracking(world, seedState) {
    const t = {
      arrived: 0, lateArrived: 0, returned: 0, missed: 0,
      departed: 0, immigrated: 0,
      byGroup: {}, seasons: {}
    };
    (world.groups || []).forEach(function (g) {
      t.byGroup[g.id] = { arrived: 0, lateArrived: 0, returned: 0, missed: 0,
        departed: 0, immigrated: 0, firstArrivedSeason: null };
    });
    if (seedState) {
      ['arrived', 'lateArrived', 'returned', 'missed', 'departed', 'immigrated'].forEach(function (k) {
        if (Number(seedState[k]) > 0) t[k] = Number(seedState[k]);
      });
      if (seedState.byGroup) {
        Object.keys(seedState.byGroup).forEach(function (id) {
          if (t.byGroup[id]) t.byGroup[id] = clone(seedState.byGroup[id]);
        });
      }
      if (seedState.seasons) t.seasons = clone(seedState.seasons);
    }
    return t;
  }

  function emptyGroups(world) {
    const groups = {};
    world.groups.forEach(function (g) {
      groups[g.id] = freshGroup(0);
    });
    return groups;
  }

  /* whose itinerary a group is on this season:
   *   'forward' — first outward passage, never arrived;
   *   'back'    — tucked into a stopover / returning along a return route;
   *   'arrived' — already reached the destination (may still return later). */
  function identityFor(state, id) {
    return state.identities && state.identities[id] ? state.identities[id] : null;
  }
  function journeyFor(state, id) {
    const it = identityFor(state, id);
    return it ? it.journey : 'forward';
  }
  function setJourney(state, id, journey, index, extra) {
    if (!state.identities) state.identities = {};
    const prev = state.identities[id] || { id: id, firstOutSeason: null, journey: 'forward', restCycles: 0 };
    state.identities[id] = {
      id: id,
      firstOutSeason: prev.firstOutSeason == null ? index : prev.firstOutSeason,
      journey: journey,
      restCycles: prev.restCycles || 0,
      lastSeason: index,
      note: (extra && extra.note) || prev.note || ''
    };
    return state.identities[id];
  }

  /* total individuals carried by a state (conservation invariant).
   * `lateArrived` is a derived subset of `arrived`, so it is not summed. */
  const PHYSICAL_SLOTS = ['origin', 'queue', 'corridor', 'stopover', 'detour', 'rest',
    'originRest', 'retention', 'returning', 'arrived'];
  function stateTotal(state) {
    return Object.keys(state.groups).reduce(function (acc, id) {
      const g = state.groups[id];
      return acc + PHYSICAL_SLOTS.reduce(function (s, k) { return s + (g[k] || 0); }, 0);
    }, 0);
  }

  function flowTotals(groups) {
    const t = { origin: 0, queue: 0, corridor: 0, stopover: 0, rest: 0, originRest: 0,
      retention: 0, returning: 0, arrived: 0, lateArrived: 0, detour: 0, destination: 0 };
    Object.keys(groups).forEach(function (id) {
      Object.keys(t).forEach(function (k) { t[k] += groups[id][k] || 0; });
    });
    // "destination" = total ever arrived (forward + later seasons); "lateArrived"
    // is the subset of those that missed the peak season and landed anyway.
    t.destination = t.arrived;
    t.startSide = t.origin + t.queue;
    t.away = t.retention;                                     // 滞留在外地
    t.corridorSide = t.corridor + t.detour + t.returning;     // 途中（含返迁）
    t.restSide = t.rest + t.retention + t.originRest;
    t.all = t.startSide + t.corridorSide + t.stopover + t.restSide + t.arrived;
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
      // optional seasonal intake from previous-season stock: the stopover may
      // only absorb as much as it actually holds ("按停歇地实际库存分季接纳").
      let stopCarry = null;
      if (cond.returnMode === 'stock' && st.prevStopover != null) stopCarry = st.prevStopover;
      st.resources = seasonResources(world, idx, stopCarry == null ? null : { stopover: stopCarry });
      st.resources.seasonIndex = idx;
      st.foodUsed = { destination: 0, stopover: 0 };
    }
    if (st.identities == null) st.identities = {};
    if (!st.arrived) st.arrived = itinTracking(world, null);
    if (!st.returnQuotaUsed) st.returnQuotaUsed = {};
    if (st.peakSeason == null) st.peakSeason = cond.peakSeason;
    if (cond.index % 2 === 0 || st.seasonsSeen == null) st.seasonsSeen = st.seasonsSeen || {};
    st.seasonsSeen[idx] = true;

    const order = cond.arrivalOrder;
    const corridor = cond.corridors.filter(function (c) { return c.role === 'migration'; })[0]
      || cond.corridors.filter(function (c) { return c.active; })[0];
    const exits = cond.corridors.filter(function (c) { return c.role === 'exit'; });
    const rc = cond.returnCorridor;
    const dest = cond.grasslands.filter(function (g) { return g.role === 'destination'; })[0];
    const stop = cond.grasslands.filter(function (g) { return g.role === 'stopover'; })[0];
    const corrCap = corridor ? corridor.activeCapacity : 0;
    const exitCap = exits.length
      ? sum(exits.map(function (c) { return c.activeCapacity; }))
      : Infinity;
    const destCap = dest ? dest.capacitySeason : 0;
    const stopCap = stop ? stop.capacitySeason : 0;
    const policy = cond.policy;
    const returnOn = cond.returnActive && rc && rc.activeCapacity > 0;
    let exitUsed = 0, returnUsed = 0;

    // season-scoped return quota, shared by both directions (预留返迁通道配额)
    if (!returnOn) st.returnQuotaUsed[idx] = 0;
    if (st.returnQuotaUsed[idx] == null) st.returnQuotaUsed[idx] = 0;

    // which identity is fed into a slot that changed role
    order.forEach(function (id) {
      const g = st.groups[id];
      const journey = g.stopover > 0 ? 'back' : (g.arrived > 0 ? 'arrived' : 'forward');
      setJourney(st, id, journey, idx);
    });

    const snap = { seasonIndex: idx, seasonKey: T.key, tick: st.tick || 0 };
    const perGroup = {};

    order.forEach(function (id) {
      const g = st.groups[id];
      if (!g) return;
      const destUsed = sum(order.map(function (o) { return st.groups[o].arrived; }));
      const stopUsed = sum(order.map(function (o) { return st.groups[o].stopover; }));
      const corrUsed = sum(order.map(function (o) { return st.groups[o].corridor; }));

      const rec = { moved: 0, arrived: 0, queued: 0, detoured: 0, bounced: 0, consumedStopover: 0,
        joined: 0, late: 0, returned: 0, immigrated: 0, rested: 0, released: 0 };

      const it = st.arrived.byGroup[id] || (st.arrived.byGroup[id] = { arrived: 0, lateArrived: 0,
        returned: 0, missed: 0, departed: 0, immigrated: 0, firstArrivedSeason: null });
      const firstArrival = it.firstArrivedSeason == null;

      // 1) stopover -> destination: destination food, destination capacity,
      //    AND the exit corridor throughput all bound the same move.  When the
      //    destination grassland is "resting" this season its gates stay shut,
      //    so the stopover cohort backs up until its rejoin switch resumes.
      const destResting = destinationResting(world, idx);
      const absorbCap = destResting ? 0 : Math.min(destCap - destUsed, st.resources.destination,
        Math.max(0, exitCap - exitUsed));
      const absorbed = Math.max(0, Math.min(g.stopover, absorbCap));
      g.stopover -= absorbed;
      g.arrived += absorbed;
      // anyone still in transit when the peak season ends was flagged as having
      // missed the window; when such a cohort lands later it is booked as late
      let late = 0;
      if (it.missedArmed && it.missed > 0) {
        late = Math.min(absorbed, it.missed);
        it.missed -= late; st.arrived.missed -= late;
      }
      g.lateArrived += late;
      exitUsed += absorbed;
      st.resources.destination -= absorbed; st.foodUsed.destination += absorbed;
      rec.arrived = absorbed; rec.late = late;
      if (absorbed > 0) {
        it.arrived += absorbed;
        st.arrived.arrived += absorbed;
        if (late > 0) { it.lateArrived += late; st.arrived.lateArrived += late; }
        if (it.firstArrivedSeason == null) it.firstArrivedSeason = idx;
        setJourney(st, id, 'arrived', idx);
        repatchArrival(world, st, idx, id, absorbed, late);
      }

      // 2) corridor -> stopover (limited by stopover capacity; food consumed separately)
      let deliverLeft = Math.max(0, stopCap - stopUsed);
      let foodLeft = st.resources.stopover;
      const dCorr = Math.min(g.corridor, deliverLeft);
      const sCorr = Math.min(dCorr, foodLeft);
      g.corridor -= dCorr;
      g.stopover += sCorr;
      st.resources.stopover -= sCorr; st.foodUsed.stopover += sCorr;
      deliverLeft -= dCorr; foodLeft -= sCorr;
      rec.consumedStopover = sCorr;
      rec.bounced = dCorr - sCorr;      // could not be fed, fall back to queue
      g.queue += rec.bounced;
      if (sCorr > 0) setJourney(st, id, 'back', idx);   // tucked onto the stopover

      // 2a) returning travellers are admitted by the stopover using the same
      //     capacity + food gates; unfed ones wait in the return channel.
      const dRet = Math.min(g.returning, deliverLeft);
      const sRet = Math.min(dRet, foodLeft);
      g.returning -= dRet;
      g.stopover += sRet;
      g.returning += dRet - sRet;      // stay travelling if the stopover cannot feed them
      st.resources.stopover -= sRet; st.foodUsed.stopover += sRet;
      rec.consumedStopover += sRet;
      if (sRet > 0) setJourney(st, id, 'back', idx, { note: '返迁抵达停歇地' });

      // 2b) segmented rest: where the stopover has rest switched on this season,
      //     a share of the stopover cohort pauses here for a rest cycle instead
      //     of pressing on to the destination; they stay out of the queue so a
      //     later season can re-admit them ("滞留群体可以重新启程").
      if (cond.restActive && g.stopover > 0) {
        const free = deliverLeft;
        const share = Math.max(0, Math.floor(g.stopover / 2));
        const take = Math.min(free, share);
        if (take > 0) {
          g.stopover -= take; g.rest += take;
          g.restSince = idx;                  // cannot rejoin in the same season
          rec.rested = take;
          st.arrived.rested = (st.arrived.rested || 0) + take;
          const ident = setJourney(st, id, 'back', idx);
          ident.restCycles = (ident.restCycles || 0) + 1;
        }
      }

      // 2c) rejoin: a resting cohort resumes the journey in a LATER season when
      //     the stopover has rejoin switched on and there is room for it.
      if (cond.rejoinActive && g.rest > 0 && g.restSince != null && g.restSince < idx) {
        const joined = Math.min(g.rest, deliverLeft);
        if (joined > 0) {
          g.rest -= joined; g.stopover += joined;
          rec.joined = joined;
          st.arrived.rejoined = (st.arrived.rejoined || 0) + joined;
          if (g.rest === 0) g.restSince = null;
          setJourney(st, id, 'back', idx);   // 'back' until it lands again
        }
      }

      // 2d) return route: arrived animals head back across a reserved return
      //     channel (预留返迁通道配额) or a stock-fed seasonal intake.  They keep
      //     their own itinerary identity while travelling back, then re-enter the
      //     stopover (rejoin) rather than the seed queue.
      if (returnOn && g.arrived > 0) {
        const quota = cond.returnMode === 'quota'
          ? Math.max(0, (rc.activeQuota || 0) - (st.returnQuotaUsed[idx] || 0))
          : Math.max(0, rc.activeCapacity);
        const capacityLeft = Math.max(0, rc.activeCapacity - returnUsed);
        const move = Math.max(0, Math.min(g.arrived, Math.min(quota, capacityLeft)));
        if (move > 0) {
          g.arrived -= move;
          g.returning += move;
          returnUsed += move;
          if (cond.returnMode === 'quota') st.returnQuotaUsed[idx] += move;
          rec.returned = move;
          it.returned += move;
          st.arrived.returned += move;
          setJourney(st, id, 'back', idx, { note: '返迁通道 ' + rc.name });
          repatchReturn(world, st, idx, id, move);
        }
      }

      // 3) queue -> corridor (corridor throughput capacity)
      const moveCap = Math.max(0, corrCap - corrUsed);
      const moved = Math.max(0, Math.min(g.queue, moveCap));
      g.queue -= moved; g.corridor += moved;
      rec.moved = moved;

      // 4) origin -> queue (emigrants enter waiting queue by corridor capacity)
      //    origin-side rest (if that grassland's seasonal switch is on) leaves
      //    a share in a resting pool instead, so departure can spill to a later
      //    season and re-start when the switch is on again.
      if (originRestActive(world, idx) && g.origin > 0) {
        const heldBack = Math.max(0, Math.min(g.origin, Math.floor(g.origin / 4)));
        g.origin -= heldBack; g.originRest += heldBack;
        rec.originRest = heldBack;
      }
      const qin = Math.min(g.origin, corrCap);
      g.origin -= qin; g.queue += qin;
      rec.queued = qin;
      if (qin > 0) { it.departed += qin; st.arrived.departed += qin; }

      // origin rest resumes only when its origin grassland's rejoin switch is on
      // and the corridor has spare throughput or a later season begins
      if (originRejoinActive(world, idx) && g.originRest > 0) {
        const back = Math.min(g.originRest, Math.max(0, corrCap - corrUsed - moved));
        if (back > 0) {
          g.originRest -= back; g.queue += back;
          rec.originReleased = (rec.originReleased || 0) + back;
          it.departed += back; st.arrived.departed += back;
        }
      }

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

      // 6) retention & release around the old/new exits:
      //    with retention switched on, a cohort that cannot pass a blocked exit
      //    waits in the stopover's retention pocket (滞留); once a replacement
      //    exit opens the pocket drains into the destination (启程).  Without
      //    retention the old behaviour stays: the stopover simply backs up.
      const exitBlocked = exitCap === 0;
      if (cond.retentionActive && exitBlocked && g.stopover > 0) {
        const held = g.stopover;              // cannot leave: hold at the stopover
        g.stopover -= held; g.retention += held;
        rec.held = held;
        st.arrived.held = (st.arrived.held || 0) + held;
      } else if (g.retention > 0 && exitCap > 0) {
        const heal = Math.min(g.retention, Math.max(0, destCap - destUsed), st.resources.destination,
          Math.max(0, exitCap - exitUsed));
        g.retention -= heal; g.arrived += heal;
        exitUsed += heal;
        st.resources.destination -= heal; st.foodUsed.destination += heal;
        rec.released = heal;
        rec.arrived = (rec.arrived || 0) + heal;
        it.arrived += heal; st.arrived.arrived += heal;
        if (it.firstArrivedSeason == null) it.firstArrivedSeason = idx;
        st.arrived.releasedTotal = (st.arrived.releasedTotal || 0) + heal;
        setJourney(st, id, 'arrived', idx);
        repatchArrival(world, st, idx, id, heal, 0);
      }

      perGroup[id] = rec;
    });

    st.tick = (st.tick || 0) + 1;
    st.lastTick = { seasonIndex: idx, seasonKey: T.key, tick: st.tick, order: order,
      perGroup: perGroup, returnUsed: returnUsed, exitUsed: exitUsed };
    return st;
  }

  function journeyIsForward(st, id) {
    const it = st.identities && st.identities[id];
    return !it || it.journey === 'forward';
  }

  /* Peak-season boundary: any individual still in transit (not yet landed)
   * when the peak season ends has missed the breeding window.  Counted once,
   * the two-season roll-up stays reconciliable:
   *     累积抵达 + 错过繁殖期 == 起点出发总量
   * `lateArrived` is the subset of arrivals that landed after the peak. */
  function foldPeakSeason(st) {
    const peak = (st.peakSeason != null) ? st.peakSeason : 0;
    if (!st.arrived) st.arrived = itinTracking(null, null);
    if (!st.missedFold) st.missedFold = {};
    if (st.missedFold[peak]) return;
    Object.keys(st.groups).forEach(function (id) {
      const g = st.groups[id];
      const it = st.arrived.byGroup[id] || (st.arrived.byGroup[id] = { arrived: 0, lateArrived: 0,
        returned: 0, missed: 0, departed: 0, immigrated: 0, firstArrivedSeason: null });
      const stranded = (g.queue || 0) + (g.corridor || 0) + (g.stopover || 0) +
        (g.rest || 0) + (g.detour || 0) + (g.returning || 0);
      if (stranded > 0) {
        it.missed += stranded;
        st.arrived.missed += stranded;
        it.missedSeason = peak;
        it.missedArmed = true;               // later landings book as late
      }
    });
    st.missedFold[peak] = true;
  }

  /* Advance one season: fold the peak boundary and carry the stopover stock. */
  function advanceSeason(world, st) {
    if (!st.arrived) st.arrived = itinTracking(world, null);
    foldPeakSeason(st);
    st.prevStopover = sum(Object.keys(st.groups).map(function (id) {
      return (st.groups[id].stopover || 0) + (st.groups[id].rest || 0);
    }));
    st.seasonIndex += 1;
    st.tick = 0;
    st.resources = null;
    st.foodUsed = null;
    return st;
  }
  function repatchArrival(world, st, idx, id, count, late) {
    const cond = seasonConditions(world, idx);
    const dest = cond.grasslands.filter(function (g) { return g.role === 'destination'; })[0];
    const n = dest ? dest.activePatches : 0;
    if (!st.arrivalPatches) st.arrivalPatches = {};
    if (!st.arrivalPatches[idx]) st.arrivalPatches[idx] = {};
    const key = id;
    const cur = st.arrivalPatches[idx][key] || (st.arrivalPatches[idx][key] = { group: id,
      patches: spreadAcrossPatches(cond.seed, idx, id, n, 0, 'arrive'), total: 0 });
    cur.total += count;
    cur.patches = spreadAcrossPatches(cond.seed, idx, id, n, cur.total, 'arrive');
    cur.late = (cur.late || 0) + (late || 0);
    return cur;
  }
  function repatchReturn(world, st, idx, id, count) {
    const cond = seasonConditions(world, idx);
    const stop = cond.grasslands.filter(function (g) { return g.role === 'stopover'; })[0];
    const n = stop ? stop.activePatches : 0;
    if (!st.returnPatches) st.returnPatches = {};
    if (!st.returnPatches[idx]) st.returnPatches[idx] = {};
    const cur = st.returnPatches[idx][id] || (st.returnPatches[idx][id] = { group: id, patches: [], total: 0 });
    cur.total += count;
    cur.patches = spreadAcrossPatches(cond.seed, idx, id, n, cur.total, 'return');
    return cur;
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
    const rest = t.restSide;
    const total = t.all;
    const check = arrived + corridor + stopover + rest + start + waiting;
    const late = t.lateArrived;    return {
      arrivals: arrived, waiting: waiting, start: start, corridor: corridor,
      stopover: stopover, rest: rest, lateArrivals: late, total: total,
      check: check, ok: check === total,
      note: '到达 ' + arrived + ' + 候迁 ' + waiting + ' + 起点 ' + start +
        ' + 途中 ' + (corridor + stopover) + ' + 停歇/滞留 ' + rest + ' = ' + check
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
      corridor: t.corridorSide,   // 廊道 (通廊 + 绕行 + 返迁途中)
      destination: t.destination, // 已抵达
      lateArrived: t.lateArrived,
      stopover: t.stopover,
      rest: t.restSide,           // 停歇/滞留（分段停歇与滞留）
      returning: t.returning,     // 返迁途中
      arrived: t.arrived,
      sameSeason: true,
      label: last.label
    };
  }

  /* Growth accounting read over the whole run: this season vs the one before,
   * never reset, so "两季累积抵达" can be re-checked at any point. */
  function itineraryReport(st) {
    const a = st.arrived || { byGroup: {}, seasons: {} };
    const total = stateTotal(st);
    const groups = Object.keys(a.byGroup || {}).map(function (id) {
      const it = a.byGroup[id];
      return {
        id: id,
        arrived: it.arrived || 0,
        lateArrived: it.lateArrived || 0,
        returned: it.returned || 0,
        missed: it.missed || 0,
        departed: it.departed || 0,
        immigrated: it.immigrated || 0,
        journey: (st.identities && st.identities[id] && st.identities[id].journey) || 'forward',
        firstArrivedSeason: it.firstArrivedSeason
      };
    });
    const arrived = a.arrived || 0;
    const late = a.lateArrived || 0;
    const missed = a.missed || 0;
    return {
      arrived: arrived,
      lateArrived: late,
      returned: a.returned || 0,
      missed: missed,
      departed: a.departed || 0,
      immigrated: a.immigrated || 0,
      total: total,
      conservationOk: arrived + (total - arrived) === total,
      groups: groups,
      note: '两季累积抵达 ' + arrived + '（其中错过繁殖期 ' + late + '）· 错过繁殖期 ' + missed +
        ' · 返迁 ' + (a.returned || 0)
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
      r: [world.config.seed, world.config.restEnabled, world.config.rejoinEnabled,
        world.config.returnEnabled, world.config.returnMode, world.config.returnQuota,
        world.config.returnSeasonMod, world.config.retention, world.config.retentionTap],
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
    ruleOn: ruleOn,
    restActive: restActive,
    rejoinActive: rejoinActive,
    returnActive: returnActive,
    retentionActive: retentionActive,
    returnCorridor: returnCorridor,
    returnMode: returnMode,
    patchFor: patchFor,
    spreadAcrossPatches: spreadAcrossPatches,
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
    itineraryReport: itineraryReport,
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
