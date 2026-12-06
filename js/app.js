/* GUI application for the seasonal migration project.
 * Depends on MigEngine (js/engine.js). No randomness; every action is
 * reproducible from the stored world snapshot.
 */
(function () {
  'use strict';
  const E = window.MigEngine;
  const TICKS = E.TICKS_PER_SEASON;

  const LS_KEYS = {
    project: 'mig.project.current.v1',
    practices: 'mig.practices.v1',
    selection: 'mig.eco.selection.v1'
  };

  const S = {
    world: null,
    sim: null,
    records: [],
    snapshots: [],
    annualStart: null,
    ledgerSeason: 'all',   // 'all' or seasonIndex number
    practices: [],
    ecoSelection: null,    // {kind:'current'|'practice', id}
    ecoTab: 'current',
    toastTimer: null,
    drag: null,
    canvasDpr: 1
  };

  /* ---------- small helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function fmt(n) { return (n | 0).toLocaleString('en-US'); }
  function seasonName(i) { return E.seasonAt(i).name; }
  function condNow() { return E.seasonConditions(S.world, S.sim.seasonIndex); }
  function totalsNow() { return E.flowTotals(S.sim.groups); }

  function toast(msg, warn) {
    let el = document.querySelector('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.className = 'toast show' + (warn ? ' warn' : '');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { el.className = 'toast'; }, 3200);
  }

  function status(msg) { $('statusLeft').textContent = msg; }

  /* ---------- persistence ---------- */
  function projectPayload() {
    return {
      format: 'season-migration-project',
      version: 1,
      savedAt: new Date().toISOString(),
      name: S.world.name,
      world: E.clone(S.world),
      sim: E.clone(S.sim),
      records: E.clone(S.records),
      snapshots: E.clone(S.snapshots),
      practices: E.clone(S.practices),
      ui: { ecoSelection: S.ecoSelection }
    };
  }

  function persistLocal() {
    try {
      localStorage.setItem(LS_KEYS.project, JSON.stringify(projectPayload()));
      localStorage.setItem(LS_KEYS.practices, JSON.stringify(S.practices));
      localStorage.setItem(LS_KEYS.selection, JSON.stringify(S.ecoSelection));
    } catch (e) { /* storage may be unavailable; app still works in-memory */ }
  }

  function resetSim() {
    S.sim = E.initialState(S.world);
    S.records = [];
    S.snapshots = [];
    S.annualStart = {
      seasonIndex: S.sim.seasonIndex, seasonKey: E.seasonAt(S.sim.seasonIndex).key,
      origin: E.totalIndividuals(S.world), corridor: 0, destination: 0
    };
    S.ledgerSeason = 'all';
  }

  function loadProjectData(data) {
    if (!data || data.format !== 'season-migration-project' || !data.world) {
      throw new Error('不是有效的项目文件');
    }
    S.world = E.clone(data.world);
    if (data.sim && data.sim.groups) {
      S.sim = E.clone(data.sim);
      if (!S.sim.resources) S.sim.resources = null;
    } else {
      S.sim = E.initialState(S.world);
    }
    S.records = Array.isArray(data.records) ? data.records : [];
    S.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
    S.ecoSelection = (data.ui && data.ui.ecoSelection) || S.ecoSelection;
    if (Array.isArray(data.practices)) S.practices = data.practices;
    S.annualStart = {
      seasonIndex: 0, seasonKey: 'dry',
      origin: E.totalIndividuals(S.world), corridor: 0, destination: 0
    };
    S.ledgerSeason = 'all';
    normalizeWorld();
  }

  function normalizeWorld() {
    if (!S.world.config) S.world.config = {};
    const cfg = S.world.config;
    // carry every new seasonal-migration switch with a safe default so older
    // project files keep loading and running
    const defaults = {
      seed: 0, restEnabled: true, rejoinEnabled: true, returnEnabled: true,
      returnMode: 'quota', returnQuota: 6, returnSeasonMod: 1,
      retention: false, retentionTap: false, returnCorridorId: 'c3'
    };
    Object.keys(defaults).forEach(function (k) {
      if (cfg[k] == null) cfg[k] = defaults[k];
    });
    if (cfg.returnMode !== 'stock') cfg.returnMode = 'quota';
    S.world.grasslands.forEach(function (g) {
      ['dry', 'wet'].forEach(function (s) {
        if (!g[s]) return;
        // new rules default to the same per-role intent as defaultWorld:
        // stopover rests; origin and destination start with the rule off
        const on = g.role === 'stopover';
        if (g[s].rest == null) g[s].rest = on;
        if (g[s].rejoin == null) g[s].rejoin = on;
        if (g[s].returnQuota == null) g[s].returnQuota = 0;
      });
    });
    S.world.corridors.forEach(function (c) {
      ['dry', 'wet'].forEach(function (s) {
        if (!c[s]) return;
        if (c[s].returnQuota == null) c[s].returnQuota = 0;
      });
    });
    if (!E.returnCorridor(S.world)) {
      S.world.corridors.push({ id: 'c3', role: 'return', name: '返迁备用通道',
        from: 'east', to: 'pass',
        dry: { capacity: 12, open: true, returnQuota: 6 },
        wet: { capacity: 14, open: true, returnQuota: 7 } });
    }
    S.world.groups.forEach(function (g) {
      const slots = ['origin', 'queue', 'corridor', 'stopover', 'detour', 'rest',
        'originRest', 'retention', 'returning', 'arrived', 'lateArrived'];
      if (!(g.id in S.sim.groups)) {
        S.sim.groups[g.id] = E.emptyGroups(S.world)[g.id] || {};
        S.sim.groups[g.id].origin = Math.max(0, g.individuals | 0);
      } else {
        slots.forEach(function (k) {
          if (S.sim.groups[g.id][k] == null) S.sim.groups[g.id][k] = 0;
        });
        // legacy state kept "destination"; fold each nonzero value into
        // "arrived" exactly once (new runs never write destination)
        if (S.sim.groups[g.id].destination > 0) {
          S.sim.groups[g.id].arrived += S.sim.groups[g.id].destination;
          S.sim.groups[g.id].destination = 0;
        }
      }
    });
    if (!S.sim.identities) S.sim.identities = {};
    if (!S.sim.returnQuotaUsed) S.sim.returnQuotaUsed = {};
    if (S.sim.peakSeason == null) S.sim.peakSeason = S.world.config.peakSeason;
    if (S.sim.arrived && S.sim.arrived.sum != null) S.sim.arrived.arrived = S.sim.arrived.sum;
    if (!S.sim.arrived) S.sim.arrived = E.initialState(S.world).arrived;
    if (!S.sim.arrived.byGroup) S.sim.arrived = E.initialState(S.world).arrived;
    // rebuild cumulative counters from live groups when an older file lacks
    // them, so the two-season roll-up and peak meaning stay consistent
    const anyCumulative = Object.keys(S.sim.arrived.byGroup || {}).some(function (id) {
      const it = S.sim.arrived.byGroup[id];
      return it && (it.arrived || it.missed || it.departed);
    });
    if (!anyCumulative) {
      S.sim.arrived = E.initialState(S.world).arrived;
      Object.keys(S.sim.groups).forEach(function (id) {
        const st = S.sim.arrived.byGroup[id];
        if (!st) return;
        const g = S.sim.groups[id];
        st.arrived = g.arrived || 0;
        st.lateArrived = g.lateArrived || 0;
        st.departed = (g.queue || 0) + (g.corridor || 0) + (g.stopover || 0) +
          (g.detour || 0) + (g.rest || 0) + (g.retention || 0) + (g.returning || 0) + (g.arrived || 0);
        S.sim.arrived.arrived += st.arrived;
        S.sim.arrived.lateArrived += st.lateArrived;
        S.sim.arrived.departed += st.departed;
      });
    }
    Object.keys(S.sim.arrived.byGroup || {}).forEach(function (id) {
      const it = S.sim.arrived.byGroup[id];
      if (it.missed == null) it.missed = 0;
      if (it.lateArrived == null) it.lateArrived = 0;
      if (it.returned == null) it.returned = 0;
    });
    const dest = E.byRole(S.world, 'destination');
    const maxPatches = Math.max(dest.dry.patches, dest.wet.patches);
    S.world.config.boundaryPatches = Math.min(S.world.config.boundaryPatches, maxPatches);
    const range = $('boundaryRange');
    range.max = String(Math.max(1, Math.max(dest.dry.patches, dest.wet.patches)));
    range.value = String(S.world.config.boundaryPatches);
    $('boundaryOut').textContent = String(S.world.config.boundaryPatches);
    const seedInput = $('seedInput');
    if (seedInput) seedInput.value = String(S.world.config.seed);
  }

  function bootstrap() {
    let restored = false;
    try {
      const raw = localStorage.getItem(LS_KEYS.project);
      if (raw) { loadProjectData(JSON.parse(raw)); restored = true; }
      const pra = localStorage.getItem(LS_KEYS.practices);
      if (pra) S.practices = JSON.parse(pra) || [];
      const sel = localStorage.getItem(LS_KEYS.selection);
      if (sel && sel !== 'null') S.ecoSelection = JSON.parse(sel);
    } catch (e) { restored = false; }
    if (!restored || !S.world) {
      S.world = E.defaultWorld();
      resetSim();
    }
    normalizeWorld();
  }

  /* shared action registry populated by ui.js; map.js and the public API
   * dispatch through it so load order stays simple. */
  const fns = {};

  window.MigApp = {
    state: S,
    E: E,
    fns: fns,
    advanceSeason: function () { return fns.advanceSeason(); },
    stepTick: function () { return fns.stepTick(); },
    advanceSeasons: function (n) { for (let i = 0; i < n; i++) fns.advanceSeason(); },
    setBoundary: function (n) { fns.applyBoundary(n); },
    setRule: function (rule, value, seasonKey, role) { return fns.applyRule(rule, value, seasonKey, role); },
    setConfig: function (key, value) { return fns.applyConfig(key, value); },
    toggleExit: function (id, open, seasonKey) { return fns.applyExit(id, open, seasonKey); },
    itinerary: function () { return E.itineraryReport(S.sim); },
    runExercise: function (id) { return fns.runExercise(id); },
    storePractice: function () { return fns.storePractice(); },
    recomputePractice: function (id) { return fns.recomputePractice(id); },
    saveProject: function () { return projectPayload(); },
    loadProjectData: function (d) { loadProjectData(d); fns.renderAll(); },
    selectEco: function (kind, id) { fns.selectEco(kind, id); },
    openEco: function () { fns.openEco(); },
    closeEco: function () { fns.closeEco(); },
    totalIndividuals: function () { return totalsNow().all; },
    renderAll: function () { fns.renderAll(); }
  };

  const APP = {
    S: S, E: E, fns: fns, $: $, fmt: fmt, seasonName: seasonName, condNow: condNow,
    totalsNow: totalsNow, toast: toast, status: status, persistLocal: persistLocal,
    resetSim: resetSim, normalizeWorld: normalizeWorld, projectPayload: projectPayload,
    loadProjectData: loadProjectData, bootstrap: bootstrap, TICKS: TICKS, LS_KEYS: LS_KEYS
  };
  window.MigApp._ = APP;
  window.MigApp._renderAll = function () { fns.renderAll(); };
})();
