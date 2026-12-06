/* 生态关卡视图 (Eco Level View): lists current + stored practice records,
 * shows checkpoint counts read "from the original position", and can restore
 * a selection then re-read the migration community count.
 */
(function () {
  'use strict';
  const A = window.MigApp._, S = A.S, E = A.E, $ = A.$, fmt = A.fmt;
  const fns = A.fns;

  function recordsFor(kind, id) {
    if (kind === 'current') {
      return {
        name: '当前运行 · 第 ' + (S.sim.seasonIndex + 1) + ' 季',
        meta: '输入指纹 ' + E.worldFingerprint(S.world).slice(0, 40) + '…',
        world: S.world,
        sim: S.sim,
        records: S.records,
        snapshots: S.snapshots,
        total: A.totalsNow().all
      };
    }
    const p = S.practices.filter(function (x) { return x.id === id; })[0];
    if (!p) return null;
    let recs = [];
    try { recs = E.runScenario(E.clone(p.input.world), { seasons: p.seasons || 3 }).records; } catch (e) { recs = []; }
    const snaps = [];
    const seen = {};
    recs.forEach(function (r) { seen[r.seasonIndex] = true; });
    Object.keys(seen).forEach(function (k) { const s = E.seasonSnapshot(recs, Number(k)); if (s) snaps.push(s); });
    return {
      name: p.name,
      meta: '存入群落 ' + p.expectedTotal + ' · 指纹 ' + (p.fingerprint || '').slice(0, 40) + '…',
      world: p.input.world,
      sim: p.input.sim,
      records: recs,
      snapshots: snaps,
      total: p.expectedTotal,
      practice: p
    };
  }

  function checkpointSheet(view, seasonIndex) {
    const snap = seasonIndex == null ? (view.snapshots[view.snapshots.length - 1] || null)
      : E.seasonSnapshot(view.records, seasonIndex);
    if (!snap) return '<div class="eco-empty">此记录尚无赛季读数——请先推进季节或选择已含记录的练习。</div>';
    const all = view.records.filter(function (r) { return r.seasonIndex === snap.seasonIndex; }).slice(-1)[0].totals.all;
    const rows = [
      ['起点（原地）', snap.origin],
      ['候迁队列', snap.queue],
      ['廊道（通廊+绕行）', snap.corridor],
      ['停歇地', snap.stopover],
      ['终点', snap.destination]
    ];
    if ((snap.returning || 0) > 0) rows.push(['返迁途中', snap.returning]);
    if ((snap.home || 0) > 0) rows.push(['已归家', snap.home]);
    const checked = rows.reduce(function (acc, r) { return acc + r[1]; }, 0);
    return '<table class="eco-sheet"><thead><tr><th>同一季 · 第 ' + (snap.seasonIndex + 1) + ' 季（' + (snap.seasonKey === 'wet' ? '湿' : '旱') + '）</th><th>个体数</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + fmt(r[1]) + '</td></tr>'; }).join('') +
      '<tr><td><b>合计（对账）</b></td><td><b>' + fmt(checked) + (checked === all ? ' ✓' : ' ✗') + '</b></td></tr>' +
      '</tbody></table>';
  }

  /* New-state reconciliation: cumulative arrivals, missed breeding, and the
   * independent journeys, laid out so the eco view can re-check them. */
  function newStateSheet(view, seasonIndex) {
    const idx = seasonIndex == null
      ? (view.snapshots.length ? view.snapshots[view.snapshots.length - 1].seasonIndex : null)
      : seasonIndex;
    if (idx == null) return '';
    const recs = view.records;
    const cum = E.twoSeasonCumulative(recs, Math.max(0, idx - 1));
    const last = recs.filter(function (r) { return r.seasonIndex === idx; }).slice(-1)[0];
    if (!last) return '';
    const js = last.journey || { journeys: [], outbound: 0, ret: 0, arrived: 0, stranded: 0, missed: 0 };
    const journeyRows = (js.journeys || []).map(function (j) {
      return '<tr><td>' + (j.direction === 'return' ? '返迁' : '迁出') + ' ' + j.groupId +
        '（第' + (j.departSeason + 1) + '季）</td><td>' + fmt(j.size) + '</td><td>' + fmt(j.arrived) +
        '</td><td>' + fmt(j.stranded) + '</td><td>' + fmt(j.encounteredQueue) + '</td></tr>';
    }).join('');
    return '<div class="eco-subhead">新状态 · 行程与两季累积（第 ' + (cum.firstSeason + 1) + '–' +
      (cum.secondSeason + 1) + ' 季窗口）</div>' +
      '<table class="eco-sheet"><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>' +
      '<tr><td>窗口内启程抵达</td><td>' + fmt(cum.windowArrived) + '</td></tr>' +
      '<tr><td>窗口内启程返迁</td><td>' + fmt(cum.windowReturned) + '</td></tr>' +
      '<tr><td>累积抵达（终点+归家）</td><td>' + fmt(cum.cumulativeArrived) + '</td></tr>' +
      '<tr><td>错过繁殖期</td><td>' + fmt(cum.missed) + '</td></tr>' +
      '</tbody></table>' +
      (journeyRows ? '<table class="eco-sheet" style="margin-top:6px"><thead><tr><th>独立行程</th><th>规模</th><th>抵达</th><th>滞留</th><th>遇队</th></tr></thead><tbody>' +
        journeyRows + '</tbody></table>' : '');
  }

  /* Season-by-season toggle of the return route on the three grasslands,
   * re-reading the community count from the selected record. */
  function ecoReturnToggles(view) {
    const w = view.world;
    if (!w) return '';
    E.ensureWorld(w);
    if (!w.config || !w.config.returnRoute) return '';
    const rr = w.config.returnRoute;
    const names = { origin: '西原', stopover: '走廊', destination: '东岸' };
    let grid = '';
    w.grasslands.forEach(function (g) {
      grid += '<div class="toggle-grass"><h3>' + names[g.role] + '</h3><div class="toggle-seasons">';
      E.SEASONS.forEach(function (s) {
        const open = g[s.key].returnOpen;
        grid += '<button class="tiny' + (open ? ' on' : '') + '" data-eco-grass="' + g.id +
          '" data-eco-season="' + s.key + '">' + s.name + ' ' + (open ? '开' : '关') + '</button>';
      });
      grid += '</div></div>';
    });
    return '<div class="eco-subhead">返迁开关（' + (rr.enabled ? '已启用' : '关闭') + ' · ' +
      (rr.mode === 'inventory' ? '按库存' : '配额 ' + rr.quota) + '）</div>' +
      '<div class="toggle-grid eco">' + grid + '</div>' +
      '<div class="ex-actions" style="margin-top:8px">' +
      '<button class="mini" id="ecoReturnToggle">' + (rr.enabled ? '关闭返迁' : '启用返迁') + '</button></div>';
  }

  function renderEco() {
    const body = $('ecoBody');
    const sel = S.ecoSelection || { kind: 'current', id: null };

    // collect records
    const list = [];
    list.push(recordsFor('current'));
    S.practices.forEach(function (p) { const v = recordsFor('practice', p.id); if (v) list.push(v); });

    let html = '<div class="eco-tabs">' +
      '<button data-tab="current" class="' + (S.ecoTab === 'current' ? 'active' : '') + '">当前运行</button>' +
      '<button data-tab="practice" class="' + (S.ecoTab === 'practice' ? 'active' : '') + '">练习记录（' + S.practices.length + '）</button>' +
      '</div>';

    // active list
    html += '<div class="eco-record-list">';
    if (S.ecoTab === 'current') {
      const v = recordsFor('current');
      html += recordRow(v, 'current', null, sel);
    } else {
      if (!S.practices.length) html += '<div class="eco-empty">还没有练习记录——先在侧栏「存入本次输入」。</div>';
      S.practices.forEach(function (p) {
        const v = recordsFor('practice', p.id);
        html += recordRow(v, 'practice', p.id, sel);
      });
    }
    html += '</div>';

    // detail of selected
    const selectedView = sel.kind === 'current' ? recordsFor('current') : recordsFor('practice', sel.id);
    if (selectedView) {
      html += '<div class="eco-detail"><h3 style="font-size:13px;margin:0 0 8px">读数：' + selectedView.name +
        ' <span style="color:var(--muted);font-weight:400;font-size:11px">（从原位置复查）</span></h3>';
      html += checkpointSheet(selectedView, sel.seasonIndex);
      html += newStateSheet(selectedView, sel.seasonIndex);
      html += '<div class="cond-row" style="margin-top:10px"><span class="label">迁徙群落数量（原位置读数）</span>' +
        '<span class="value"><b style="font-size:20px;color:var(--accent)">' + fmt(selectedView.total) + '</b> 只</span></div>';
      html += ecoReturnToggles(selectedView);
      html += '<div class="ex-actions" style="margin-top:10px">' +
        '<button class="mini" id="ecoRestore">恢复该记录并重取群落数量</button>' +
        '<button class="mini" id="ecoReread">重新取一次读数</button></div></div>';
    }
    body.innerHTML = html;

    body.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { S.ecoTab = b.getAttribute('data-tab'); renderEco(); });
    });
    body.querySelectorAll('[data-select]').forEach(function (b) {
      b.addEventListener('click', function () {
        fns.selectEco(b.getAttribute('data-kind'), b.getAttribute('data-id'));
      });
    });
    const restore = body.querySelector('#ecoRestore');
    if (restore) restore.addEventListener('click', function () { restoreSelection(sel); });
    const reread = body.querySelector('#ecoReread');
    if (reread) reread.addEventListener('click', function () {
      let v = sel.kind === 'current' ? recordsFor('current') : recordsFor('practice', sel.id);
      A.toast('复查读数：' + (v ? v.total : '无记录') + ' 只');
    });
    const retToggle = body.querySelector('#ecoReturnToggle');
    if (retToggle && selectedView && selectedView.world) {
      retToggle.addEventListener('click', function () {
        const rr = selectedView.world.config.returnRoute;
        E.toggleReturnRoute(selectedView.world, !rr.enabled);
        const v = sel.kind === 'current' ? recordsFor('current') : recordsFor('practice', sel.id);
        A.toast('返迁已' + (rr.enabled ? '启用' : '关闭') + '；当前记录群落 ' + (v ? v.total : '—') + ' 只');
        renderEco();
      });
    }
    body.querySelectorAll('[data-eco-grass]').forEach(function (b) {
      b.addEventListener('click', function () {
        const w = selectedView.world;
        const g = w.grasslands.filter(function (x) { return x.id === b.getAttribute('data-eco-grass'); })[0];
        const k = b.getAttribute('data-eco-season');
        E.toggleGrassReturnOpen(w, g.id, k, !g[k].returnOpen);
        A.toast('返迁开关已改：' + g.name + ' ' + (k === 'wet' ? '湿季' : '旱季') +
          ' → ' + (g[k].returnOpen ? '开' : '关'));
        renderEco();
      });
    });
  }

  function recordRow(v, kind, id, sel) {
    if (!v) return '';
    const active = sel.kind === kind && (id == null || sel.id === id);
    return '<button class="eco-record" data-select="1" data-kind="' + kind + '" data-id="' + (id || '') + '"' +
      ' style="text-align:left;cursor:pointer;' + (active ? 'border-color:var(--accent);box-shadow:0 0 0 1px rgba(106,169,224,.3)' : '') + '">' +
      '<div class="er-main"><div class="er-name">' + v.name + '</div><div class="er-meta">' + v.meta + '</div></div>' +
      '<div class="er-count">' + fmt(v.total) + '<small>迁徙群落</small></div></button>';
  }

  function restoreSelection(sel) {
    const view = sel.kind === 'current' ? recordsFor('current') : recordsFor('practice', sel.id);
    if (!view) { A.toast('所选记录不可用', true); return; }
    if (sel.kind === 'practice' && view.practice) {
      // restore world + starting-position from the stored practice input
      S.world = E.clone(view.practice.input.world);
      A.resetSim();
      S.sim = E.clone(view.practice.input.sim || E.initialState(S.world));
      S.sim.resources = null;
      S.records = E.clone(view.records);
      A.normalizeWorld();
      updateSnap();
    }
    S.ecoSelection = { kind: sel.kind, id: sel.id, seasonIndex: sel.seasonIndex, restoredAt: new Date().toISOString() };
    fns.renderAll();
    A.persistLocal();
    const reread = A.totalsNow().all;
    A.toast('已恢复所选记录，重取迁徙群落数量：' + reread + ' 只');
    renderEco();
  }
  function updateSnap() {
    S.snapshots = [];
    const seen = {};
    S.records.forEach(function (r) { seen[r.seasonIndex] = true; });
    Object.keys(seen).sort(function (a, b) { return a - b; }).forEach(function (k) {
      const s = E.seasonSnapshot(S.records, Number(k)); if (s) S.snapshots.push(s);
    });
  }

  fns.openEco = function () {
    if (!S.ecoSelection) S.ecoSelection = { kind: 'current', id: null };
    S.ecoTab = S.ecoSelection.kind === 'practice' ? 'practice' : 'current';
    renderEco();
    $('ecoModal').hidden = false;
  };
  fns.closeEco = function () { $('ecoModal').hidden = true; };
  fns.selectEco = function (kind, id) {
    S.ecoSelection = { kind: kind, id: id || null };
    A.persistLocal();
    renderEco();
  };

  A.eco = { open: fns.openEco, close: fns.closeEco, select: fns.selectEco, render: renderEco };
})();
