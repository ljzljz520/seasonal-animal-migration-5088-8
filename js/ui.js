/* UI layer: renders panels and wires controls. Registers the shared action
 * registry consumed by MigApp and map.js.
 */
(function () {
  'use strict';
  const A = window.MigApp._, S = A.S, E = A.E, $ = A.$, fmt = A.fmt;
  const fns = A.fns;
  const TICKS = A.TICKS;

  /* ---------- simulation actions ---------- */
  fns.applyBoundary = function (n) {
    const dest = E.byRole(S.world, 'destination');
    const hi = Math.max(dest.dry.patches, dest.wet.patches);
    const val = Math.max(0, Math.min(hi, Math.round(Number(n) || 0)));
    if (val === S.world.config.boundaryPatches) return;
    S.world.config.boundaryPatches = val;
    $('boundaryRange').value = String(val);
    $('boundaryOut').textContent = String(val);
    renderAll();
    A.persistLocal();
  };

  function recordTick(label) {
    const lt = S.sim.lastTick;
    const cond = E.seasonConditions(S.world, lt.seasonIndex);
    const rec = E.makeRecord(S.sim, { seasonIndex: lt.seasonIndex, seasonKey: lt.seasonKey, tick: lt.tick }, cond, label);
    S.records.push(rec);
    return rec;
  }

  fns.stepTick = function () {
    E.applyTick(S.world, S.sim);
    recordTick(null);
    if (S.sim.tick >= TICKS) E.advanceSeason(S.world, S.sim);
    fns.afterChange();
  };

  fns.advanceSeason = function () {
    let guard = 0;
    const target = S.sim.seasonIndex;
    let crossedSeason = false;
    do {
      E.applyTick(S.world, S.sim);
      recordTick(null);
      if (S.sim.tick >= TICKS) {
        const ended = S.sim.seasonIndex;
        E.advanceSeason(S.world, S.sim);
        if (ended !== target) crossedSeason = true;
      }
      guard++;
    } while (S.sim.seasonIndex === target && guard < 40);
    fns.afterChange();
    const t = A.totalsNow();
    A.status('推进到第 ' + (S.sim.seasonIndex + 1) + ' 季（' + E.seasonAt(S.sim.seasonIndex).name + '）· 迁徙群落 ' + t.all);
    return t;
  };

  function afterChange() {
    updateSnapshots();
    renderAll();
    A.persistLocal();
  }
  fns.afterChange = afterChange;
  fns.resetSim = function () { A.resetSim(); };

  function updateSnapshots() {
    S.snapshots = [];
    const seen = {};
    S.records.forEach(function (r) { seen[r.seasonIndex] = true; });
    Object.keys(seen).sort(function (a, b) { return a - b; }).forEach(function (k) {
      const snap = E.seasonSnapshot(S.records, Number(k));
      if (snap) S.snapshots.push(snap);
    });
  }

  /* ---------- rendering ---------- */
  function renderAll() {
    renderHeader();
    renderMap();
    renderLedger();
    renderConditions();
    renderReturn();
    renderGroups();
    renderExercises();
    renderPractice();
    renderStatusRight();
  }
  fns.renderAll = renderAll;

  function renderHeader() {
    const sd = E.seasonAt(S.sim.seasonIndex);
    const chip = $('seasonChip');
    chip.textContent = sd.name;
    chip.className = 'season-chip' + (sd.key === 'wet' ? ' wet' : '');
    $('seasonSub').textContent = '第 ' + (S.sim.seasonIndex + 1) + ' 季 · 第 ' + (S.sim.tick || 0) + ' 拍';
  }

  function renderMap() {
    const t = A.totalsNow();
    $('communityTotal').innerHTML = '迁徙群落 <strong>' + fmt(t.all) + '</strong> 只' +
      ' <span style="color:var(--muted);font-size:11px">（起点 ' + fmt(t.startSide) +
      ' · 途中 ' + fmt(t.corridorSide + t.stopover) + ' · 抵达 ' + fmt(t.destination) + '）</span>';
    if (window.MigApp._.map) window.MigApp._.map.draw();
    renderLegend();
  }

  function renderLegend() {
    const wet = E.seasonAt(S.sim.seasonIndex).key === 'wet';
    $('mapLegend').innerHTML =
      '<span><i style="background:' + (wet ? '#58b6a5' : '#c8a768') + '"></i>生效地块</span>' +
      '<span><i style="background:#6aa9e0"></i>通廊容量</span>' +
      '<span><i style="background:#e0b45c"></i>候迁/绕行</span>' +
      '<span><i style="background:#d9695f"></i>关闭</span>';
  }

  function renderLedger() {
    const body = $('ledgerBody');
    const filt = $('ledgerFilters');
    const seasonsPresent = Array.from(new Set(S.records.map(function (r) { return r.seasonIndex; })));
    let chips = '<button data-s="all" class="' + (S.ledgerSeason === 'all' ? 'active' : '') + '">全部</button>';
    seasonsPresent.forEach(function (s) {
      chips += '<button data-s="' + s + '" class="' + (S.ledgerSeason === s ? 'active' : '') + '">第' + (s + 1) + '季</button>';
    });
    filt.innerHTML = chips;
    filt.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        const v = b.getAttribute('data-s');
        S.ledgerSeason = v === 'all' ? 'all' : Number(v);
        renderLedger();
      });
    });

    const rows = S.records.filter(function (r) {
      return S.ledgerSeason === 'all' || r.seasonIndex === S.ledgerSeason;
    });
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="11" style="text-align:center;color:#8b98a3;padding:18px">尚无记录——点击「推进季节」或「单拍」开始。</td></tr>';
      return;
    }
    let html = '';
    let prevSeason = null;
    rows.forEach(function (r) {
      const t = r.totals;
      const brk = prevSeason !== null && prevSeason !== r.seasonIndex ? ' class="season-break"' : '';
      prevSeason = r.seasonIndex;
      const mid = t.corridorSide + t.stopover;
      html += '<tr' + brk + '>' +
        '<td>第' + (r.seasonIndex + 1) + '季·' + (r.seasonKey === 'wet' ? '湿' : '旱') + '·' + r.tick + '拍</td>' +
        '<td>' + fmt(t.startSide) + '</td>' +
        '<td' + (t.queue ? '' : ' class="zero"') + '>' + fmt(t.queue) + '</td>' +
        '<td' + (t.corridor ? '' : ' class="zero"') + '>' + fmt(t.corridor) + '</td>' +
        '<td' + (t.detour ? '' : ' class="zero"') + '>' + fmt(t.detour) + '</td>' +
        '<td>' + fmt(t.stopover) + '</td>' +
        '<td>' + fmt(t.destination) + '</td>' +
        '<td' + ((t.returning || 0) ? '' : ' class="zero"') + '>' + fmt(t.returning || 0) + '</td>' +
        '<td' + ((t.home || 0) ? '' : ' class="zero"') + '>' + fmt(t.home || 0) + '</td>' +
        '<td><b>' + fmt(mid) + '</b></td>' +
        '<td class="' + (r.reconcile.ok ? 'ok' : 'bad') + '">' + (r.reconcile.ok ? '✓ ' : '✗ ') + fmt(r.reconcile.check) + '</td>' +
        '</tr>';
    });
    body.innerHTML = html;
  }

  function renderConditions() {
    const c = A.condNow();
    $('condSeason').textContent = c.seasonName + ' · 第 ' + (c.index + 1) + ' 季';
    const dest = c.grasslands.filter(function (g) { return g.role === 'destination'; })[0];
    const stop = c.grasslands.filter(function (g) { return g.role === 'stopover'; })[0];
    const corr = c.corridors.filter(function (x) { return x.role === 'migration'; })[0] || c.corridors[0];
    const exit = c.corridors.filter(function (x) { return x.role === 'exit'; })[0];
    const peak = c.peakSeason <= c.index ? '已过峰' : '峰前';
    const openLate = c.openFromSeason > c.peakSeason;

    const rows = [
      ['季节', c.seasonName + (c.index >= c.peakSeason ? '（迁徙峰后）' : '（迁徙峰前）')],
      ['迁徙峰', '第 ' + (c.peakSeason + 1) + ' 季 · ' + (peak)],
      ['栖地开放', '第 ' + (c.openFromSeason + 1) + ' 季起' + (openLate ? ' · 晚于迁徙峰' : '')],
      ['终点边界', c.boundaryPatches + ' 地块（可拖动）'],
      ['拥堵策略', c.policy === 'detour' ? '绕行（上限 ' + c.detourCapacity + '）' : '滞留'],
      ['抵达顺序', c.arrivalOrder.join(' → ')]
    ];
    const rr = c.returnRoute;
    rows.push(['返迁路线', rr.enabled
      ? (rr.mode === 'inventory' ? '按停歇地库存' : '预留配额 ' + rr.quota)
      : '关闭']);
    rows.push(['繁殖截止', '第 ' + (rr.breedingDeadlineSeason + 1) + ' 季' + (rr.pastDeadline ? ' · 已截止' : '')]);
    let html = rows.map(function (r, i) {
      const warn = (i === 2 && openLate) ? ' warn' : '';
      return '<div class="cond-row"><span class="label">' + r[0] + '</span><span class="value' + warn + '">' + r[1] + '</span></div>';
    }).join('');

    html += '<div class="cond-grid">' +
      cell('起点食源', c.grasslands[0].foodSeason, '当季') +
      cell('停歇地食源', stop ? stop.foodSeason : 0, '当季') +
      cell('终点食源', dest ? dest.foodSeason : 0, '当季') +
      '</div>';
    html += '<div class="cond-grid">' +
      cell('通廊容量', corr ? corr.activeCapacity : 0, corr && !corr.open ? '关闭' : '当季') +
      cell('出口容量', exit ? (exit.activeCapacity) : 0, exit && !exit.open ? '关闭' : '当季') +
      cell('终点承载', dest ? dest.capacitySeason : 0, dest && !dest.seasonOpen ? '未开放' : '座位') +
      '</div>';

    $('conditionsBody').innerHTML = html;
  }
  function cell(label, val, unit) {
    const warn = unit === '关闭' || unit === '未开放';
    return '<div class="cond-cell"><h3>' + label + '</h3><span class="num' + (warn ? ' warn' : '') + '">' + fmt(val) +
      '</span> <span class="unit">' + unit + '</span></div>';
  }

  /* Return-route controls: total switch, mode, quota, deadline, seed, plus
   * per-grassland dry/wet toggles that let the three grasslands open or close
   * the return leg season by season. */
  function renderReturn() {
    const rr = S.world.config.returnRoute;
    $('returnPill').textContent = rr.enabled
      ? (rr.mode === 'inventory' ? '库存接纳' : '配额 ' + rr.quota)
      : '关闭';
    $('returnEnabled').checked = rr.enabled;
    Array.prototype.forEach.call(document.querySelectorAll('input[name="returnMode"]'), function (el) {
      el.checked = el.value === rr.mode;
    });
    $('returnQuota').value = String(rr.quota);
    $('returnDeadline').value = String(rr.breedingDeadlineSeason);
    $('returnSeed').value = String(rr.seed);

    const names = { origin: '西原', stopover: '走廊', destination: '东岸' };
    let html = '';
    S.world.grasslands.forEach(function (g) {
      html += '<div class="toggle-grass"><h3>' + names[g.role] + ' · ' + g.name + '</h3><div class="toggle-seasons">';
      E.SEASONS.forEach(function (s) {
        const open = g[s.key].returnOpen;
        html += '<button class="tiny' + (open ? ' on' : '') + '" data-grass="' + g.id + '" data-season="' + s.key + '">' +
          s.name + ' ' + (open ? '开' : '关') + '</button>';
      });
      html += '</div></div>';
    });
    $('returnToggles').innerHTML = html;
    $('returnToggles').querySelectorAll('[data-grass]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = S.world.grasslands.filter(function (x) { return x.id === b.getAttribute('data-grass'); })[0];
        const k = b.getAttribute('data-season');
        E.toggleGrassReturnOpen(S.world, g.id, k, !g[k].returnOpen);
        afterSomething();
      });
    });
  }

  function afterSomething() {
    fns.afterChange();
    renderReturn();
  }

  function bindReturnControls() {
    $('returnEnabled').addEventListener('change', function (ev) {
      E.toggleReturnRoute(S.world, ev.target.checked);
      afterSomething();
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="returnMode"]'), function (el) {
      el.addEventListener('change', function () {
        if (!el.checked) return;
        E.setReturnMode(S.world, el.value);
        afterSomething();
      });
    });
    $('returnQuota').addEventListener('change', function (ev) {
      E.setReturnQuota(S.world, Number(ev.target.value));
      afterSomething();
    });
    $('returnDeadline').addEventListener('change', function (ev) {
      S.world.config.returnRoute.breedingDeadlineSeason =
        Math.max(0, Math.min(99, Math.round(Number(ev.target.value) || 0)));
      afterSomething();
    });
    $('returnSeed').addEventListener('change', function (ev) {
      S.world.config.returnRoute.seed = Math.round(Number(ev.target.value) || 0);
      afterSomething();
    });
  }
  fns.bindReturnControls = bindReturnControls;

  function renderGroups() {
    const cond = A.condNow();
    const t = A.totalsNow();
    const order = cond.arrivalOrder;
    $('groupOrderPill').textContent = '抵达顺序 ' + order.join(' → ');
    const total = Math.max(1, t.all);
    let html = '';
    order.forEach(function (id, i) {
      const g = S.world.groups.filter(function (x) { return x.id === id; })[0];
      if (!g) return;
      const gs = S.sim.groups[id];
      const mine = gs.origin + gs.queue + gs.stopover + gs.corridor + gs.detour +
        gs.destination + (gs.returning || 0) + (gs.home || 0);
      html += '<div class="group-card' + (i === 0 ? ' lead' : '') + '">' +
        '<div class="group-top"><span class="swatch" style="background:' + g.color + '"></span>' +
        '<span class="gname">' + g.name + '</span>' +
        '<span class="order-tag">' + (i === 0 ? '先抵达' : '第 ' + (i + 1) + ' 抵达') + '</span></div>' +
        '<div class="group-flow">' +
        '<span>起点 <b>' + fmt(gs.origin) + '</b></span>' +
        '<span>候迁 <b>' + fmt(gs.queue) + '</b></span>' +
        '<span>通廊 <b>' + fmt(gs.corridor) + '</b></span>' +
        '<span>绕行 <b>' + fmt(gs.detour) + '</b></span>' +
        '<span>停歇地 <b>' + fmt(gs.stopover) + '</b></span>' +
        '<span>抵达 <b>' + fmt(gs.destination) + '</b></span>' +
        '<span>返迁 <b>' + fmt(gs.returning || 0) + '</b></span>' +
        '<span>归家 <b>' + fmt(gs.home || 0) + '</b></span>' +
        '</div>' +
        '<div class="group-bar">' +
        bar(gs.origin, total, '#7fbf72') + bar(gs.queue, total, '#e0b45c') +
        bar(gs.corridor, total, '#6aa9e0') + bar(gs.detour, total, '#b58ad0') +
        bar(gs.stopover, total, '#58b6a5') + bar(gs.destination, total, '#e07a45') +
        bar(gs.returning || 0, total, '#d9a05f') + bar(gs.home || 0, total, '#9ad0a0') +
        '</div></div>';
    });
    html += '<div class="cond-row" style="border-top:1px solid var(--line);padding-top:8px;margin-top:2px">' +
      '<span class="label">迁徙群落合计</span><span class="value"><b>' + fmt(t.all) + '</b> 只（恒定）</span></div>';
    $('groupsBody').innerHTML = html;
  }
  function bar(v, total, color) {
    if (!v) return '';
    return '<span style="width:' + (100 * v / total) + '%;background:' + color + '"></span>';
  }

  function renderStatusRight() {
    const t = A.totalsNow();
    const rec = S.records[S.records.length - 1];
    $('statusRight').textContent = '记录 ' + S.records.length + ' 拍 · ' +
      '最后对账 ' + (rec ? (rec.reconcile.ok ? '✓' : '✗') + ' ' + rec.reconcile.check : '—') +
      ' · 群落 ' + t.all;
  }

  /* ---------- exercises ---------- */
  const EXERCISES = [
    {
      id: 'compare', title: '① 容量+食源同时耗尽：滞留 vs 绕行',
      desc: '把通廊容量压到 8、停歇地食源压低，比较滞留与绕行的候迁队列。',
      run: function () {
        syncCurrentPracticeInput();
        fns.resetSim();
        const w = S.world;
        w.corridors[0].dry.capacity = 8; w.corridors[0].wet.capacity = 8;
        w.grasslands[1].dry.patches = 1; w.grasslands[1].dry.foodPerPatch = 4;
        w.grasslands[1].wet.patches = 1; w.grasslands[1].wet.foodPerPatch = 5;
        w.grasslands[2].dry.patches = 1; w.grasslands[2].dry.foodPerPatch = 6;
        w.grasslands[2].wet.patches = 1; w.grasslands[2].wet.foodPerPatch = 6;
        w.config.policy = 'hold';
        const hold = E.runScenario(E.clone(w), { seasons: 4 });
        const holdQ = hold.records[hold.records.length - 1].totals.queue;
        w.config.policy = 'detour';
        const det = E.runScenario(E.clone(w), { seasons: 4 });
        const detQ = det.records[det.records.length - 1].totals.queue;
        const detD = det.records[det.records.length - 1].totals.detour;
        S.world = w; fns.resetSim(); fns.afterChange();
        return { holdQueue: holdQ, detourQueue: detQ, detourCount: detD,
          summary: '滞留守候迁 ' + holdQ + '；绕行后候迁 ' + detQ + '（绕行 ' + detD + '），减少 ' + (holdQ - detQ) + '。' };
      }
    },
    {
      id: 'order', title: '② 终点食源减半后交换抵达顺序',
      desc: '将迁入地食源减半，交换两群抵达顺序，回看起点/廊道/终点同季个体数。',
      run: function () {
        fns.resetSim();
        E.halveDestinationFood(S.world);
        E.swapArrivalOrder(S.world);
        const r = E.runScenario(E.clone(S.world), { seasons: 3 });
        const snap0 = r.snapshots[0];
        S.world = r.world; fns.resetSim();
        // replay into live sim so the app shows the scenario
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        return { order: E.groupOrder(S.world), snap: snap0,
          summary: '顺序 ' + E.groupOrder(S.world).join('→') + '；第1季 起点 ' + snap0.origin +
            ' / 廊道 ' + snap0.corridor + ' / 终点 ' + snap0.destination +
            '（合计 ' + (snap0.origin + snap0.corridor + snap0.stopover + snap0.destination) + '）。' };
      }
    },
    {
      id: 'late', title: '③ 栖地开放晚于迁徙峰 · 对账',
      desc: '设定终点第 4 季才开放（晚于第 1 季迁徙峰），核实「到达量+候迁量」恒等。',
      run: function () {
        fns.resetSim();
        S.world.config.peakSeason = 0;
        S.world.config.openFromSeason = 3;
        const r = E.runScenario(E.clone(S.world), { seasons: 5 });
        const last = r.records[r.records.length - 1];
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        return { last: last.totals, ok: last.reconcile.ok,
          summary: '第1季终点开放前抵达=' + r.records.filter(function (p) { return p.seasonIndex === 0; }).slice(-1)[0].totals.destination +
            '；最终对账 ' + (last.reconcile.ok ? '通过' : '失败') + '（' + last.reconcile.note + '）。' };
      }
    },
    {
      id: 'exits', title: '④ 先关全部出口，再开最窄廊道',
      desc: '关闭所有终点出口推进，逐期记录滞留；只开最窄出口后记录抵达与途中群体。',
      run: function () {
        fns.resetSim();
        if (!S.world.corridors.some(function (c) { return c.role === 'exit'; })) return null;
        E.closeAllExits(S.world);
        const closed = E.runScenario(E.clone(S.world), { seasons: 3 });
        const narrow = E.narrowestExit(S.world);
        E.openNarrowestExit(S.world);
        const opened = E.runScenario(E.clone(S.world), { seasons: 3 });
        S.world = E.clone(opened.world); S.sim = E.clone(opened.state);
        S.records = closed.records.concat(opened.records);
        updateSnapshots(); fns.afterChange();
        return { closedStop: closed.records[closed.records.length - 1].totals.stopover,
          openedArr: opened.records[opened.records.length - 1].totals.destination,
          narrowCap: narrow ? narrow.capacity : 0,
          summary: '全关时停歇地积压 ' + closed.records[closed.records.length - 1].totals.stopover +
            '；只开最窄出口（容量 ' + (narrow ? narrow.capacity : 0) + '）后抵达 ' +
            opened.records[opened.records.length - 1].totals.destination + '。' };
      }
    },
    {
      id: 'shrink', title: '⑤ 缩小地块 · 逐季读数',
      desc: '把三片草原缩到少量地块，逐季读出迁徙群落数量并回看当季栖地条件。',
      run: function () {
        fns.resetSim();
        const small = [3, 2, 3];
        ['origin', 'stopover', 'destination'].forEach(function (role, i) {
          const g = E.byRole(S.world, role);
          ['dry', 'wet'].forEach(function (k) { g[k].patches = Math.min(g[k].patches, small[i]); });
        });
        S.world.config.boundaryPatches = Math.min(S.world.config.boundaryPatches, 3);
        const r = E.runScenario(E.clone(S.world), { seasons: 4 });
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        const counts = r.snapshots.map(function (s) {
          return '第' + (s.seasonIndex + 1) + '季 ' + (s.origin + s.corridor + s.stopover + s.destination);
        });
        return { counts: r.snapshots, summary: '逐季群落：' + counts.join('；') + '（每季均为 ' +
          E.totalIndividuals(S.world) + '）。' };
      }
    },
    {
      id: 'return', title: '⑦ 分段停歇与返迁：两季梯次回迁',
      desc: '开启返迁并预留配额，两季内核对留守群体重新启程，统计累积抵达与错过繁殖期数量。',
      run: function () {
        fns.resetSim();
        const w = S.world;
        E.toggleReturnRoute(w, true);
        E.setReturnMode(w, 'quota');
        E.setReturnQuota(w, 12);
        const r = E.runScenario(E.clone(w), { seasons: 4 });
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        const cum = E.twoSeasonCumulative(r.records, 1);
        const ret = r.records[r.records.length - 1].journey;
        return { cum: cum, ret: ret,
          summary: '返迁启程 ' + ret.ret + '；第2-3季累积抵达 ' + cum.cumulativeArrived +
            '，窗口内启程返迁 ' + cum.windowReturned + '，错过繁殖期 ' + cum.missed + '。' };
      }
    },
    {
      id: 'inventory', title: '⑧ 按停歇地库存分季接纳返迁',
      desc: '改用停歇地实际库存接纳，分季观察返迁启程如何随当季库存变化。',
      run: function () {
        fns.resetSim();
        const w = S.world;
        E.toggleReturnRoute(w, true);
        E.setReturnMode(w, 'inventory');
        E.setReturnQuota(w, 30);   // quota above stock so inventory is binding
        const r = E.runScenario(E.clone(w), { seasons: 4 });
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        const caps = [0, 1, 2, 3].map(function (i) {
          const rc = E.returnCapacity(S.world, i);
          return '第' + (i + 1) + '季 ' + rc.allowed + '（库存 ' + rc.inventory + '）';
        });
        const home = r.records[r.records.length - 1].totals.home;
        return { caps: caps, summary: '分季接纳：' + caps.join('；') + '；归家 ' + home + '。' };
      }
    },
    {
      id: 'corridorSwap', title: '⑨ 封旧廊道 · 开替代出口',
      desc: '封住旧出口、打开替代出口，核算迁出、抵达与滞留，并对账会话总数。',
      run: function () {
        fns.resetSim();
        const w = S.world;
        if (!w.corridors.some(function (c) { return c.role === 'exit'; })) return null;
        // ensure an alternate exit exists
        if (!w.corridors.some(function (c) { return c.id === 'c3'; })) {
          w.corridors.push({ id: 'c3', role: 'exit', name: '北出口', from: 'pass', to: 'east',
            dry: { capacity: 20, open: true }, wet: { capacity: 24, open: true } });
        }
        E.setCorridorOpen(w, 'c2', false);
        E.setCorridorOpen(w, 'c3', true);
        const r = E.runScenario(E.clone(w), { seasons: 4 });
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        const d = E.scenarioDigest(S.world, r.state);
        return { digest: d, summary: '迁出 ' + d.emigrated + '，抵达 ' + d.arrived +
          '，滞留 ' + d.stranded + '（候迁 ' + d.strandedDetail.queue + ' / 通廊 ' + d.strandedDetail.corridor +
          ' / 停歇 ' + d.strandedDetail.stopover + '）；群落 ' + d.all + '。' };
      }
    },
    {
      id: 'pinSeed', title: '⑩ 固定季节与种子 · 只动一项条件落位',
      desc: '固定季节与随机种子，仅改变返迁配额这一条件，把迁徙群落落回具体地块并核对总数。',
      run: function () {
        fns.resetSim();
        const w = S.world;
        E.toggleReturnRoute(w, true);
        E.setReturnMode(w, 'quota');
        E.setReturnQuota(w, 12);
        const fixedSeason = 1;
        const seed = w.config.returnRoute.seed;
        const r = E.runScenario(E.clone(w), { seasons: 3 });
        const groups = r.records.filter(function (p) { return p.seasonIndex === fixedSeason; }).slice(-1)[0];
        const base = E.communityAttribution(E.clone(w), { seasonIndex: fixedSeason, groups: groups.groups, seed: seed });
        const alt = E.clone(w);
        E.setReturnQuota(alt, 24);   // change exactly one condition
        const altR = E.runScenario(alt, { seasons: 3 });
        const altGroups = altR.records.filter(function (p) { return p.seasonIndex === fixedSeason; }).slice(-1)[0];
        const altA = E.communityAttribution(E.clone(alt), { seasonIndex: fixedSeason, groups: altGroups.groups, seed: seed });
        S.world = E.clone(r.world); S.sim = E.clone(r.state);
        S.records = r.records; updateSnapshots(); fns.afterChange();
        const cells = base.territories.map(function (t) {
          return t.name + ' ' + t.cells.length + ' 块 × ' + t.count;
        });
        const moved = JSON.stringify(base.territories.map(function (t) { return t.cells; })) !==
          JSON.stringify(altA.territories.map(function (t) { return t.cells; }));
        return { base: base, alt: altA,
          summary: '第' + (fixedSeason + 1) + '季落位：' + cells.join('，') +
            '（合计 ' + base.grassSum + '）；仅改配额→24，总群落仍 ' + altA.grassSum +
            '，地块落位' + (moved ? '已重排' : '未变') + '。' };
      }
    },

    {
      id: 'repro', title: '⑥ 可复现练习场景',
      desc: '存入本次输入，用同一快照重算，核对迁徙群落数量一致。',
      run: function () {
        syncCurrentPracticeInput();
        const fp = E.worldFingerprint(S.world);
        const a = E.runScenario(E.clone(S.world), { seasons: 3 });
        const b = E.runScenario(E.clone(S.world), { seasons: 3 });
        const same = JSON.stringify(a.records.map(function (p) { return p.totals; })) ===
          JSON.stringify(b.records.map(function (p) { return p.totals; }));
        const stored = fns.storePractice({ name: '可复现场景 #' + (S.practices.length + 1), seasons: 3, fingerprint: fp });
        return { reproducible: same, total: E.totalIndividuals(S.world),
          summary: '两次重算记录' + (same ? '完全一致' : '不一致') + '，群落 ' +
            E.totalIndividuals(S.world) + '；已存入练习场景。', practiceId: stored && stored.id };
      }
    }
  ];

  /* keep the practice input aligned with current world when an exercise runs */
  function syncCurrentPracticeInput() { /* world is already the live input */ }

  fns.runExercise = function (id) {
    const ex = EXERCISES.filter(function (e) { return e.id === id; })[0];
    if (!ex) return null;
    const res = ex.run();
    ex.lastResult = res;
    A.persistLocal();
    renderAll();
    A.toast(ex.title.replace(/^\S+\s/, '') + '：' + (res ? res.summary : '无法运行'));
    return res;
  };

  function renderExercises() {
    $('exerciseList').innerHTML = EXERCISES.map(function (ex) {
      const done = ex.lastResult ? ' done' : '';
      return '<div class="exercise"><div class="ex-head"><span class="ex-title">' + ex.title + '</span>' +
        '<span class="ex-state' + done + '">' + (ex.lastResult ? '已运行' : '待运行') + '</span></div>' +
        '<div class="ex-desc">' + ex.desc + '</div>' +
        (ex.lastResult ? '<div class="ex-desc" style="color:var(--accent)">' + ex.lastResult.summary + '</div>' : '') +
        '<div class="ex-actions"><button class="mini" data-ex="' + ex.id + '">运行练习</button></div></div>';
    }).join('');
    $('exerciseList').querySelectorAll('[data-ex]').forEach(function (b) {
      b.addEventListener('click', function () { fns.runExercise(b.getAttribute('data-ex')); });
    });
  }

  /* ---------- practice store ---------- */
  function currentInput(extra) {
    return {
      world: E.clone(S.world), sim: E.clone(S.sim),
      fingerprint: E.worldFingerprint(S.world),
      total: A.totalsNow().all,
      seasonIndex: S.sim.seasonIndex, tick: S.sim.tick || 0,
      createdAt: new Date().toISOString(),
      extra: extra || {}
    };
  }

  fns.storePractice = function (extra) {
    const item = {
      id: 'p-' + (Date.now()) + '-' + Math.floor(Math.random() * 999),
      name: (extra && extra.name) || ('练习场景 ' + (S.practices.length + 1)),
      fingerprint: (extra && extra.fingerprint) || E.worldFingerprint(S.world),
      seasons: (extra && extra.seasons) || 3,
      expectedTotal: A.totalsNow().all,
      input: currentInput(extra)
    };
    S.practices.push(item);
    A.persistLocal();
    renderPractice();
    A.toast('已存入练习场景：' + item.name + '（群落 ' + item.expectedTotal + '）');
    return item;
  };

  fns.recomputePractice = function (id) {
    const p = S.practices.filter(function (x) { return x.id === id; })[0];
    if (!p) return null;
    const r = E.runScenario(E.clone(p.input.world), { seasons: p.seasons || 3 });
    const total = E.totalIndividuals(p.input.world);
    const ok = total === p.expectedTotal;
    p.lastRecompute = { total: total, ok: ok, at: new Date().toISOString(), records: r.records.length };
    A.persistLocal();
    renderPractice();
    A.toast('重算「' + p.name + '」：群落 ' + total + (ok ? '，与存单一致' : '，与存单不一致（' + p.expectedTotal + '）'), !ok);
    return p.lastRecompute;
  };

  function renderPractice() {
    const body = $('practiceBody');
    if (!S.practices.length) {
      body.innerHTML = '<div class="practice-empty">尚未存入练习场景。<br>点右上「存入本次输入」把当前世界、位置和群落数存为可复现输入。</div>';
      return;
    }
    body.innerHTML = S.practices.map(function (p) {
      const last = p.lastRecompute;
      return '<div class="practice-item"><div class="pi-head"><span class="pi-name">' + p.name + '</span></div>' +
        '<div class="pi-meta">指纹 ' + (p.fingerprint || '').slice(0, 46) + '…<br>存入群落 ' + p.expectedTotal +
        ' · 第 ' + (p.input.seasonIndex + 1) + ' 季 · ' + p.seasons + ' 季重算</div>' +
        (last ? '<div class="expected">重算 ' + last.total + (last.ok ? ' ✓ 一致' : ' ✗ 不一致') + '</div>' : '') +
        '<div class="pi-actions"><button class="mini" data-pc="' + p.id + '">重算核对</button>' +
        '<button class="mini" data-pe="' + p.id + '">生态关卡读数</button></div></div>';
    }).join('');
    body.querySelectorAll('[data-pc]').forEach(function (b) {
      b.addEventListener('click', function () { fns.recomputePractice(b.getAttribute('data-pc')); });
    });
    body.querySelectorAll('[data-pe]').forEach(function (b) {
      b.addEventListener('click', function () {
        fns.selectEco('practice', b.getAttribute('data-pe'));
        fns.openEco();
      });
    });
  }

  /* ---------- buttons ---------- */
  function bindButtons() {
    $('btnAdvanceSeason').addEventListener('click', function () { fns.advanceSeason(); });
    $('btnStepTick').addEventListener('click', function () { fns.stepTick(); });
    $('btnNew').addEventListener('click', function () {
      S.world = E.defaultWorld(); A.fns.resetSim(); A.normalizeWorld(); fns.afterChange();
      A.toast('已新建默认世界');
    });
    $('btnSaveProject').addEventListener('click', function () {
      const data = A.projectPayload();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'season-migration-project.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      A.toast('项目已保存为 season-migration-project.json');
    });
    $('btnLoadProject').addEventListener('click', function () { $('fileLoad').click(); });
    $('fileLoad').addEventListener('change', function (ev) {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = function () {
        try {
          A.loadProjectData(JSON.parse(rd.result));
          updateSnapshots(); fns.afterChange();
          A.toast('已打开项目文件');
        } catch (err) { A.toast('打开失败：' + err.message, true); }
      };
      rd.readAsText(f);
      ev.target.value = '';
    });
    $('boundaryRange').addEventListener('input', function (ev) {
      fns.applyBoundary(Number(ev.target.value));
    });
    $('btnStorePractice').addEventListener('click', function () { fns.storePractice(); });
    $('btnEcoLevel').addEventListener('click', function () { fns.openEco(); });
    $('btnCloseEco').addEventListener('click', function () { fns.closeEco(); });
    $('ecoModal').addEventListener('click', function (ev) {
      if (ev.target === $('ecoModal')) fns.closeEco();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !$('ecoModal').hidden) fns.closeEco();
    });
  }

  /* ---------- boot ---------- */
  function start() {
    A.bootstrap();
    bindButtons();
    bindReturnControls();
    if (window.MigApp._.map) window.MigApp._.map.bindDrag();
    renderAll();

  }
  A.start = start;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
