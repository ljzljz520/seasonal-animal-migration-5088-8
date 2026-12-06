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
    E.ensureWorld(S.world);
    if (data.sim && data.sim.groups) {
      S.sim = E.clone(data.sim);
      E.normalizeState(S.sim, S.world);
    } else {
      S.sim = E.initialState(S.world);
    }
    S.records = Array.isArray(data.records) ? data.records : [];
    S.records.forEach(function (r) {
      if (!r.totals) r.totals = E.flowTotals(r.groups || {});
      if (!r.reconcile) r.reconcile = E.reconcilePeriod(r);
      if (!r.journey) r.journey = { journeys: r.journeys || [], outbound: 0, ret: 0,
        arrived: 0, stranded: 0, missed: 0 };
      if (!Number.isFinite(Number(r.missedBreeding))) r.missedBreeding = 0;
      if (!Number.isFinite(Number(r.seasonArrived))) r.seasonArrived = 0;
      if (!Number.isFinite(Number(r.seasonReturned))) r.seasonReturned = 0;
    });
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
    E.ensureWorld(S.world);
    S.world.groups.forEach(function (g) {
      if (!(g.id in S.sim.groups)) {
        S.sim.groups[g.id] = { origin: Math.max(0, g.individuals | 0), queue: 0,
          stopover: 0, corridor: 0, detour: 0, destination: 0, returning: 0, home: 0 };
      }
    });
    E.normalizeState(S.sim, S.world);
    const dest = E.byRole(S.world, 'destination');
    const maxPatches = Math.max(dest.dry.patches, dest.wet.patches);
    S.world.config.boundaryPatches = Math.min(S.world.config.boundaryPatches, maxPatches);
    const range = $('boundaryRange');
    range.max = String(Math.max(1, Math.max(dest.dry.patches, dest.wet.patches)));
    range.value = String(S.world.config.boundaryPatches);
    $('boundaryOut').textContent = String(S.world.config.boundaryPatches);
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

  /* expose a compact API for scripted verification */
  window.MigApp = {
    state: S,
    E: E,
    advanceSeason: function () { return advanceSeason(); },
    stepTick: function () { return stepTick(); },
    advanceSeasons: function (n) { for (let i = 0; i < n; i++) advanceSeason(); },
    setBoundary: function (n) { setBoundary(n); },
    runExercise: function (id) { return runExercise(id); },
    storePractice: function () { return storePractice(); },
    recomputePractice: function (id) { return recomputePractice(id); },
    saveProject: function () { return projectPayload(); },
    loadProjectData: function (d) { loadProjectData(d); renderAll(); },
    selectEco: function (kind, id) { selectEco(kind, id); },
    openEco: function () { openEco(); },
    closeEco: function () { closeEco(); },
    totalIndividuals: function () { return totalsNow().all; },
    renderAll: function () { renderAll(); }
  };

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
    runExercise: function (id) { return fns.runExercise(id); },
    storePractice: function () { return fns.storePractice(); },
    recomputePractice: function (id) { return fns.recomputePractice(id); },
    saveProject: function () { return projectPayload(); },
    loadProjectData: function (d) { loadProjectData(d); fns.renderAll(); },
    selectEco: function (kind, id) { fns.selectEco(kind, id); },
    openEco: function () { fns.openEco(); },
    closeEco: function () { fns.closeEco(); },
    setReturnRoute: function (enabled) { E.toggleReturnRoute(S.world, enabled); fns.renderAll(); return S.world.config.returnRoute; },
    setReturnMode: function (mode) { E.setReturnMode(S.world, mode); fns.renderAll(); return S.world.config.returnRoute; },
    setReturnQuota: function (n) { E.setReturnQuota(S.world, n); fns.renderAll(); return S.world.config.returnRoute; },
    toggleGrassReturn: function (id, season, open) { E.toggleGrassReturnOpen(S.world, id, season, open); fns.renderAll(); return S.world; },
    attribution: function (seasonIndex, seed) {
      return E.communityAttribution(E.clone(S.world), { seasonIndex: seasonIndex, seed: seed, groups: S.sim.groups });
    },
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
