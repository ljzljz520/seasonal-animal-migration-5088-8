/* Map renderer: three grasslands, two corridors, animal tokens, and a
 * draggable destination boundary. Sizes to the container with DPR scaling.
 */
(function () {
  'use strict';
  const A = window.MigApp._;
  const S = A.S, E = A.E;
  const canvas = document.getElementById('mapCanvas');
  const ctx = canvas.getContext('2d');

  const LAYOUT = {
    padX: 46, padY: 40,
    grassW: 0.24, grassH: 0.56
  };

  function measure() {
    const wrap = canvas.parentElement;
    const cssW = Math.max(320, wrap.clientWidth);
    const cssH = Math.max(220, wrap.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    S.canvasDpr = dpr;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: cssW, h: cssH };
  }

  function grassRects(w, h) {
    const roles = ['origin', 'stopover', 'destination'];
    const gap = (w - LAYOUT.padX * 2 - LAYOUT.grassW * w * 3) / 2;
    const gw = LAYOUT.grassW * w;
    const gh = Math.min(h * LAYOUT.grassH, h - LAYOUT.padY * 2);
    const top = (h - gh) / 2;
    const out = [];
    roles.forEach(function (role, i) {
      const g = E.byRole(S.world, role);
      if (!g) return;
      const x = LAYOUT.padX + i * (gw + gap);
      out.push({ id: g.id, role: role, name: g.name, x: x, y: top, w: gw, h: gh });
    });
    return out;
  }

  function corridorGeom(rects, role) {
    const c = S.world.corridors.filter(function (x) { return x.role === role; })[0];
    if (!c) return null;
    const from = rects.filter(function (r) { return r.id === c.from; })[0] || rects[0];
    const to = rects.filter(function (r) { return r.id === c.to; })[0] || rects[rects.length - 1];
    return {
      id: c.id,
      x1: from.x + from.w, x2: to.x,
      y: from.y + from.h * 0.44,
      h: Math.max(18, from.h * 0.16),
      open: c[E.seasonAt(S.sim.seasonIndex).key].open,
      capacity: c[E.seasonAt(S.sim.seasonIndex).key].capacity,
      name: c.name
    };
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(rectSize) {
    const size = rectSize || measure();
    const w = size.w, h = size.h;
    ctx.clearRect(0, 0, w, h);

    // background grid, tinted by season
    const sd = E.seasonAt(S.sim.seasonIndex);
    const wet = sd.key === 'wet';
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, wet ? '#16211f' : '#201c16');
    g.addColorStop(1, '#14171a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

    const rects = grassRects(w, h);
    const cond = A.condNow();
    const totals = A.totalsNow();

    rects.forEach(function (r) {
      const gc = cond.grasslands.filter(function (x) { return x.id === r.id; })[0];
      const open = gc ? gc.seasonOpen : true;
      const active = gc ? gc.activePatches : 0;
      const total = gc ? Math.max(1, gc.patches) : 1;

      // soil
      const soil = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      if (r.role === 'origin') { soil.addColorStop(0, wet ? '#23402f' : '#3d3822'); soil.addColorStop(1, wet ? '#182b20' : '#2a2718'); }
      else if (r.role === 'stopover') { soil.addColorStop(0, wet ? '#1f3a36' : '#382f1e'); soil.addColorStop(1, wet ? '#162926' : '#262016'); }
      else { soil.addColorStop(0, wet ? '#1e3f46' : '#3a3126'); soil.addColorStop(1, wet ? '#152e33' : '#282018'); }
      ctx.fillStyle = soil;
      roundRect(r.x, r.y, r.w, r.h, 14); ctx.fill();

      ctx.strokeStyle = open ? 'rgba(230,238,242,.24)' : 'rgba(217,105,95,.55)';
      ctx.lineWidth = open ? 1.4 : 2;
      if (!open) ctx.setLineDash([6, 5]);
      roundRect(r.x, r.y, r.w, r.h, 14); ctx.stroke();
      ctx.setLineDash([]);

      // patch grid: active patches filled; destination respects boundary
      const cols = Math.ceil(Math.sqrt(total));
      const rows = Math.ceil(total / cols);
      const inner = { x: r.x + 14, y: r.y + 52, w: r.w - 28, h: r.h - 74 };
      const cw = inner.w / cols, ch = inner.h / rows;
      let drawn = 0;
      for (let i = 0; i < total; i++) {
        const cx = inner.x + (i % cols) * cw;
        const cy = inner.y + Math.floor(i / cols) * ch;
        const on = i < active;
        ctx.fillStyle = on
          ? (wet ? 'rgba(88,182,165,.34)' : 'rgba(200,167,104,.30)')
          : 'rgba(255,255,255,.045)';
        roundRect(cx + 2, cy + 2, Math.max(6, cw - 5), Math.max(6, ch - 5), 4);
        ctx.fill();
        if (on) drawn++;
      }

      // title
      ctx.fillStyle = '#e8eef2';
      ctx.font = '600 14px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(r.name, r.x + 14, r.y + 24);
      const roleMap = { origin: '起点种群', stopover: '停歇地', destination: '终点栖地' };
      ctx.fillStyle = '#8b98a3';
      ctx.font = '11px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
      ctx.fillText(roleMap[r.role] + ' · 生效地块 ' + drawn + '/' + total + (open ? '' : ' · 未开放'), r.x + 14, r.y + 40);

      // per-stage counts
      const stage = { origin: totals.origin, stopover: totals.stopover, destination: totals.destination }[r.role];
      drawStageToken(r, totals, gc);

      // draggable boundary handle on destination
      if (r.role === 'destination') {
        const b = S.world.config.boundaryPatches;
        const frac = Math.min(1, Math.max(0, b / Math.max(1, total)));
        const barX = r.x + 14, barW = r.w - 28, barY = r.y + r.h - 22;
        ctx.fillStyle = 'rgba(255,255,255,.08)';
        roundRect(barX, barY, barW, 7, 3.5); ctx.fill();
        ctx.fillStyle = '#6aa9e0';
        roundRect(barX, barY, Math.max(4, barW * frac), 7, 3.5); ctx.fill();
        const hx = barX + barW * frac;
        ctx.fillStyle = '#dff0ff';
        ctx.beginPath(); ctx.arc(hx, barY + 3.5, 8, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#6aa9e0'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(hx, barY + 3.5, 8, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#8b98a3'; ctx.font = '10.5px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
        ctx.fillText('边界 ' + b + ' 地块 · 拖动', barX, barY - 6);
      }
    });

    // corridors
    const cg = corridorGeom(rects, 'migration');
    if (cg) drawCorridor(cg, totals.corridor, totals.detour, 'migration');
    const ex = corridorGeom(rects, 'exit');
    if (ex) drawCorridor(ex, totals.destination, 0, 'exit');

    // flow arrows (queue / detour)
    drawStreams(rects, totals);

    // return leg badge: returning (in transit) and home (arrived back)
    if ((totals.returning || 0) > 0 || (totals.home || 0) > 0) drawReturnBadge(rects, totals);
  }

  function drawReturnBadge(rects, totals) {
    const dest = rects.filter(function (r) { return r.role === 'destination'; })[0];
    const origin = rects.filter(function (r) { return r.role === 'origin'; })[0];
    if (!dest || !origin) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(217,160,95,.75)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    // a dashed reverse arrow along the top of the three grasslands
    const y = dest.y - 12;
    ctx.beginPath();
    ctx.moveTo(dest.x + dest.w / 2, y);
    ctx.lineTo(origin.x + origin.w / 2, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#d9a05f';
    ctx.beginPath();
    ctx.moveTo(origin.x + origin.w / 2, y);
    ctx.lineTo(origin.x + origin.w / 2 + 9, y - 4);
    ctx.lineTo(origin.x + origin.w / 2 + 9, y + 4);
    ctx.closePath(); ctx.fill();
    ctx.font = '600 10.5px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('返迁 ' + (totals.returning || 0) + ' · 归家 ' + (totals.home || 0),
      (dest.x + dest.w / 2 + origin.x + origin.w / 2) / 2, y - 7);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  function drawStageToken(r, totals, gc) {
    const boxW = Math.min(132, r.w - 24);
    const boxH = 30;
    const x = r.x + (r.w - boxW) / 2;
    const y = r.y + r.h - 66;
    ctx.fillStyle = 'rgba(12,16,19,.55)';
    roundRect(x, y, boxW, boxH, 8); ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8eef2';
    ctx.font = '700 15px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
    const label = { origin: '起点', stopover: '停歇', destination: '抵达' }[r.role];
    const val = { origin: totals.origin, stopover: totals.stopover, destination: totals.destination }[r.role];
    ctx.fillText('▲ ' + label + ' ' + val, x + boxW / 2, y + 19);
    ctx.textAlign = 'left';
  }

  function drawCorridor(c, inTransit, detour, kind) {
    const blocked = !c.open;
    ctx.save();
    // channel base
    const grd = ctx.createLinearGradient(c.x1, c.y, c.x2, c.y);
    if (blocked) { grd.addColorStop(0, 'rgba(217,105,95,.16)'); grd.addColorStop(1, 'rgba(217,105,95,.06)'); }
    else { grd.addColorStop(0, 'rgba(106,169,224,.26)'); grd.addColorStop(1, 'rgba(106,169,224,.10)'); }
    ctx.fillStyle = grd;
    roundRect(c.x1, c.y, c.x2 - c.x1, c.h, c.h / 2); ctx.fill();
    ctx.strokeStyle = blocked ? 'rgba(217,105,95,.6)' : 'rgba(106,169,224,.5)';
    ctx.lineWidth = 1.4;
    if (blocked) ctx.setLineDash([7, 5]);
    roundRect(c.x1, c.y, c.x2 - c.x1, c.h, c.h / 2); ctx.stroke();
    ctx.setLineDash([]);

    // capacity pips
    const cap = Math.max(0, c.capacity);
    const slots = Math.min(28, Math.max(1, cap));
    const pad = 12, usable = (c.x2 - c.x1) - pad * 2;
    const step = usable / slots;
    for (let i = 0; i < slots; i++) {
      const px = c.x1 + pad + step * i + step * 0.12;
      const filled = i < inTransit;
      ctx.fillStyle = filled ? '#6aa9e0' : 'rgba(255,255,255,.14)';
      ctx.beginPath();
      ctx.arc(px + step * 0.38, c.y + c.h / 2, Math.min(4.2, step * 0.38), 0, Math.PI * 2);
      ctx.fill();
    }
    if (detour) {
      ctx.fillStyle = '#e0b45c';
      ctx.beginPath();
      ctx.arc(c.x1 + 8, c.y + c.h - 4, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.font = '10.5px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
      ctx.fillStyle = '#e0b45c';
      ctx.fillText('绕行 ' + detour, c.x1 + 16, c.y + c.h - 1);
    }

    ctx.fillStyle = blocked ? '#d9695f' : '#8b98a3';
    ctx.font = '10.5px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    const tag = (kind === 'exit' ? '出口 ' : '通廊 ') + (blocked ? '关闭' : '容量 ' + c.capacity);
    ctx.fillText(tag, (c.x1 + c.x2) / 2, c.y - 7);
    ctx.fillStyle = '#6d7a85';
    ctx.font = '9.5px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
    ctx.fillText(c.name, (c.x1 + c.x2) / 2, c.y + c.h + 13);
    ctx.textAlign = 'left';
    ctx.save();
    if (kind === 'exit' && !blocked) {
      // arrival arrow
      drawArrow(c.x2 - 16, c.y + c.h / 2, 12, '#6aa9e0');
    }
    ctx.restore();
    ctx.restore();
  }

  function drawArrow(x, y, len, color) {
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x - len, y); ctx.lineTo(x, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 5, y - 4); ctx.lineTo(x - 5, y + 4); ctx.closePath(); ctx.fill();
  }

  function drawStreams(rects, totals) {
    const dest = rects.filter(function (r) { return r.role === 'destination'; })[0];
    const stop = rects.filter(function (r) { return r.role === 'stopover'; })[0];
    if (!dest || !stop) return;

    // waiting queue: centered in the lower part of the gap left of the stopover
    if (totals.queue > 0) {
      const midX = (stop.x + (stop.x - 140)) / 2 + 8;
      const qy = stop.y + stop.h - 34;
      ctx.fillStyle = 'rgba(224,180,92,.92)';
      ctx.font = '600 11px "Noto Sans CJK SC", "Segoe UI", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('候迁 ' + totals.queue, midX, qy);
      ctx.textAlign = 'left';
      const dots = Math.min(12, Math.ceil(totals.queue / 10));
      for (let i = 0; i < dots; i++) {
        const px = midX - (dots - 1) * 4 + i * 8, py = qy + 11;
        ctx.fillStyle = 'rgba(224,180,92,.7)';
        ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    // stopover occupancy dots
    const occ = Math.min(40, totals.stopover);
    for (let i = 0; i < occ; i++) {
      const px = stop.x + stop.w * 0.22 + (i % 8) * (stop.w * 0.56 / 8);
      const py = stop.y + stop.h * 0.42 + Math.floor(i / 8) * 12;
      ctx.fillStyle = 'rgba(232,238,242,.6)';
      ctx.beginPath(); ctx.arc(px, py, 2.4, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawCommunityBadge() {
    // community count shown in map foot; this is a no-op hook kept for
    // parity with the overlay API.
  }

  /* ---------- drag handling on the destination boundary ---------- */
  function destRect() {
    const size = measure();
    const rects = grassRects(size.w, size.h);
    return rects.filter(function (r) { return r.role === 'destination'; })[0];
  }

  function hitBoundary(px, py) {
    const r = destRect();
    if (!r) return false;
    const barX = r.x + 14, barW = r.w - 28, barY = r.y + r.h - 22;
    const g = E.byRole(S.world, 'destination');
    const total = Math.max(1, Math.max(g.dry.patches, g.wet.patches));
    const frac = Math.min(1, Math.max(0, S.world.config.boundaryPatches / total));
    const hx = barX + barW * frac;
    return (px >= barX - 12 && px <= barX + barW + 12 && py >= barY - 18 && py <= barY + 22);
  }

  function setBoundaryFromPx(px) {
    const r = destRect();
    if (!r) return;
    const g = E.byRole(S.world, 'destination');
    const total = Math.max(1, Math.max(g.dry.patches, g.wet.patches));
    const barX = r.x + 14, barW = r.w - 28;
    const frac = (px - barX) / barW;
    const n = Math.round(frac * total);
    A.fns.applyBoundary(n);
  }

  function bindDrag() {
    canvas.addEventListener('pointerdown', function (ev) {
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
      if (hitBoundary(px, py)) {
        S.drag = { active: true };
        canvas.setPointerCapture(ev.pointerId);
        setBoundaryFromPx(px);
        ev.preventDefault();
      }
    });
    canvas.addEventListener('pointermove', function (ev) {
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
      if (S.drag && S.drag.active) { setBoundaryFromPx(px); return; }
      canvas.style.cursor = hitBoundary(px, py) ? 'ew-resize' : 'default';
    });
    function end(ev) {
      if (S.drag && S.drag.active) {
        S.drag = null;
        try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
        A.persistLocal();
      }
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    window.addEventListener('resize', function () { requestAnimationFrame(function () { draw(); }); });
  }

  window.MigApp._.map = {
    draw: draw, measure: measure, bindDrag: bindDrag, drawCommunityBadge: drawCommunityBadge
  };
})();
