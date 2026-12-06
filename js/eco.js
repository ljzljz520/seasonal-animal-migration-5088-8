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
    let report = null;
    try {
      report = E.itineraryReport(E.runScenario(E.clone(p.input.world), { seasons: p.seasons || 3 }).state);
    } catch (e) { report = null; }
    return {
      name: p.name,
      meta: '存入群落 ' + p.expectedTotal + ' · 指纹 ' + (p.fingerprint || '').slice(0, 40) + '…',
      world: p.input.world,
      sim: p.input.sim,
      records: recs,
      snapshots: snaps,
      total: p.expectedTotal,
      report: report,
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
      ['廊道（通廊+绕行+返迁）', snap.corridor],
      ['停歇地', snap.stopover],
      ['停歇/滞留', snap.rest],
      ['返迁途中', snap.returning],
      ['已抵达', snap.arrived],
      ['其中错过繁殖期后晚到', snap.lateArrived]
    ];
    const checked = snap.origin + snap.queue + snap.corridor + snap.stopover + snap.rest + snap.arrived;
    const total = all;
    return '<table class="eco-sheet"><thead><tr><th>同一季 · 第 ' + (snap.seasonIndex + 1) + ' 季（' + (snap.seasonKey === 'wet' ? '湿' : '旱') + '）</th><th>个体数</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + fmt(r[1]) + '</td></tr>'; }).join('') +
      '<tr><td><b>合计（抵达+候迁+途中+停歇）</b></td><td><b>' + fmt(checked) + (checked === total ? ' ✓' : ' ✗') + '</b></td></tr>' +
      '</tbody></table>';
  }

  /* New-season two-season roll-up shown alongside the checkpoint sheet:
   * 累积抵达 + 错过繁殖期 should reconcile for every grassland run. */
  function accountSheet(view) {
    const rep = view.report ||
      E.itineraryReport({ groups: (view.sim && view.sim.groups) || {}, arrived: view.sim && view.sim.arrived });
    if (!rep) return '';
    const okSum = rep.arrived + rep.missed === rep.departed;
    return '<div class="eco-account"><h3 style="font-size:12px;margin:12px 0 6px">两季累积抵达与错过繁殖期</h3>' +
      '<table class="eco-sheet"><thead><tr><th>群落</th><th>累积抵达</th><th>晚到</th><th>错过繁殖期</th><th>返迁</th></tr></thead><tbody>' +
      (rep.groups || []).map(function (g) {
        return '<tr><td>' + g.id + '</td><td>' + fmt(g.arrived) + '</td><td>' + fmt(g.lateArrived) +
          '</td><td>' + fmt(g.missed) + '</td><td>' + fmt(g.returned) + '</td></tr>';
      }).join('') +
      '<tr><td><b>合计</b></td><td><b>' + fmt(rep.arrived) + '</b></td><td><b>' + fmt(rep.lateArrived) +
      '</b></td><td><b>' + fmt(rep.missed) + '</b></td><td><b>' + fmt(rep.returned) + '</b></td></tr>' +
      '</tbody></table>' +
      '<div class="cond-row"><span class="label">抵达 + 错过繁殖期 vs 出发</span>' +
      '<span class="value ' + (okSum ? 'ok' : 'warn') + '">' + fmt(rep.arrived + rep.missed) +
      ' / ' + fmt(rep.departed) + ' ' + (okSum ? '✓' : '✗') + '</span></div>' +
      '</div>';
  }

  /* The three dry/wet grasslands at a glance: open state, patches, live counts
   * and the rule switches that are on this season — checked directly here. */
  function grasslandSheet(view, seasonIndex) {
    const idx = seasonIndex == null
      ? (view.snapshots.length ? view.snapshots[view.snapshots.length - 1].seasonIndex : 0)
      : seasonIndex;
    const cond = E.seasonConditions(view.world, idx);
    const t = E.flowTotals(view.sim && view.sim.groups || {});
    const stageCount = function (role) {
      if (role === 'origin') return t.origin;
      if (role === 'stopover') return t.stopover + t.rest + t.retention + t.corridor + t.returning;
      return t.arrived;
    };
    let html = '<div class="eco-account"><h3 style="font-size:12px;margin:12px 0 6px">分旱湿季 · 三片草原（第 ' +
      (idx + 1) + ' 季 ' + cond.seasonName + '）</h3>' +
      '<table class="eco-sheet"><thead><tr><th>草原</th><th>角色</th><th>生效地块</th><th>本季个体</th><th>分段停歇</th><th>重新启程</th></tr></thead><tbody>';
    cond.grasslands.forEach(function (g) {
      html += '<tr><td>' + g.name + '</td><td>' + roleName(g.role) + '</td>' +
        '<td>' + g.activePatches + '/' + g.patches + '</td>' +
        '<td>' + fmt(stageCount(g.role)) + '</td>' +
        '<td>' + (g.restActive ? '开' : '关') + '</td>' +
        '<td>' + (g.rejoinActive ? '开' : '关') + '</td></tr>';
    });
    html += '</tbody></table>';
    // return channel line
    if (cond.returnCorridor) {
      html += '<div class="cond-row"><span class="label">返迁通道</span><span class="value">' +
        cond.returnCorridor.name + ' · ' + (cond.returnActive ? '启用' : '停用') +
        ' · ' + (cond.returnMode === 'stock' ? '按停歇库存' : '预留配额 ' + cond.returnCorridor.activeQuota) +
        '</span></div>';
    }
    // per-grassland reconciliation: arrived + waiting fits the community total
    const waiting = t.queue, arrived = t.arrived, start = t.origin;
    html += '<div class="cond-row"><span class="label">到达 + 候迁（起点侧）</span><span class="value ' +
      (arrived + waiting + start + t.corridorSide + t.stopover + t.restSide === t.all ? 'ok' : 'warn') + '">' +
      fmt(arrived) + ' + ' + fmt(waiting) + ' + ' + fmt(start) + '</span></div>';
    html += '</div>';
    return html;
  }

  function roleName(role) {
    return role === 'origin' ? '起点种群' : (role === 'stopover' ? '停歇地' : '终点栖地');
  }

  /* The three dry/wet grassland patches a run touched this season, with
   * per-patch landing counts from the fixed seed. */
  function patchSheet(view, seasonIndex) {    const idx = seasonIndex == null ? view.snapshots[view.snapshots.length - 1]
      ? view.snapshots[view.snapshots.length - 1].seasonIndex : 0 : seasonIndex;
    const st = view.sim || {};
    const lands = st.arrivalPatches && st.arrivalPatches[idx];
    const rets = st.returnPatches && st.returnPatches[idx];
    if (!lands && !rets) {
      return '<div class="eco-empty">尚无可落位的地块读数——推进一拍后按固定种子落回具体地块。</div>';
    }
    let html = '<div class="eco-account"><h3 style="font-size:12px;margin:12px 0 6px">第 ' +
      (idx + 1) + ' 季 · 固定种子地块落位</h3>';
    if (lands) {
      html += '<table class="eco-sheet"><thead><tr><th>群落 → 终点地块</th><th>落位</th></tr></thead><tbody>';
      Object.keys(lands).forEach(function (id) {
        const rec = lands[id];
        html += '<tr><td>' + id + '</td><td>' + (rec.patches || []).map(function (p) {
          return p.patch + '号(' + p.count + ')';
        }).join(' · ') + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    if (rets) {
      html += '<table class="eco-sheet"><thead><tr><th>群落 → 返迁停歇地块</th><th>落位</th></tr></thead><tbody>';
      Object.keys(rets).forEach(function (id) {
        const rec = rets[id];
        html += '<tr><td>' + id + '</td><td>' + (rec.patches || []).map(function (p) {
          return p.patch + '号(' + p.count + ')';
        }).join(' · ') + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    html += '</div>';
    return html;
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
      html += grasslandSheet(selectedView, sel.seasonIndex);
      html += accountSheet(selectedView);
      html += patchSheet(selectedView, sel.seasonIndex);
      html += '<div class="cond-row" style="margin-top:10px"><span class="label">迁徙群落数量（原位置读数）</span>' +
        '<span class="value"><b style="font-size:20px;color:var(--accent)">' + fmt(selectedView.total) + '</b> 只</span></div>';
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
