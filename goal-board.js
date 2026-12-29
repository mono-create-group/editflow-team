/* 目標管理ページ（経営 › 目標管理）
 *
 * 目標・KPI・施策を1本の木（S.goalNodes＝shared/mcapp で共有）で持ち、
 * 「今日」「KPIマップ」「ガント」「振り返り」は同じ木の見せ方を変えたもの。
 * 売上・入金・利益・納品本数の実績は、描く時に既存の台帳から計算する。金額の実績はここには保存しない。
 * オーナー専用（isViewAllowed）。
 */
(function (global) {
  'use strict';

  const DAY = 86400000;
  const STATUS = {
    done: { l: '達成', g: '✓' }, on: { l: '順調', g: '●' }, watch: { l: '注意', g: '▲' }, late: { l: '遅れ', g: '!' },
    stale: { l: '記録が古い', g: '◷' }, norecord: { l: '記録なし', g: '–' }, notarget: { l: '目標なし', g: '–' },
    future: { l: '開始前', g: '○' }, blocked: { l: '前の作業待ち', g: '‖' }, loading: { l: '読み込み中', g: '…' },
  };
  const SOURCES = {
    '': '手で記録', sales: '売上（入金予定日）', paid: '入金済み', profit: '利益（入金予定日）', delivered: '納品本数',
    sum: '下の KPI の足し算', mul: '下の KPI の掛け算',
  };
  const AUTO = new Set(['sales', 'paid', 'profit', 'delivered']);
  const CALC = new Set(['sum', 'mul']);
  // 入金予定日で数える物は、月の途中でも先の予定まで入っている。日割りのペースでは見ない。
  const BOOKED = new Set(['sales', 'profit']);
  const BIZ = { all: '全事業', edit: '編集代行', haken: '編集者派遣', hp: 'HP制作', consult: 'AI顧問', tool: '自動化ツール' };
  const LEVEL3 = { 3: '大', 2: '中', 1: '小' };
  const STALE_DAYS = 10;

  /* ───────── 計算（画面に依存しない） ───────── */
  const text = v => String(v == null ? '' : v).trim();
  const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Number(v);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function dayNum(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(s)); if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]), d = new Date(t);
    return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? Math.round(t / DAY) : null;
  }
  const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
  const monthStart = n => { const d = new Date(n * DAY); return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / DAY); };
  const monthEnd = n => { const d = new Date(n * DAY); return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) / DAY); };
  const addMonths = (n, c) => { const d = new Date(n * DAY); return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + c, 1) / DAY); };
  const weekStart = n => n - new Date(n * DAY).getUTCDay();   // 会長 2026-12-01：週＝日〜土
  const md = n => { const d = new Date(n * DAY); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const mdy = (n, ref) => new Date(n * DAY).getUTCFullYear() === new Date(ref * DAY).getUTCFullYear() ? md(n) : `${new Date(n * DAY).getUTCFullYear()}/${md(n)}`;

  // 「1,000」「５００万」「1.2億」「¥3,000」を数にする。読めない時は NaN、空は null。
  function parseNum(v) {
    let s = text(v).normalize('NFKC').replace(/[,\s¥円人回本件社%]/g, ''); if (!s) return null;
    let k = 1; if (/億$/.test(s)) { k = 1e8; s = s.slice(0, -1); } else if (/万$/.test(s)) { k = 1e4; s = s.slice(0, -1); }
    return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * k * 1e6) / 1e6 : NaN;
  }
  function fmt(v, unit, compact) {
    if (v == null || !Number.isFinite(v)) return '—';
    unit = String(unit || '').replace(/[<>&"'`]/g, '');
    const a = Math.abs(v), r = (x, d) => String(Math.round(x * 10 ** d) / 10 ** d);
    if (compact && a >= 1e4) return `${a >= 1e8 ? `${r(v / 1e8, 2)}億` : `${r(v / 1e4, a >= 1e6 ? 0 : 1)}万`}${unit || ''}`;
    const s = (Math.round(v * 100) / 100).toLocaleString('ja-JP');
    return unit === '円' ? `¥${s}` : `${s}${unit || ''}`;
  }

  // 「2027-04-01 300」を1行1つで受け取る
  function parseCheckpoints(raw) {
    const out = [], bad = [];
    String(raw || '').split(/\n/).map(x => x.normalize('NFKC').trim()).filter(Boolean).forEach(line => {
      const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[\s:,]+(.+)$/.exec(line);
      const d = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '', v = m ? parseNum(m[4]) : NaN;
      if (dayNum(d) == null || v == null || Number.isNaN(v)) bad.push(line); else out.push({ d, v });
    });
    return { points: out.sort((a, b) => a.d.localeCompare(b.d)), bad };
  }

  function buildIndex(nodes) {
    const live = (nodes || []).filter(n => n && n.id && !n.deleted && n.kind !== 'review');
    const by = new Map(live.map(n => [n.id, n])), kids = new Map(), roots = [];
    const sort = list => list.sort((a, b) => (a.kind === 'action') - (b.kind === 'action') || (a.order || 0) - (b.order || 0) || text(a.end || '9').localeCompare(text(b.end || '9')) || text(a.createdAt).localeCompare(text(b.createdAt)));
    live.forEach(n => {
      if (n.parentId && n.parentId !== n.id && by.has(n.parentId)) { if (!kids.has(n.parentId)) kids.set(n.parentId, []); kids.get(n.parentId).push(n); }
      else roots.push(n);
    });
    kids.forEach(sort); sort(roots);
    const seen = new Set();
    const walk = n => { if (seen.has(n.id)) return; seen.add(n.id); (kids.get(n.id) || []).forEach(walk); };
    roots.forEach(walk);
    // 同期の行き違いで親子が輪になっても、画面から消えないように根として出す
    live.forEach(n => { if (!seen.has(n.id)) { roots.push(n); walk(n); } });
    const children = id => kids.get(id) || [];
    const descendants = id => { const out = [], s = new Set([id]); const go = x => children(x).forEach(c => { if (!s.has(c.id)) { s.add(c.id); out.push(c); go(c.id); } }); go(id); return out; };
    const rootOf = n => { const s = new Set(); let x = n; while (x.parentId && by.has(x.parentId) && !s.has(x.id)) { s.add(x.id); x = by.get(x.parentId); } return x; };
    return { live, by, roots, children, descendants, rootOf };
  }

  const isRamp = n => num(n.startValue) != null || (n.checkpoints || []).length > 0;
  // 計画の線：開始の値 → 途中の目標 → 最終の目標 を直線でつなぐ
  function planPoints(n) {
    const s = dayNum(n.start), e = dayNum(n.end), t = num(n.target); if (s == null || e == null || t == null) return [];
    const mid = (n.checkpoints || []).map(c => ({ d: dayNum(c.d), v: num(c.v) })).filter(c => c.d != null && c.v != null && c.d > s && c.d < e).sort((a, b) => a.d - b.d);
    return [{ d: s, v: num(n.startValue) || 0 }, ...mid, { d: e, v: t }];
  }
  function planAt(n, day) {
    const p = planPoints(n); if (!p.length) return null;
    if (day <= p[0].d) return p[0].v; if (day >= p[p.length - 1].d) return p[p.length - 1].v;
    for (let i = 1; i < p.length; i += 1) if (day <= p[i].d) { const a = p[i - 1], b = p[i]; return a.v + (b.v - a.v) * (day - a.d) / Math.max(1, b.d - a.d); }
    return p[p.length - 1].v;
  }
  function planDay(n, v) {
    const p = planPoints(n); if (p.length < 2 || v == null) return null; const up = p[p.length - 1].v >= p[0].v, hit = x => (up ? v >= x : v <= x);
    if (!hit(p[0].v)) return p[0].d;
    for (let i = 1; i < p.length; i += 1) if (!hit(p[i].v)) { const a = p[i - 1], b = p[i]; return a.d + (b.d - a.d) * (v - a.v) / (b.v - a.v); }
    return p[p.length - 1].d;
  }
  function monthTarget(n, day) {
    const t = num(n.target); if (t == null) return null;
    return isRamp(n) && dayNum(n.start) != null && dayNum(n.end) != null ? planAt(n, monthEnd(day)) : t;
  }
  const sortedLogs = n => (n.logs || []).map(l => ({ d: dayNum(l.d), v: num(l.v), n: text(l.n) })).filter(l => l.d != null && l.v != null).sort((a, b) => a.d - b.d);
  function recordState(n, today) {
    const last = sortedLogs(n).filter(l => l.d <= today).pop() || null;
    return { last, due: !last || today - last.d >= 7 || (n.measure === 'month' && monthStart(last.d) !== monthStart(today)) };
  }
  // 見る日：期間の外なら、期間の端に寄せる（始まる前の月も、先に入っている予定が見えるように）
  function refDay(n, today) { const s = dayNum(n.start), e = dayNum(n.end); return clamp(today, s == null ? -Infinity : s, e == null ? Infinity : e); }

  // 今の値。{v, d(記録日), loading}
  function current(n, ix, ctx, guard) {
    const day = refDay(n, ctx.today);
    if (CALC.has(n.source)) {
      const seen = guard || new Set(); if (seen.has(n.id)) return { v: null }; seen.add(n.id);
      const rows = ix.children(n.id).filter(c => c.kind !== 'action').map(c => current(c, ix, ctx, new Set(seen)));
      if (!rows.length || rows.some(r => r.v == null)) return { v: null, loading: rows.some(r => r.loading) };
      return { v: rows.reduce((a, r) => n.source === 'mul' ? a * r.v : a + r.v, n.source === 'mul' ? 1 : 0), d: Math.min(...rows.map(r => r.d == null ? ctx.today : r.d)) };
    }
    if (AUTO.has(n.source)) {
      const s = dayNum(n.start), e = dayNum(n.end), month = n.measure === 'month';
      if (!month && (s == null || e == null)) return { v: null };
      const v = ctx.auto(n.source, n.biz || 'all', month ? monthStart(day) : s, month ? monthEnd(day) : e);
      return v == null ? { v: null, loading: true } : { v, d: ctx.today };
    }
    const logs = sortedLogs(n).filter(l => l.d <= ctx.today && (n.measure !== 'month' || monthStart(l.d) === monthStart(day)));
    const last = logs[logs.length - 1]; return last ? { v: last.v, d: last.d } : { v: null };
  }

  function evalAction(n, ix, ctx) {
    const s = dayNum(n.start), e = dayNum(n.end), p = n.done ? 100 : clamp(num(n.progress) || 0, 0, 100), dep = n.dependsOn ? ix.by.get(n.dependsOn) : null;
    const base = { value: p, pct: p, start: s, end: e, daysLeft: e == null ? null : e - ctx.today, blockedBy: dep && !dep.done ? dep : null };
    let status = 'on';
    if (n.done) status = 'done';
    else if (e != null && ctx.today > e) status = 'late';
    else if (base.blockedBy && (s == null || s <= ctx.today)) status = 'blocked';
    else if (s != null && s > ctx.today) status = 'future';
    else if (s != null && e != null && p + 25 < (ctx.today - s + 1) / (e - s + 1) * 100) status = 'watch';
    return { ...base, status };
  }

  function evaluate(n, ix, ctx) {
    if (n.kind === 'action') return evalAction(n, ix, ctx);
    const today = ctx.today, s = dayNum(n.start), e = dayNum(n.end), target = num(n.target), month = n.measure === 'month', cur = current(n, ix, ctx);
    const out = { value: cur.v, target, start: s, end: e, daysLeft: e == null ? null : e - today, logDay: cur.d, expected: null, ratio: null, pct: 0, barPct: 0, tickPct: null, next: null, forecast: null, need: null, status: 'on' };
    if (cur.loading) { out.status = 'loading'; return out; }
    if (target == null) { out.status = 'notarget'; return out; }
    const manual = !AUTO.has(n.source) && !CALC.has(n.source), booked = BOOKED.has(n.source), day = refDay(n, today), base = month ? 0 : (num(n.startValue) || 0);
    if (month) out.next = { d: Math.min(monthEnd(day), e == null ? Infinity : e), v: monthTarget(n, day), final: !isRamp(n) || (e != null && monthEnd(day) >= e), est: isRamp(n) && !(e != null && monthEnd(day) >= e) };   // est＝直線で補った目安（決めた目標ではない）
    else if (e != null) {
      const up = target >= base, ahead = planPoints(n).slice(1).find(p => p.d >= today && (cur.v == null || (up ? p.v > cur.v : p.v < cur.v)));
      out.next = ahead ? { ...ahead, final: ahead.d === e } : { d: e, v: target, final: true };
    } else out.next = { d: null, v: target, final: true };
    const goal = out.next.v, span = goal - base;
    if (cur.v != null) {
      out.pct = target === base ? 100 : clamp((cur.v - base) / (target - base) * 100, 0, 100);
      out.barPct = !span ? 100 : clamp((cur.v - base) / span * 100, 0, 100);
    }
    if (s != null && today < s) { out.status = 'future'; return out; }
    if (cur.v == null) { out.status = 'norecord'; return out; }
    // 手の記録は、記録した日の計画と比べる（1週間前の数字を今日の計画と比べて「遅れ」にしない）
    const at = manual ? cur.d : day;
    const dim = monthEnd(day) - monthStart(day) + 1, dom = clamp(at, monthStart(day), monthEnd(day)) - monthStart(day) + 1;
    if (month) out.expected = booked ? goal : goal * dom / dim;
    else out.expected = s != null && e != null ? planAt(n, at) : null;
    if (out.expected != null && span && !(month && booked)) out.tickPct = clamp((out.expected - base) / span * 100, 0, 100);
    const reached = month ? cur.v >= goal : (target >= base ? cur.v >= target : cur.v <= target);
    out.ratio = out.expected == null ? null : (out.expected === base ? (cur.v >= base === target >= base || cur.v === base ? 1 : 0) : (cur.v - base) / (out.expected - base));
    // 着地の予測（次の関門の日の値）
    if (reached) out.forecast = cur.v;
    else if (month) out.forecast = booked ? cur.v : dom >= 5 ? cur.v / dom * dim : null;
    else if (AUTO.has(n.source)) out.forecast = booked ? cur.v : s != null && today - s >= 6 ? cur.v + cur.v / (today - s + 1) * Math.max(0, out.next.d - today) : null;
    else if (manual && out.next.d != null) {
      const logs = sortedLogs(n).filter(l => l.d <= today), last = logs[logs.length - 1], first = logs.find(l => l.d >= last.d - 35);
      if (first && last.d - first.d >= 6) out.forecast = last.v + (last.v - first.v) / (last.d - first.d) * Math.max(0, out.next.d - last.d);
    }
    const left = out.next.d == null ? null : out.next.d - today;
    if (!reached) out.need = { gap: goal - cur.v, days: left, perDay: left > 0 && !booked ? (goal - cur.v) / left : null };
    if (reached) out.status = 'done';
    else if (manual && today - cur.d > STALE_DAYS && !(e != null && today > e)) out.status = 'stale';
    else if (e != null && today > e) out.status = 'late';
    else if (out.ratio == null) out.status = 'on';
    else out.status = out.ratio >= 0.95 ? 'on' : out.ratio >= 0.7 ? 'watch' : 'late';
    return out;
  }

  // 下の KPI が全部届いても、上の目標に足りるか
  function breakdownGap(n, ix) {
    if (!CALC.has(n.source) || num(n.target) == null) return null;
    const rows = ix.children(n.id).filter(c => c.kind !== 'action'); if (!rows.length || rows.some(c => num(c.target) == null)) return null;
    const got = rows.reduce((a, c) => n.source === 'mul' ? a * num(c.target) : a + num(c.target), n.source === 'mul' ? 1 : 0);
    return { got, diff: num(n.target) - got };
  }

  // 一番の詰まり：計画に対して一番低い KPI（下の階層を優先して見る）
  function bottleneck(root, ix, evs) {
    const kpis = ix.descendants(root.id).filter(n => n.kind !== 'action' && ['late', 'watch'].includes(evs.get(n.id).status));
    const leaf = kpis.filter(n => !ix.descendants(n.id).some(c => kpis.includes(c)));
    return leaf.sort((a, b) => (evs.get(a.id).ratio ?? 1) - (evs.get(b.id).ratio ?? 1))[0] || null;
  }

  // 今週の一手：遅れている KPI に効く・効果が大きい・手間が小さい・期限が近い 順
  function nextMoves(ix, evs, ctx, scope) {
    return ix.live.filter(n => n.kind === 'action' && !n.done && (!scope || scope.has(n.id))).map(n => {
      const ev = evs.get(n.id); if (ev.blockedBy || (ev.start != null && ev.start > ctx.today + 7)) return null;
      let p = n.parentId ? ix.by.get(n.parentId) : null; const hops = new Set();
      while (p && p.kind === 'action' && !hops.has(p.id)) { hops.add(p.id); p = p.parentId ? ix.by.get(p.parentId) : null; }
      const pe = p ? evs.get(p.id) : null, bad = pe && ['late', 'watch'].includes(pe.status);
      const gap = pe && pe.ratio != null ? clamp(1 - pe.ratio, 0, 1) : 0.3;
      const due = ev.daysLeft == null ? 0 : ev.daysLeft < 0 ? 1.2 : ev.daysLeft <= 7 ? 0.6 : 0;
      const score = (n.pinned ? 100 : 0) + (0.2 + gap) * (num(n.impact) || 2) / (num(n.effort) || 2) + due;
      const why = [ev.daysLeft != null && ev.daysLeft < 0 ? `${-ev.daysLeft}日超過` : '', bad ? `${p.title}が${STATUS[pe.status].l}` : p ? p.title : ''].filter(Boolean).join('・');
      return { node: n, ev, score, why };
    }).filter(Boolean).sort((a, b) => b.score - a.score || text(a.node.end || '9').localeCompare(text(b.node.end || '9')));
  }

  function alerts(ix, evs, scope) {
    const out = [];
    ix.live.filter(n => !scope || scope.has(n.id)).forEach(n => {
      const ev = evs.get(n.id);
      if (n.kind === 'action') {
        const dep = n.dependsOn ? ix.by.get(n.dependsOn) : null;
        if (!n.done && dep && !dep.done && ev.start != null && dayNum(dep.end) != null && ev.start <= dayNum(dep.end)) out.push({ id: n.id, w: 2, act: 'open', t: n.title, why: `「${dep.title}」が終わる前に始まる` });
        return;
      }
      const g = breakdownGap(n, ix); if (g && g.diff > 0) out.push({ id: n.id, w: 3, act: 'open', t: n.title, why: `内訳を全部達成しても ${fmt(g.diff, n.unit, true)} 足りない` });
      if (['late', 'watch'].includes(ev.status) && !ix.descendants(n.id).some(c => c.kind === 'action' && !c.done) && !ix.descendants(n.id).some(c => c.kind !== 'action' && ['late', 'watch'].includes(evs.get(c.id).status))) out.push({ id: n.id, w: ev.status === 'late' ? 4 : 1, act: 'addAction', t: n.title, why: `${STATUS[ev.status].l}・施策がない` });
    });
    return out.sort((a, b) => b.w - a.w);
  }

  // 目標の並び（会長 2026-12-29）。日付順＝カードに出る次の期限が近い順（毎月の目標は その月の末日・途中の目標があれば次の関門）。
  // 手動＝会長が置いた順（pos）。byHand が付いている間は手動。日付順に戻しても pos は残すので、手動に戻すと前の並びが出る。
  const isByHand = roots => roots.some(n => n.byHand);
  function sortRoots(roots, evs) {
    const due = n => { const ev = evs.get(n.id); return ev?.next?.d ?? ev?.end ?? Infinity; }, num2 = (a, b) => a === b ? 0 : a < b ? -1 : 1, hand = isByHand(roots);
    const date = (a, b) => num2(due(a), due(b)) || num2(evs.get(a.id)?.end ?? Infinity, evs.get(b.id)?.end ?? Infinity) || text(a.start || '9').localeCompare(text(b.start || '9')) || text(a.createdAt).localeCompare(text(b.createdAt));
    return roots.slice().sort((a, b) => (a.kind === 'action') - (b.kind === 'action') || (hand ? num2(num(a.pos) ?? Infinity, num(b.pos) ?? Infinity) : 0) || date(a, b));
  }

  // KPIマップの配置。葉から順に縦へ積み、親は子の真ん中に置く
  const SIZE = { kgi: [240, 116], kpi: [224, 108], action: [224, 56] };
  function layoutMap(roots, childrenOf, collapsed) {
    const GX = 60, GY = 14, pos = new Map(), edges = []; let cursor = 0, maxX = 0;
    const place = (n, x, trail) => {
      const [w, h] = SIZE[n.kind] || SIZE.kpi, own = [n.id], list = collapsed.has(n.id) ? [] : childrenOf(n.id).filter(c => !trail.has(c.id)), top = cursor;
      let y;
      if (!list.length) { y = cursor; cursor += h + GY; }
      else {
        const next = new Set([...trail, n.id]);
        list.forEach(c => { own.push(...place(c, x + w + GX, next)); edges.push([n.id, c.id]); });
        const mid = c => { const p = pos.get(c.id); return p.y + p.h / 2; };
        y = (mid(list[0]) + mid(list[list.length - 1])) / 2 - h / 2;
        if (y < top) { const dy = top - y; own.slice(1).forEach(id => { pos.get(id).y += dy; }); cursor += dy; y = top; }
        cursor = Math.max(cursor, y + h + GY);
      }
      pos.set(n.id, { x, y, w, h }); maxX = Math.max(maxX, x + w); return own;
    };
    roots.forEach(r => { place(r, 0, new Set()); cursor += 18; });
    return { pos, edges, width: maxX, height: Math.max(0, cursor - GY - 18) };
  }

  /* ───────── 最初のひな形（ボタンを押した時だけ入る・id 固定なので二重に入らない） ─────────
   * このファイルは公開の置き場に載る。会社の目標の数字はここに書かず、画面から入れる（S.goalNodes＝非公開のデータ）。 */
  const TEMPLATE = [
    { id: 'gb_sales', kind: 'kgi', title: '会社の売上（月）', unit: '円', measure: 'month', source: 'sales', biz: 'all', target: null, start: '2026-12-01', end: '2027-12-31', order: 1 },
    { id: 'gb_sales_deliv', kind: 'kpi', parentId: 'gb_sales', title: '納品本数（月）', unit: '本', measure: 'month', source: 'delivered', biz: 'all', target: null, start: '2026-12-01', end: '2027-12-31', order: 1 },
  ];

  const logic = { dayNum, dayStr, monthStart, monthEnd, weekStart, parseNum, fmt, parseCheckpoints, buildIndex, planAt, planDay, monthTarget, recordState, current, evaluate, breakdownGap, bottleneck, sortRoots, nextMoves, alerts, layoutMap, esc, TEMPLATE, STATUS };

  /* ───────── アプリとのつなぎ ───────── */
  const nodes = () => { if (!Array.isArray(S.goalNodes)) S.goalNodes = []; return S.goalNodes; };
  const find = id => nodes().find(n => n && n.id === id && !n.deleted) || null;
  const todayNum = () => dayNum(today());
  function commit(msg) { save(); render(); if (msg) toast(msg); }

  function makeCtx() {
    let sales = null, units = null;
    const cache = new Map();
    const ready = () => typeof _ownerFinanceLedgersReady === 'function' && _ownerFinanceLedgersReady() && _teamCloudLoaded;
    // 「利益」タブと同じ拾い方（完了、または入金予定日が入っている案件。キャンセル・支払い不要は除く）
    const salesRows = () => { if (sales) return sales; LEGACY_FINANCE_CORRECTION_WARNINGS = []; sales = (S.jobs || []).map(_withOwnerJobFinance).filter(j => !j.deleted && j.status !== 'キャンセル' && !j.paymentNotRequired && jobMainIn(j) > 0).flatMap(j => {
      const rows = _profitSubcaseRows(j), use = j.status === '完了' || rows.some(r => r.paymentDate), biz = jobBiz(j);
      return use ? rows.map(r => ({ biz, in: r.inAmount, out: r.outAmount, d: dayNum(r.paymentDate), paid: dayNum(r.index >= 0 ? j.subtasks[r.index]?.paidAt : isJobPaid(j) ? (j.paidAt || (j.subtasks || []).map(x => x.paidAt).filter(Boolean).sort().pop()) : '') })) : [];
    }); return sales; };
    const unitRows = () => units || (units = global.EditflowOwnerPerformance.logic.completedWorkUnits(global.EditflowOwnerPerformance.logic.normalizeWorkUnits(PORTAL_JOBS, S.jobs, SELF_WID)).map(u => ({ biz: u.category === 'dispatch' ? 'haken' : 'edit', d: dayNum(u.completedDeliveryDate) })));
    return {
      today: todayNum(),
      auto(source, biz, from, to) {
        const key = `${source}|${biz}|${from}|${to}`; if (cache.has(key)) return cache.get(key);
        let v = null; const inside = d => d != null && d >= from && d <= to, mine = r => biz === 'all' || r.biz === biz;
        try {
          if (source === 'delivered') { if (_teamCloudLoaded && _ownerPerformanceSourcesReady()) v = unitRows().filter(r => mine(r) && inside(r.d)).length; }
          else if (ready() && salesRows() && !LEGACY_FINANCE_CORRECTION_WARNINGS.length) v = salesRows().filter(r => mine(r) && inside(source === 'paid' ? r.paid : r.d)).reduce((a, r) => a + (source === 'profit' ? r.in - r.out : r.in), 0);
        } catch (e) { console.error('goal board auto value:', e); v = null; }
        cache.set(key, v); return v;
      },
    };
  }

  /* ───────── 画面の状態（端末ごと） ───────── */
  const LS = 'ef_goal_board';
  const ui = { tab: 'today', focus: 'all', zoom: 'month', collapsed: new Set(), ganttX: null, mapX: 0, mapY: 0, undo: null, chartAll: false, week: null };
  try { const o = JSON.parse(global.localStorage?.getItem(LS) || 'null'); if (o) { ui.tab = o.tab || ui.tab; ui.focus = o.focus || ui.focus; ui.zoom = o.zoom || ui.zoom; ui.collapsed = new Set(o.collapsed || []); } } catch (_) {}
  const keep = () => { try { global.localStorage?.setItem(LS, JSON.stringify({ tab: ui.tab, focus: ui.focus, zoom: ui.zoom, collapsed: [...ui.collapsed] })); } catch (_) {} };

  const TABS = [['today', '今日', '<path d="M4 13l4 4L20 5"></path><path d="M20 12v7H4V5h9"></path>'], ['map', 'KPIマップ', '<rect x="3" y="9" width="6" height="6" rx="1"></rect><rect x="15" y="3" width="6" height="6" rx="1"></rect><rect x="15" y="15" width="6" height="6" rx="1"></rect><path d="M9 12h3M12 6h3M12 18h3M12 6v12"></path>'], ['gantt', 'ガント', '<path d="M4 4v16h16"></path><path d="M8 7h7M10 12h8M8 17h5"></path>'], ['review', '振り返り', '<path d="M5 4h14v16H5z"></path><path d="M8 9h8M8 13h8M8 17h4"></path>']];
  const icon = d => `<svg class="ref-tab-icon" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const chip = s => `<span class="gb-chip gb-s-${s}"><i aria-hidden="true">${STATUS[s].g}</i>${STATUS[s].l}</span>`;
  const bar = (ev, s) => `<span class="gb-bar gb-s-${s || ev.status}"><span style="width:${ev.kind === 'action' ? ev.pct : ev.barPct}%"></span>${ev.tickPct != null ? `<i style="left:${ev.tickPct}%" title="今日の計画の位置"></i>` : ''}</span>`;

  function frame() {
    const ctx = makeCtx(), ix = buildIndex(nodes()), evs = new Map(ix.live.map(n => [n.id, evaluate(n, ix, ctx)]));
    ix.roots = sortRoots(ix.roots, evs);
    if (ui.focus !== 'all' && !ix.roots.some(r => r.id === ui.focus)) ui.focus = 'all';
    const roots = ui.focus === 'all' ? ix.roots : ix.roots.filter(r => r.id === ui.focus);
    const scope = new Set(roots.flatMap(r => [r.id, ...ix.descendants(r.id).map(n => n.id)]));
    return { ctx, ix, evs, roots, scope };
  }
  const isManual = n => n.kind !== 'action' && !AUTO.has(n.source) && !CALC.has(n.source);
  const dueRecords = f => f.ix.live.filter(n => isManual(n) && f.scope.has(n.id) && num(n.target) != null && !(dayNum(n.start) > f.ctx.today)).filter(n => recordState(n, f.ctx.today).due);

  function renderPage() {
    if (typeof _isOwner === 'function' && !_isOwner()) return '<div class="empty"><div class="empty-title">オーナー専用ページです</div></div>';
    if (!_teamCloudLoaded) return '<div class="empty"><div class="empty-title">読み込み中です</div></div>';
    if (!TABS.some(t => t[0] === ui.tab)) ui.tab = 'today';
    const f = frame(), tab = TABS.find(t => t[0] === ui.tab), due = dueRecords(f).length;
    const nav = `<nav class="ref-global-tabs" aria-label="目標管理ページ"><div class="ref-primary-tabs">${TABS.map(([k, l, d]) => `<button type="button" aria-label="${l}" ${ui.tab === k ? 'aria-current="page"' : ''} data-gb="tab" data-v="${k}">${icon(d)}<span class="ref-tab-label" aria-hidden="true">${l}</span></button>`).join('')}</div></nav>`;
    const empty = !f.ix.live.length;
    const focus = f.ix.roots.length > 1 ? `<div class="gb-focus" role="group" aria-label="見る目標">${[['all', 'すべて'], ...f.ix.roots.map(r => [r.id, r.title])].map(([k, l]) => `<button type="button" aria-pressed="${ui.focus === k}" data-gb="focus" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>` : '';
    const hand = isByHand(f.ix.roots), sorter = ui.tab === 'today' && ui.focus === 'all' && f.ix.roots.filter(r => r.kind !== 'action').length > 1 ? `<div class="gb-seg gb-sort" role="group" aria-label="並び">${[['date', '日付順'], ['hand', '手動']].map(([k, l]) => `<button type="button" aria-pressed="${(k === 'hand') === hand}" data-gb="sort" data-v="${k}">${l}</button>`).join('')}</div>` : '';
    const body = empty ? emptyView() : ui.tab === 'map' ? mapView(f) : ui.tab === 'gantt' ? ganttView(f) : ui.tab === 'review' ? reviewView(f) : todayView(f);
    if (typeof queueMicrotask === 'function') queueMicrotask(afterRender);
    return `<div id="goal-board" class="ref-owner-page"><section class="ref-workspace ref-renderer-workspace" aria-label="目標管理">${nav}<main class="ref-renderer-main"><div class="ref-renderer-heading"><div><small>経営 › 目標管理</small><h2>${tab[1]}</h2></div><div class="ref-renderer-actions">${empty ? '' : `<button class="btn btn-g" data-gb="checkin">数字を記録${due ? `<b class="gb-count">${due}</b>` : ''}</button><button class="btn btn-p" data-gb="add">＋ 追加</button>`}</div></div>${empty ? '' : sorter ? `<div class="gb-top">${focus}${sorter}</div>` : focus}${body}</main></section></div>`;
  }

  function emptyView() {
    return `<div class="gb-empty"><h3>目標がまだありません</h3><p>売上と納品本数は案件の台帳から自動で入ります。目標の数字はあとで決められます。</p>
      <div><button class="btn btn-p" data-gb="template">売上と納品本数から始める</button><button class="btn btn-g" data-gb="add" data-kind="kgi">自分で作る</button></div></div>`;
  }

  /* ── 今日 ── */
  function kgiCard(n, f) {
    const ev = f.evs.get(n.id), bn = bottleneck(n, f.ix, f.evs), nx = ev.next, u = n.unit, facts = [];
    if (nx && nx.d != null) facts.push([n.measure === 'month' ? `${new Date(nx.d * DAY).getUTCMonth() + 1}月の${nx.est ? '目安' : '目標'}` : nx.final ? `最終 ${mdy(nx.d, f.ctx.today)}` : `次の関門 ${mdy(nx.d, f.ctx.today)}`, fmt(nx.v, u, true)]);
    if (ev.forecast != null && ev.status !== 'done' && !BOOKED.has(n.source)) facts.push(['このままだと', fmt(Math.round(ev.forecast), u, true)]);
    if (ev.need) { const p = ev.need.perDay; facts.push(p == null ? ['あと', fmt(ev.need.gap, u, true)] : p >= 1 || u === '円' ? ['1日に必要', `+${fmt(Math.ceil(p), u, true)}`] : p * 7 >= 1 ? ['1週間に必要', `+${fmt(Math.ceil(p * 7), u, true)}`] : ['あと', fmt(ev.need.gap, u, true)]); }
    if (nx && !nx.final) facts.push([`最終 ${mdy(ev.end, f.ctx.today)}`, fmt(ev.target, u, true)]);
    return `<article class="gb-kgi" data-gb-card="${n.id}"><header>${f.grab ? `<span class="gb-grab" role="button" tabindex="0" data-gb-grab="${n.id}" aria-label="${esc(n.title)}を並び替える（矢印キーでも動く）" title="つまんで動かす"><svg viewBox="0 0 12 18" aria-hidden="true"><path d="M3 3h.01M9 3h.01M3 9h.01M9 9h.01M3 15h.01M9 15h.01"></path></svg></span>` : ''}<button type="button" data-gb="open" data-id="${n.id}">${esc(n.title)}</button>${chip(ev.status)}</header>
      <div class="gb-now"><strong>${fmt(ev.value, u)}</strong>${nx && nx.v != null ? `<span>／ ${nx.est ? '目安 ' : ''}${fmt(nx.v, u, true)}</span>` : ''}</div>
      ${ev.target == null ? `<button type="button" class="gb-link" data-gb="edit" data-id="${n.id}">目標の数字を決める</button>` : bar(ev)}
      ${facts.length ? `<dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
      ${bn ? `<button type="button" class="gb-bn" data-gb="open" data-id="${bn.id}"><b>詰まり</b>${esc(bn.title)}<em>計画の ${Math.round((f.evs.get(bn.id).ratio || 0) * 100)}%</em></button>` : ''}</article>`;
  }
  function todayView(f) {
    const kgis = f.roots.filter(n => n.kind !== 'action'), moves = nextMoves(f.ix, f.evs, f.ctx, f.scope), al = alerts(f.ix, f.evs, f.scope), top = moves.slice(0, 3);
    const done = f.ix.live.filter(n => n.kind === 'action' && n.done && f.scope.has(n.id) && dayNum(n.doneAt) >= weekStart(f.ctx.today)).length;
    f.grab = kgis.length > 1 && ui.focus === 'all' && isByHand(f.ix.roots);
    return `<div class="gb-kgis">${kgis.map(n => kgiCard(n, f)).join('')}</div>
      <div class="gb-two"><section class="gb-panel"><header><h3>今週の一手</h3>${done ? `<span>今週 ${done}件 完了</span>` : ''}<button type="button" class="gb-help" aria-label="選び方" title="遅れている KPI に効く・効果が大きい・手間が小さい・期限が近い順に3つ。星を付けると先頭に固定。">？</button></header>
        ${top.length ? `<ol class="gb-moves">${top.map(({ node: n, ev, why }) => `<li><button type="button" class="gb-check" data-gb="done" data-id="${n.id}" aria-label="${esc(n.title)}を完了にする"></button><button type="button" class="gb-move" data-gb="edit" data-id="${n.id}"><b>${esc(n.title)}</b><span>${esc([why, n.whenWhere].filter(Boolean).join('・'))}</span></button>${ev.end != null ? `<time class="${ev.daysLeft < 0 ? 'late' : ''}">${md(ev.end)}</time>` : ''}<button type="button" class="gb-star" aria-pressed="${!!n.pinned}" aria-label="先頭に固定" data-gb="pin" data-id="${n.id}">${n.pinned ? '★' : '☆'}</button></li>`).join('')}</ol>${moves.length > 3 ? `<button type="button" class="gb-link" data-gb="tab" data-v="gantt">ほか ${moves.length - 3}件をガントで見る</button>` : ''}` : `<p class="gb-none">今週動く施策がありません</p><button class="btn btn-g btn-sm" data-gb="add" data-kind="action">＋ 施策を足す</button>`}</section>
      <section class="gb-panel"><header><h3>要注意</h3></header>${al.length ? `<ul class="gb-alerts">${al.slice(0, 5).map(a => `<li><button type="button" data-gb="open" data-id="${a.id}"><b>${esc(a.t)}</b><span>${esc(a.why)}</span></button>${a.act === 'addAction' ? `<button type="button" class="btn btn-g btn-sm" data-gb="add" data-kind="action" data-parent="${a.id}">＋ 施策</button>` : ''}</li>`).join('')}</ul>${al.length > 5 ? `<p class="gb-none">ほか ${al.length - 5}件</p>` : ''}` : '<p class="gb-none">今はありません</p>'}</section></div>`;
  }

  /* ── KPIマップ ── */
  function mapCard(n, f, hot) {
    const ev = f.evs.get(n.id), kids = f.ix.children(n.id), shut = ui.collapsed.has(n.id), bg = breakdownGap(n, f.ix);
    const inner = n.kind === 'action'
      ? `<span class="gb-mt">${esc(n.title)}</span><span class="gb-ms">${chip(ev.status)}${ev.end != null ? `<small>${md(ev.end)}まで</small>` : ''}</span>`
      : `<span class="gb-mt">${esc(n.title)}</span><span class="gb-mv"><b>${fmt(ev.value, n.unit, true)}</b>${ev.next && ev.next.v != null ? ` ／ ${ev.next.est ? '目安 ' : ''}${fmt(ev.next.v, n.unit, true)}` : ''}</span>${bar(ev)}<span class="gb-ms">${chip(ev.status)}${bg && bg.diff > 0 ? `<small class="warn">内訳 −${fmt(bg.diff, n.unit, true)}</small>` : ev.next && ev.next.d != null && ev.target != null ? `<small>${md(ev.next.d)}まで</small>` : ''}</span>`;
    return `<button type="button" class="gb-mbody" data-gb="${n.kind === 'action' ? 'edit' : 'open'}" data-id="${n.id}">${inner}</button>${hot ? '<span class="gb-hot">詰まり</span>' : ''}
      ${n.kind !== 'action' ? `<button type="button" class="gb-plus" data-gb="add" data-parent="${n.id}" aria-label="${esc(n.title)}の下に足す">＋</button>` : ''}
      ${kids.length ? `<button type="button" class="gb-fold" data-gb="fold" data-id="${n.id}" aria-expanded="${!shut}" aria-label="${shut ? '開く' : 'たたむ'}">${shut ? kids.length : n.source === 'mul' ? '×' : n.source === 'sum' ? '＋' : '−'}</button>` : ''}`;
  }
  function mapView(f) {
    const L = layoutMap(f.roots, f.ix.children, ui.collapsed), hot = new Set(), path = new Set();
    f.roots.forEach(r => { const b = bottleneck(r, f.ix, f.evs); if (!b) return; hot.add(b.id); let x = b; const s = new Set(); while (x && x.id !== r.id && !s.has(x.id)) { s.add(x.id); path.add(x.id); x = f.ix.by.get(x.parentId); } });
    const pad = 12, edge = ([a, b]) => { const p = L.pos.get(a), c = L.pos.get(b), x1 = p.x + p.w + pad, y1 = p.y + p.h / 2 + pad, x2 = c.x + pad, y2 = c.y + c.h / 2 + pad, m = (x1 + x2) / 2; return `<path class="${path.has(b) ? 'hot' : ''}" d="M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}"></path>`; };
    const order = L.edges.slice().sort((a, b) => path.has(a[1]) - path.has(b[1]));
    const tree = (n, depth, seen) => seen.has(n.id) ? '' : `<li style="--d:${depth}"><div class="gb-mnode gb-k-${n.kind}">${mapCard(n, f, hot.has(n.id))}</div></li>${ui.collapsed.has(n.id) ? '' : f.ix.children(n.id).map(c => tree(c, depth + 1, new Set([...seen, n.id]))).join('')}`;
    return `<div class="gb-map" data-gb-scroll="map"><div class="gb-canvas" style="width:${L.width + pad * 2 + 16}px;height:${L.height + pad * 2}px"><svg width="${L.width + pad * 2}" height="${L.height + pad * 2}" aria-hidden="true">${order.map(edge).join('')}</svg>${[...L.pos].map(([id, p]) => { const n = f.ix.by.get(id); return `<div class="gb-mnode gb-k-${n.kind}" style="left:${p.x + pad}px;top:${p.y + pad}px;width:${p.w}px;height:${p.h}px">${mapCard(n, f, hot.has(id))}</div>`; }).join('')}</div></div>
      <ul class="gb-tree">${f.roots.map(r => tree(r, 0, new Set())).join('')}</ul>`;
  }

  /* ── ガント ── */
  const ZOOM = { week: ['週', 16], month: ['月', 6], year: ['年', 2.4] };
  const ROW = 42;
  function ganttRange(rows, today) {
    const ds = rows.flatMap(n => [dayNum(n.start), dayNum(n.end)]).filter(d => d != null);
    const a = monthStart(Math.min(today - 14, ...ds)), b = monthEnd(Math.max(today + 60, ...ds));
    return { from: Math.max(a, monthStart(today - 550)), to: Math.min(b, monthEnd(today + 1100)) };
  }
  function ganttView(f) {
    if (!ZOOM[ui.zoom]) ui.zoom = 'month';
    const px = ZOOM[ui.zoom][1], rows = [], go = (n, depth, seen) => { if (seen.has(n.id)) return; rows.push({ n, depth }); if (!ui.collapsed.has(n.id)) f.ix.children(n.id).forEach(c => go(c, depth + 1, new Set([...seen, n.id]))); };
    f.roots.forEach(r => go(r, 0, new Set()));
    const R = ganttRange(rows.map(r => r.n), f.ctx.today), W = (R.to - R.from + 1) * px, X = d => (d - R.from) * px, months = [], weeks = [];
    for (let m = R.from; m <= R.to; m = addMonths(m, 1)) { const d = new Date(m * DAY); months.push(`<span style="left:${X(m)}px;width:${(monthEnd(m) - m + 1) * px}px">${d.getUTCMonth() === 0 || m === R.from ? `${d.getUTCFullYear()}年` : ''}${d.getUTCMonth() + 1}月</span>`); }
    if (ui.zoom === 'week') for (let d = weekStart(R.from) + 7; d <= R.to; d += 7) weeks.push(`<i style="left:${X(d)}px">${md(d)}</i>`);
    const lines = []; for (let m = R.from; m <= R.to; m = addMonths(m, 1)) lines.push(`<i style="left:${X(m)}px"></i>`);
    const barOf = n => {
      const ev = f.evs.get(n.id), s = dayNum(n.start), e = dayNum(n.end);
      if (s == null || e == null) return `<button type="button" class="gb-nodate" data-gb="edit" data-id="${n.id}" style="left:${X(f.ctx.today) + 8}px">日付を入れる</button>`;
      const l = X(Math.max(s, R.from)), w = Math.max(px, (Math.min(e, R.to) - Math.max(s, R.from) + 1) * px), span = `${md(s)}〜${md(e)}`;
      const pd = n.kind !== 'action' && n.measure !== 'month' && ev.value != null ? planDay(n, ev.value) : null, gt = `${esc(n.title)} ${span}${pd != null ? `（計画の ${md(Math.floor(pd))} の位置）` : ''}`;
      if (n.kind !== 'action') return `<button type="button" class="gb-g gb-g-${n.kind} gb-s-${ev.status}" data-gb="open" data-id="${n.id}" style="left:${l}px;width:${w}px" title="${gt}" aria-label="${gt}">${pd != null ? `<span style="width:${clamp(X(pd) - l, 0, w)}px"></span>` : ''}</button>${(n.checkpoints || []).map(c => ({ d: dayNum(c.d), v: c.v })).filter(c => c.d != null && c.d >= R.from && c.d <= R.to).map(c => `<i class="gb-dia${ev.value != null && ev.value >= c.v ? ' ok' : ''}" style="left:${X(c.d) + px / 2}px" title="${md(c.d)}：${fmt(c.v, n.unit, true)}"></i>`).join('')}<i class="gb-dia end" style="left:${X(Math.min(e, R.to)) + px}px" title="${md(e)}：${fmt(num(n.target), n.unit, true)}"></i>`;
      const over = ev.status === 'late' ? `<i class="gb-over" style="left:${X(e + 1)}px;width:${Math.max(0, f.ctx.today - e) * px}px"></i>` : '';
      return `${over}<div class="gb-g gb-g-action gb-s-${ev.status}" role="button" tabindex="0" data-gb-bar="${n.id}" style="left:${l}px;width:${w}px" title="${esc(n.title)} ${span}" aria-label="${esc(n.title)} ${span} 進み${ev.pct}%"><span style="width:${ev.pct}%"></span>${w >= [...n.title].length * 11.5 + 18 ? `<em>${esc(n.title)}</em>` : ''}<b data-edge="l"></b><b data-edge="r"></b></div>`;
    };
    const at = new Map(rows.map((r, i) => [r.n.id, i]));
    const deps = rows.filter(r => r.n.dependsOn && at.has(r.n.dependsOn)).map(({ n }) => { const d = f.ix.by.get(n.dependsOn), de = dayNum(d.end), s = dayNum(n.start); if (de == null || s == null) return ''; const x1 = X(de + 1), y1 = at.get(d.id) * ROW + ROW / 2, x2 = X(s), y2 = at.get(n.id) * ROW + ROW / 2, bad = s <= de && !d.done, mx = Math.max(x1 + 8, x2 - 8); return `<path class="${bad ? 'bad' : ''}" d="${x2 >= x1 + 12 ? `M${x1} ${y1}H${mx}V${y2}H${x2 - 2}` : `M${x1} ${y1}h8V${(y1 + y2) / 2}H${x2 - 10}V${y2}H${x2 - 2}`}" marker-end="url(#gb-arrow${bad ? '-bad' : ''})"></path>`; }).join('');
    const none = !rows.some(r => r.n.kind === 'action');
    return `<div class="gb-gtool"><div class="gb-seg" role="group" aria-label="表示の幅">${Object.entries(ZOOM).map(([k, [l]]) => `<button type="button" aria-pressed="${ui.zoom === k}" data-gb="zoom" data-v="${k}">${l}</button>`).join('')}</div><button type="button" class="btn btn-g btn-sm" data-gb="gotoday">今日へ</button>${ui.undo ? '<button type="button" class="btn btn-g btn-sm" data-gb="undo">元に戻す</button>' : ''}<span>${none ? '施策を足すと、ここに帯が並びます' : '帯をつかむと日付を動かせます'}</span></div>
      <div class="gb-gantt" data-gb-scroll="gantt" data-from="${R.from}" data-px="${px}" data-today="${X(f.ctx.today)}"><div class="gb-ginner" style="--w:${W}px"><div class="gb-ghead"><div class="gb-gl">目標・施策</div><div class="gb-gt">${months.join('')}${weeks.join('')}</div></div>
      <div class="gb-gbody">${rows.map(({ n, depth }) => { const ev = f.evs.get(n.id), kids = f.ix.children(n.id).length; return `<div class="gb-grow gb-k-${n.kind}"><div class="gb-gl" style="--d:${Math.min(depth, 4)}">${kids ? `<button type="button" class="gb-tw" data-gb="fold" data-id="${n.id}" aria-expanded="${!ui.collapsed.has(n.id)}" aria-label="${ui.collapsed.has(n.id) ? '開く' : 'たたむ'}">${ui.collapsed.has(n.id) ? '▸' : '▾'}</button>` : '<span class="gb-tw"></span>'}<button type="button" class="gb-gn" data-gb="${n.kind === 'action' ? 'edit' : 'open'}" data-id="${n.id}">${esc(n.title)}</button><i class="gb-dot gb-s-${ev.status}" title="${STATUS[ev.status].l}">${STATUS[ev.status].g}</i></div><div class="gb-gt">${barOf(n)}</div></div>`; }).join('')}
      <div class="gb-under"><div class="gb-lines">${lines.join('')}</div><i class="gb-today" style="left:${X(f.ctx.today) + px / 2}px"><b>今日</b></i><svg width="${W}" height="${rows.length * ROW}" aria-hidden="true"><defs><marker id="gb-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 6 3 0 6z"></path></marker><marker id="gb-arrow-bad" class="bad" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 6 3 0 6z"></path></marker></defs>${deps}</svg></div></div></div></div>`;
  }

  /* ── 振り返り ── */
  const reviews = () => nodes().filter(n => n && !n.deleted && n.kind === 'review').sort((a, b) => text(b.week).localeCompare(text(a.week)));
  function reviewView(f) {
    const t = f.ctx.today; if (ui.week == null) ui.week = weekStart(t) - (weekStart(t) === t ? 7 : 0);   // 日曜に開いたら、終わったばかりの週
    const w = ui.week, r = reviews().find(x => x.week === dayStr(w)), done = f.ix.live.filter(n => n.kind === 'action' && n.done && dayNum(n.doneAt) >= w && dayNum(n.doneAt) <= w + 6);
    const kgis = f.ix.roots.filter(n => n.kind !== 'action'), hist = reviews().slice(0, 8), cols = hist.slice().reverse();
    const line = (k, v) => v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '';
    return `<div class="gb-two gb-rev"><section class="gb-panel"><header><button type="button" class="gb-wk" data-gb="week" data-v="-7" aria-label="前の週">‹</button><h3>${md(w)}〜${md(w + 6)}</h3><button type="button" class="gb-wk" data-gb="week" data-v="7" aria-label="次の週" ${w >= weekStart(t) ? 'disabled' : ''}>›</button></header>
      <dl class="gb-rv">${line('完了', done.map(n => n.title).join('、'))}${r ? line('うまくいった', r.good) + line('詰まった', r.stuck) + line('次の1つ', r.next) : ''}</dl>
      ${r ? '' : '<p class="gb-none">この週の振り返りはまだです</p>'}<button class="btn ${r ? 'btn-g' : 'btn-p'}" data-gb="writeReview">${r ? '直す' : '振り返りを書く'}</button></section>
      <section class="gb-panel"><header><h3>週ごとの状態</h3></header>${cols.length ? `<div class="gb-hist"><table><thead><tr><th></th>${cols.map(c => `<th>${md(dayNum(c.week))}</th>`).join('')}</tr></thead><tbody>${kgis.map(k => `<tr><th>${esc(k.title)}</th>${cols.map(c => { const s = (c.snap || []).find(x => x.id === k.id); return `<td>${s ? `<i class="gb-dot gb-s-${STATUS[s.s] ? s.s : 'norecord'}" title="${STATUS[s.s]?.l || ''}">${STATUS[s.s]?.g || '–'}</i>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
      <ul class="gb-revs">${hist.map(x => `<li><b>${md(dayNum(x.week))}の週</b>${x.good ? `<p><span>○</span>${esc(x.good)}</p>` : ''}${x.stuck ? `<p><span>△</span>${esc(x.stuck)}</p>` : ''}${x.next ? `<p><span>→</span>${esc(x.next)}</p>` : ''}</li>`).join('')}</ul>` : '<p class="gb-none">最初の振り返りを保存すると、ここに並びます</p>'}</section></div>`;
  }

  /* ── グラフ（詳細の中） ── */
  function chart(n, f) {
    const ev = f.evs.get(n.id), W = 600, H = 210, L = 56, Rr = 16, T = 14, B = 26, iw = W - L - Rr, ih = H - T - B, t = f.ctx.today, nice = m => { const p = 10 ** Math.floor(Math.log10(m || 1)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(v => v >= m) || m; };
    const frameSvg = (max, inner, xl, pts) => { const y = v => T + ih - v / max * ih; return `<div class="gb-chart" data-gb-chart="${esc(JSON.stringify(pts))}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(n.title)}の推移">${[0, 0.5, 1].map(k => `<line class="grid" x1="${L}" x2="${W - Rr}" y1="${y(max * k)}" y2="${y(max * k)}"></line><text x="${L - 6}" y="${y(max * k) + 4}" text-anchor="end">${fmt(max * k, '', true)}</text>`).join('')}${inner(y)}${xl}<line class="cur" y1="${T}" y2="${T + ih}" x1="0" x2="0"></line></svg><div class="gb-tip" hidden></div></div>`; };
    if (n.measure === 'month') {
      const day = refDay(n, t), ms = []; for (let i = -5; i <= 0; i += 1) ms.push(addMonths(day, i));
      const logs = sortedLogs(n), rows = ms.map(m => { const v = AUTO.has(n.source) ? f.ctx.auto(n.source, n.biz || 'all', m, monthEnd(m)) : CALC.has(n.source) ? (m === monthStart(day) ? ev.value : null) : (logs.filter(l => monthStart(l.d) === m).pop() || {}).v ?? null; return { m, v, g: num(n.target) == null || (dayNum(n.start) != null && monthEnd(m) < dayNum(n.start)) ? null : monthTarget(n, m) }; });
      if (rows.every(r => r.v == null)) return '';
      const max = nice(Math.max(1, ...rows.map(r => r.v || 0), ...rows.map(r => r.g || 0))), step = iw / rows.length, bw = Math.min(24, step * 0.5), xc = i => L + step * (i + 0.5);
      const pts = rows.map((r, i) => ({ x: xc(i), t: `${new Date(r.m * DAY).getUTCMonth() + 1}月`, a: fmt(r.v, n.unit), p: r.g == null ? '' : fmt(Math.round(r.g), n.unit) }));
      return frameSvg(max, y => rows.map((r, i) => `${r.v ? `<path class="col" d="M${xc(i) - bw / 2} ${y(0)}V${Math.min(y(0), y(r.v) + 4)}q0 -4 4 -4h${bw - 8}q4 0 4 4V${y(0)}z"></path>` : ''}${r.g != null ? `<line class="goal" x1="${xc(i) - step * 0.42}" x2="${xc(i) + step * 0.42}" y1="${y(r.g)}" y2="${y(r.g)}"></line>` : ''}`).join(''), rows.map((r, i) => `<text x="${xc(i)}" y="${H - 8}" text-anchor="middle">${pts[i].t}</text>`).join(''), pts) + legend(rows.some(r => r.g != null) ? ['col:実績', isRamp(n) ? 'goal:目安' : 'goal:目標'] : ['col:実績']);
    }
    const s = dayNum(n.start), e = dayNum(n.end); if (s == null || e == null) return '';
    const end = ui.chartAll || !ev.next ? e : clamp(ev.next.d, s + 14, e);
    let act = AUTO.has(n.source) ? [] : CALC.has(n.source) ? [] : sortedLogs(n);
    if (AUTO.has(n.source)) for (let d = s; d <= Math.min(t, e); d += Math.max(1, Math.ceil((Math.min(t, e) - s) / 24))) { const v = f.ctx.auto(n.source, n.biz || 'all', s, d); if (v != null) act.push({ d, v }); }
    act = act.filter(p => p.d >= s && p.d <= end);
    const plan = planPoints(n).filter(p => p.d <= end); if (plan.length && plan[plan.length - 1].d < end) plan.push({ d: end, v: planAt(n, end) });
    if (!act.length && !plan.length) return '';
    const last = act[act.length - 1], fc = last && ev.forecast != null && ev.next && ev.next.d <= end && ev.next.d > last.d && ev.status !== 'done' ? { d: ev.next.d, v: ev.forecast } : null;
    const max = nice(Math.max(1, ...plan.map(p => p.v), ...act.map(p => p.v), fc ? fc.v : 0)), x = d => L + (d - s) / Math.max(1, end - s) * iw, path = (ps, y) => ps.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
    const pts = act.map(p => ({ x: x(p.d), t: md(p.d), a: fmt(p.v, n.unit), p: num(n.target) == null ? '' : fmt(Math.round(planAt(n, p.d)), n.unit) }));
    return frameSvg(max, y => `${plan.length ? `<path class="plan" d="${path(plan, y)}"></path>` : ''}${fc ? `<path class="fc" d="${path([last, fc], y)}"></path>` : ''}${act.length > 1 ? `<path class="act" d="${path(act, y)}"></path>` : ''}${last ? `<circle cx="${x(last.d)}" cy="${y(last.v)}" r="4.5"></circle>` : ''}`, `<text x="${L}" y="${H - 8}">${md(s)}</text><text x="${W - Rr}" y="${H - 8}" text-anchor="end">${mdy(end, t)}</text>`, pts)
      + legend([act.length ? 'act:実績' : '', plan.length ? 'plan:計画' : '', fc ? 'fc:このままの予測' : ''].filter(Boolean)) + ((n.checkpoints || []).length ? `<button type="button" class="gb-link" data-gb="chartAll" data-id="${n.id}">${ui.chartAll ? '次の関門までを見る' : '最終の目標まで見る'}</button>` : '');
  }
  const legend = list => `<div class="gb-legend">${list.map(x => { const [c, l] = x.split(':'); return `<span><i class="${c}"></i>${l}</span>`; }).join('')}</div>`;

  /* ───────── 窓（詳細・編集・記録） ───────── */
  function openReview() {
    const f = frame(), w = ui.week, r = reviews().find(x => x.week === dayStr(w)), kpis = f.ix.live.filter(n => n.kind !== 'action');
    const worst = kpis.filter(n => ['late', 'watch'].includes(f.evs.get(n.id).status)).sort((a, b) => (f.evs.get(a.id).ratio ?? 1) - (f.evs.get(b.id).ratio ?? 1))[0];
    openModalLg(`${mhead(`${md(w)}〜${md(w + 6)} の振り返り`)}<div class="gb-modal">
      <label class="gb-f"><span>うまくいった</span><textarea id="gb-r-good" rows="2">${esc(r?.good)}</textarea></label>
      <label class="gb-f"><span>詰まった</span><textarea id="gb-r-stuck" rows="2">${esc(r?.stuck)}</textarea></label>
      <label class="gb-f"><span>次の週にやる1つ</span><input id="gb-r-next" value="${esc(r?.next)}"></label>
      <label class="gb-f"><span>どれに効く？</span><select id="gb-r-parent">${kpis.map(n => `<option value="${n.id}" ${n.id === (r?.nextParent || worst?.id) ? 'selected' : ''}>${esc(n.title)}</option>`).join('')}</select></label>
      <label class="gb-ck"><input type="checkbox" id="gb-r-act" ${r?.nextId ? 'disabled' : 'checked'}>${r?.nextId ? '施策に追加済み' : '施策にも足す'}</label>
      <div class="gb-mfoot"><button class="btn btn-p" data-gb="saveReview">保存</button></div></div>`);
  }
  const mhead = t => `<div class="mhdr"><div class="mtitle">${t}</div><button type="button" class="mclose" onclick="closeModal()" aria-label="閉じる">✕</button></div>`;
  function openDetail(id) {
    const n = find(id); if (!n) return; if (n.kind === 'action') return openEdit(id);
    const f = frame(), ev = f.evs.get(id) || evaluate(n, f.ix, f.ctx), logs = sortedLogs(n).reverse(), nx = ev.next;
    openModalLg(`${mhead(esc(n.title))}<div class="gb-modal"><div class="gb-now"><strong>${fmt(ev.value, n.unit)}</strong>${nx && nx.v != null ? `<span>／ ${nx.est ? '目安 ' : ''}${fmt(nx.v, n.unit)}${nx.d != null ? `（${mdy(nx.d, f.ctx.today)}まで）` : ''}</span>` : ''}${chip(ev.status)}</div>${chart(n, f)}
      ${isManual(n) ? `<div class="gb-rec"><label class="gb-f"><span>${n.measure === 'month' ? '今月の合計' : '今の値'}</span><input id="gb-l-v" inputmode="decimal" placeholder="${ev.value == null ? '例：120' : fmt(ev.value, '')}"></label><label class="gb-f"><span>日付</span><input type="date" id="gb-l-d" value="${dayStr(f.ctx.today)}" max="${dayStr(f.ctx.today)}"></label><button class="btn btn-p" data-gb="log" data-id="${n.id}">記録</button></div>${logs.length ? `<details class="gb-logs"><summary>記録 ${logs.length}件</summary><table><tbody>${logs.map(l => `<tr><td>${dayStr(l.d)}</td><td>${fmt(l.v, n.unit)}</td><td><button type="button" class="gb-link" data-gb="delLog" data-id="${n.id}" data-v="${dayStr(l.d)}">消す</button></td></tr>`).join('')}</tbody></table></details>` : ''}` : `<p class="gb-src">${esc(SOURCES[n.source] || '')}${AUTO.has(n.source) ? `・${BIZ[n.biz || 'all']}から自動で計算` : ''}</p>`}
      ${ev.target != null && isRamp(n) && !(n.checkpoints || []).length ? '<p class="gb-src">途中の目標が無いので、目安は直線で引いています</p>' : ''}
      ${n.memo ? `<p class="gb-memo">${esc(n.memo)}</p>` : ''}
      <div class="gb-mfoot"><button class="btn btn-g" data-gb="add" data-kind="kpi" data-parent="${n.id}">＋ KPI</button><button class="btn btn-g" data-gb="add" data-kind="action" data-parent="${n.id}">＋ 施策</button><button class="btn btn-g" data-gb="edit" data-id="${n.id}">編集</button></div></div>`);
  }
  const opts = (map, cur) => Object.entries(map).map(([k, l]) => `<option value="${esc(k)}" ${String(cur ?? '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const field = (id, label, inner) => `<label class="gb-f" id="gb-w-${id}"><span>${label}</span>${inner}</label>`;

  function openEdit(id, preset = {}) {
    const n = id ? find(id) : null; if (id && !n) return;
    const ix = buildIndex(nodes()), t = todayNum(), parent = ix.by.get(n ? n.parentId : preset.parentId), kind = n?.kind || preset.kind || (parent ? 'kpi' : ix.roots.length ? 'kpi' : 'kgi');
    const bad = n ? new Set([n.id, ...ix.descendants(n.id).map(x => x.id)]) : new Set(), v = { start: parent?.start && kind !== 'action' ? parent.start : dayStr(t), end: kind === 'action' ? dayStr(t + 6) : parent?.end || `${new Date(t * DAY).getUTCFullYear() + (new Date(t * DAY).getUTCMonth() > 8 ? 1 : 0)}-12-31`, unit: parent?.unit || '円', source: '', measure: 'level', biz: 'all', impact: 2, effort: 2, owner: '会長', ...(n || {}) };
    const parents = ix.live.filter(x => x.kind !== 'action' && !bad.has(x.id)), actions = ix.live.filter(x => x.kind === 'action' && !bad.has(x.id));
    const kinds = { kgi: '目標', kpi: 'KPI', action: '施策' };
    openModalLg(`${mhead(n ? `${kinds[kind]}を編集` : '追加')}<div class="gb-modal" id="gb-form" data-id="${n ? n.id : ''}" data-kind="${kind}">
      ${n ? '' : `<div class="gb-seg gb-kind" role="group" aria-label="種類">${Object.entries(kinds).map(([k, l]) => `<button type="button" aria-pressed="${k === kind}" data-gb="kind" data-v="${k}">${l}</button>`).join('')}</div>`}
      ${field('title', '名前', `<input id="gb-e-title" value="${esc(v.title)}" placeholder="例：登録者 1万人" maxlength="80">`)}
      ${field('parent', 'どれに効く？', `<select id="gb-e-parent"><option value="">なし</option>${parents.map(p => `<option value="${p.id}" ${p.id === (n ? n.parentId : preset.parentId) ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select>`)}
      <div class="gb-f2 gb-only-goal">${field('source', '数字の取り方', `<select id="gb-e-source">${opts(SOURCES, v.source)}</select>`)}${field('biz', '事業', `<select id="gb-e-biz">${opts(BIZ, v.biz)}</select>`)}${field('measure', '測り方', `<select id="gb-e-measure">${opts({ level: '期限までに届く', month: '毎月の合計' }, v.measure)}</select>`)}</div>
      <div class="gb-f3 gb-only-goal">${field('target', '目標', `<input id="gb-e-target" inputmode="decimal" value="${n?.target ?? ''}" placeholder="例：1万">`)}${field('unit', '単位', `<input id="gb-e-unit" value="${esc(v.unit)}" list="gb-units" maxlength="8"><datalist id="gb-units"><option>円</option><option>人</option><option>回</option><option>本</option><option>件</option><option>%</option></datalist>`)}${field('sv', '始めの値', `<input id="gb-e-sv" inputmode="decimal" value="${n?.startValue ?? ''}" placeholder="0">`)}</div>
      <div class="gb-f2">${field('start', '始める日', `<input type="date" id="gb-e-start" value="${esc(v.start)}">`)}${field('end', '期限', `<input type="date" id="gb-e-end" value="${esc(v.end)}">`)}</div>
      <div class="gb-only-goal"><details ${(v.checkpoints || []).length ? 'open' : ''}><summary>途中の目標</summary><textarea id="gb-e-cp" rows="4" placeholder="2027-04-01 300&#10;2027-07-01 1000">${esc((v.checkpoints || []).map(c => `${c.d} ${c.v}`).join('\n'))}</textarea></details></div>
      <div class="gb-only-action"><div class="gb-f3">${field('impact', '効果', `<select id="gb-e-impact">${opts(LEVEL3, v.impact)}</select>`)}${field('effort', '手間', `<select id="gb-e-effort">${opts(LEVEL3, v.effort)}</select>`)}${field('owner', '担当', `<input id="gb-e-owner" value="${esc(v.owner)}" list="gb-owners" maxlength="20"><datalist id="gb-owners"><option>会長</option><option>AI</option><option>編集チーム</option></datalist>`)}</div>
      ${field('ww', 'いつ・どこで', `<input id="gb-e-ww" value="${esc(v.whenWhere)}" placeholder="例：毎朝9時・机で" maxlength="60">`)}
      <div class="gb-f2">${field('dep', '先に終える施策', `<select id="gb-e-dep"><option value="">なし</option>${actions.map(a => `<option value="${a.id}" ${a.id === v.dependsOn ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select>`)}${field('prog', '進み（%）', `<input type="number" id="gb-e-prog" min="0" max="100" step="5" value="${n ? clamp(num(n.progress) || 0, 0, 100) : 0}">`)}</div>
      ${n ? `<label class="gb-ck"><input type="checkbox" id="gb-e-done" ${n.done ? 'checked' : ''}>完了</label>` : ''}</div>
      ${field('memo', 'メモ', `<textarea id="gb-e-memo" rows="2">${esc(v.memo)}</textarea>`)}
      <p class="gb-err" id="gb-e-err" role="alert" hidden></p>
      <div class="gb-mfoot">${n ? `<button class="btn btn-red" data-gb="del" data-id="${n.id}">削除</button>` : ''}<button class="btn btn-p" data-gb="saveNode">保存</button></div></div>`);
    syncForm();
  }
  // 種類・取り方に合わせて、要らない欄を隠す
  function syncForm() {
    const form = document.getElementById('gb-form'); if (!form) return; const src = document.getElementById('gb-e-source')?.value || '', show = (id, on) => { const el = document.getElementById(`gb-w-${id}`); if (el) el.hidden = !on; };
    show('biz', AUTO.has(src)); show('parent', form.dataset.kind !== 'kgi');
    const ti = document.getElementById('gb-e-title'); if (ti) ti.placeholder = { kgi: '例：登録者 1万人', kpi: '例：週の投稿本数', action: '例：ショートを毎日1本 投稿' }[form.dataset.kind] || '';
  }
  const val = id => document.getElementById(id)?.value ?? '';
  function saveNode() {
    const form = document.getElementById('gb-form'); if (!form) return; const id = form.dataset.id, kind = form.dataset.kind, err = m => { const el = document.getElementById('gb-e-err'); el.textContent = m; el.hidden = false; };
    const title = text(val('gb-e-title')), start = val('gb-e-start'), end = val('gb-e-end'); if (!title) return err('名前を入れてください');
    if (start && end && start > end) return err('期限が始める日より前になっています');
    const data = { kind, title, start, end, parentId: kind === 'kgi' ? '' : val('gb-e-parent'), memo: text(val('gb-e-memo')) };
    if (kind === 'action') Object.assign(data, { impact: num(val('gb-e-impact')) || 2, effort: num(val('gb-e-effort')) || 2, owner: text(val('gb-e-owner')), whenWhere: text(val('gb-e-ww')), dependsOn: val('gb-e-dep'), progress: clamp(num(val('gb-e-prog')) || 0, 0, 100) });
    else {
      const target = parseNum(val('gb-e-target')), sv = parseNum(val('gb-e-sv')), cp = parseCheckpoints(val('gb-e-cp'));
      if (Number.isNaN(target)) return err('目標は数字で入れてください（例：1万、500000）'); if (Number.isNaN(sv)) return err('始めの値は数字で入れてください');
      if (cp.bad.length) return err(`途中の目標を読めません：${cp.bad[0]}（例：2027-04-01 300）`);
      if (cp.points.some(c => (start && c.d <= start) || (end && c.d >= end))) return err('途中の目標は、始める日と期限の間に入れてください');
      if (!start || !end) return err('始める日と期限を入れてください');
      Object.assign(data, { source: val('gb-e-source'), biz: val('gb-e-biz') || 'all', measure: val('gb-e-measure') || 'level', target, startValue: sv, unit: text(val('gb-e-unit')), checkpoints: cp.points });
    }
    const n = id ? find(id) : null; if (id && !n) return err('ほかの端末で削除されています');
    if (n) { const d = document.getElementById('gb-e-done'); if (d && d.checked !== !!n.done) Object.assign(data, { done: d.checked, doneAt: d.checked ? today() : '' }); Object.assign(n, data); }
    else nodes().push({ id: `gb${uid()}`, createdAt: today(), logs: [], ...data });
    closeModal(); commit('保存しました');
  }
  // まだの物だけを空欄で出す。記録済みの物は入れた数字のまま下に畳む（会長 2026-12-29「何度0って打っても…未記入として出てくる」）
  function openCheckin() {
    const f = frame(), t = f.ctx.today, list = f.ix.live.filter(n => isManual(n) && f.scope.has(n.id) && !(dayNum(n.start) > t)).map(n => ({ n, ...recordState(n, t) })), todo = list.filter(x => x.due), ok = list.filter(x => !x.due);
    const row = ({ n, last, due }) => { const was = last ? fmt(last.v, '') : ''; return `<div class="gb-cr"><label for="gb-ci-${n.id}">${esc(n.title)}<small>${last ? `${due ? '前回 ' : '✓ '}${md(last.d)}：${fmt(last.v, n.unit)}` : '記録なし'}</small></label>${due && last ? `<button type="button" class="gb-link" data-gb="same" data-id="${n.id}" data-v="${esc(was)}">前と同じ</button>` : ''}<input id="gb-ci-${n.id}" inputmode="decimal" data-gb-ci="${n.id}" ${due ? `placeholder="${n.measure === 'month' ? '今月の合計' : '今の値'}"` : `value="${esc(was)}" data-was="${last.v}"`}></div>`; };
    openModalLg(`${mhead('数字を記録')}<div class="gb-modal">${list.length ? `${todo.length ? `<div class="gb-ci">${todo.map(row).join('')}</div>` : '<p class="gb-none">今週の記録は全部済んでいます</p>'}${ok.length ? `<details class="gb-ok" ${todo.length ? '' : 'open'}><summary>記録済み ${ok.length}件（変わった時だけ直す）</summary><div class="gb-ci">${ok.map(row).join('')}</div></details>` : ''}<p class="gb-err" id="gb-e-err" role="alert" hidden></p><div class="gb-mfoot"><button class="btn btn-p" data-gb="saveCheckin">今日の記録として保存</button></div>` : '<p class="gb-none">手で記録する KPI はありません</p>'}</div>`);
  }
  // 同じ日は上書き（1日1件）
  function putLog(n, d, v) { n.logs = [...(n.logs || []).filter(l => l.d !== d), { d, v }].sort((a, b) => a.d.localeCompare(b.d)); }

  function saveReview() {
    const f = frame(), week = dayStr(ui.week), good = text(val('gb-r-good')), stuck = text(val('gb-r-stuck')), next = text(val('gb-r-next')), parentId = val('gb-r-parent'); if (!good && !stuck && !next) return toast('どれか1つ書いてください', 'warn');
    let r = nodes().find(x => x && x.id === `gbr_${week}`); if (!r) { r = { id: `gbr_${week}`, kind: 'review', week, createdAt: today() }; nodes().push(r); }
    // 状態だけ残す。金額の実績は残さない
    Object.assign(r, { deleted: false, good, stuck, next, nextParent: parentId, snap: f.ix.roots.filter(n => n.kind !== 'action').map(n => ({ id: n.id, s: f.evs.get(n.id).status })) });
    if (next && !r.nextId && document.getElementById('gb-r-act')?.checked) { const s = Math.max(ui.week + 7, f.ctx.today), id = `gb${uid()}`; nodes().push({ id, kind: 'action', title: next, parentId, start: dayStr(s), end: dayStr(weekStart(s) + 6), impact: 3, effort: 2, owner: '会長', progress: 0, pinned: true, createdAt: today() }); r.nextId = id; }
    closeModal(); commit('振り返りを保存しました');
  }
  function insertTemplate() {
    TEMPLATE.forEach(t => { const n = nodes().find(x => x && x.id === t.id), c = JSON.parse(JSON.stringify(t)); if (n) Object.assign(n, { deleted: false }); else nodes().push({ createdAt: today(), logs: [], ...c }); });
    commit('入れました');
  }

  /* ───────── 操作 ───────── */
  // 今の見た目の順を、手動の並びとして残す
  function keepOrder(ids) { const pos = new Map(ids.map((id, i) => [id, i + 1])); buildIndex(nodes()).roots.forEach(n => { n.byHand = true; if (pos.has(n.id)) n.pos = pos.get(n.id); }); }
  const cardIds = () => [...document.querySelectorAll('[data-gb-card]')].map(el => el.dataset.gbCard);
  const A = {
    sort: d => { const roots = buildIndex(nodes()).roots; if ((d.v === 'hand') === isByHand(roots)) return; if (d.v === 'date') { roots.forEach(n => { n.byHand = false; }); return commit('日付順にしました'); } if (roots.every(n => num(n.pos) == null)) keepOrder(cardIds()); else roots.forEach(n => { n.byHand = true; }); commit('左上の点をつまんで動かせます'); },
    tab: d => { ui.tab = d.v; ui.ganttX = null; keep(); render(); }, focus: d => { ui.focus = d.v; ui.ganttX = null; ui.mapX = ui.mapY = 0; keep(); render(); }, zoom: d => { ui.zoom = d.v; ui.ganttX = null; keep(); render(); },
    fold: d => { ui.collapsed.has(d.id) ? ui.collapsed.delete(d.id) : ui.collapsed.add(d.id); keep(); render(); }, gotoday: () => { ui.ganttX = null; afterRender(); },
    open: d => openDetail(d.id), edit: d => openEdit(d.id), add: d => openEdit('', { kind: d.kind, parentId: d.parent }), checkin: openCheckin, writeReview: openReview, saveNode, saveReview, template: insertTemplate,
    kind: d => { const form = document.getElementById('gb-form'); form.dataset.kind = d.v; form.querySelectorAll('[data-gb="kind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === d.v))); const e = document.getElementById('gb-e-end'); if (e && d.v === 'action') { document.getElementById('gb-e-start').value = dayStr(todayNum()); e.value = dayStr(todayNum() + 6); } syncForm(); },
    chartAll: d => { ui.chartAll = !ui.chartAll; openDetail(d.id); }, week: d => { ui.week = Math.min(weekStart(todayNum()), ui.week + Number(d.v)); render(); },
    done: d => { const n = find(d.id); if (n) { n.done = !n.done; n.doneAt = n.done ? today() : ''; if (n.done) n.pinned = false; commit(n.done ? '完了にしました' : '未完了に戻しました'); } }, pin: d => { const n = find(d.id); if (n) { n.pinned = !n.pinned; commit(); } },
    undo: () => { const u = ui.undo, n = u && find(u.id); ui.undo = null; if (n) Object.assign(n, { start: u.start, end: u.end }); commit('元に戻しました'); },
    log: d => { const n = find(d.id), v = parseNum(val('gb-l-v')), day = val('gb-l-d'); if (!n) return; if (v == null || Number.isNaN(v)) return toast('数字を入れてください', 'warn'); if (dayNum(day) == null || dayNum(day) > todayNum()) return toast('今日までの日付を入れてください', 'warn'); putLog(n, day, v); commit('記録しました'); openDetail(n.id); },
    delLog: d => { const n = find(d.id); if (!n) return; n.logs = (n.logs || []).filter(l => l.d !== d.v); commit('消しました'); openDetail(n.id); },
    same: d => { const el = document.getElementById(`gb-ci-${d.id}`); if (el) { el.value = d.v; el.focus(); } },
    saveCheckin: () => { const rows = [...document.querySelectorAll('[data-gb-ci]')].map(el => ({ n: find(el.dataset.gbCi), v: parseNum(el.value), was: el.dataset.was == null ? null : Number(el.dataset.was) })), bad = rows.find(r => Number.isNaN(r.v)), use = rows.filter(r => r.n && r.v != null && (r.was == null || r.v !== r.was)); if (bad) { const el = document.getElementById('gb-e-err'); el.textContent = `「${bad.n?.title || ''}」は数字で入れてください`; el.hidden = false; return; } if (!use.length) return toast(rows.some(r => r.was != null) ? '変わった数字がありません' : '数字を1つ以上入れてください', 'warn'); use.forEach(r => putLog(r.n, today(), r.v)); closeModal(); commit(`${use.length}件 記録しました`); },
    del: d => { const n = find(d.id); if (!n) return; const below = buildIndex(nodes()).descendants(n.id); if (!global.confirm(`「${n.title}」を削除しますか？${below.length ? `\n下の ${below.length}件も一緒に消えます。` : ''}`)) return; const ids = new Set(below.map(x => x.id)); [n, ...below].forEach(x => { x.deleted = true; }); nodes().forEach(x => { if (x && ids.has(x.dependsOn)) x.dependsOn = ''; if (x && x.dependsOn === n.id) x.dependsOn = ''; }); closeModal(); commit('削除しました'); },
  };

  function afterRender() {
    if (typeof document === 'undefined') return; const g = document.querySelector('[data-gb-scroll="gantt"]'), m = document.querySelector('[data-gb-scroll="map"]');
    if (g) g.scrollLeft = ui.ganttX == null ? Math.max(0, Number(g.dataset.today) - (g.clientWidth - 220) * 0.25) : ui.ganttX;
    if (m) { m.scrollLeft = ui.mapX; m.scrollTop = ui.mapY; }
  }

  // カードの並び替え：つまんだカードは動かさず、まわりのカードを入れ替える（指で動かしても途切れない）
  let card = null;
  function shiftCard(el, to) {
    const box = el.parentNode, list = [...box.children], a = list.indexOf(el), b = list.indexOf(to); if (a < 0 || b < 0 || a === b) return false;
    if (a < b) list.slice(a + 1, b + 1).forEach(x => box.insertBefore(x, el)); else { const after = el.nextSibling; list.slice(b, a).forEach(x => box.insertBefore(x, after)); }
    return true;
  }
  function cardDown(ev) { const g = ev.target.closest?.('[data-gb-grab]'); if (!g || ev.button !== 0) return false; const el = g.closest('[data-gb-card]'); card = { id: el.dataset.gbCard, before: cardIds().join() }; el.classList.add('drag'); ev.preventDefault(); return true; }
  function cardMove(ev) { const el = document.querySelector(`[data-gb-card="${card.id}"]`), to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('[data-gb-card]'); if (el && to && to !== el && to.parentNode === el.parentNode) shiftCard(el, to); }
  function cardUp(save) { const c = card; card = null; const ids = cardIds(); document.querySelectorAll('.gb-kgi.drag').forEach(x => x.classList.remove('drag')); if (!save) return render(); if (ids.join() !== c.before) { keepOrder(ids); commit('並びを保存しました'); } }

  // ガントの帯：つかんで移動・端で伸び縮み（施策だけ。目標の期限は編集の窓から）
  let drag = null, dragged = false;
  function dragDates(o, delta) { let s = o.s, e = o.e; if (o.edge === 'l') s = Math.min(e, s + delta); else if (o.edge === 'r') e = Math.max(s, e + delta); else { s += delta; e += delta; } return { s, e }; }
  function onDown(ev) {
    dragged = false; if (cardDown(ev)) return;
    const el = ev.target.closest?.('[data-gb-bar]'); if (!el || ev.button !== 0 || ev.pointerType === 'touch') return; const n = find(el.dataset.gbBar), wrap = el.closest('[data-gb-scroll]'); if (!n) return;
    drag = { id: n.id, s: dayNum(n.start), e: dayNum(n.end), x: ev.clientX, sx: wrap.scrollLeft, px: Number(wrap.dataset.px), from: Number(wrap.dataset.from), edge: ev.target.dataset.edge || '', moved: false, delta: 0 }; ev.preventDefault();
  }
  function onMove(ev) {
    if (card) return cardMove(ev);
    const c = ev.target.closest?.('[data-gb-chart]'); if (c) tip(c, ev); else document.querySelectorAll('.gb-tip:not([hidden])').forEach(t => { t.hidden = true; t.parentNode.classList.remove('on'); });
    if (!drag) return; const el = document.querySelector(`[data-gb-bar="${drag.id}"]`), wrap = document.querySelector('[data-gb-scroll="gantt"]'); if (!el || !wrap) return;
    const dx = ev.clientX - drag.x + wrap.scrollLeft - drag.sx; if (Math.abs(dx) > 4) drag.moved = true; if (!drag.moved) return;
    drag.delta = Math.round(dx / drag.px); const { s, e } = dragDates(drag, drag.delta); el.classList.add('drag'); el.style.left = `${(s - drag.from) * drag.px}px`; el.style.width = `${(e - s + 1) * drag.px}px`; el.dataset.tip = `${md(s)}〜${md(e)}`;
  }
  function onUp() {
    if (card) return cardUp(true);
    if (!drag) return; const o = drag; drag = null; if (!o.moved) return; dragged = true; const n = find(o.id); if (!n || !o.delta) return render();
    const { s, e } = dragDates(o, o.delta); ui.undo = { id: n.id, start: n.start, end: n.end }; n.start = dayStr(s); n.end = dayStr(e); commit(`${md(s)}〜${md(e)} に変更しました`);
  }
  function tip(c, ev) {
    let pts; try { pts = JSON.parse(c.dataset.gbChart); } catch (_) { return; } if (!pts.length) return; const svg = c.querySelector('svg'), r = svg.getBoundingClientRect(), k = 600 / r.width, x = (ev.clientX - r.left) * k, p = pts.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a), t = c.querySelector('.gb-tip'), l = c.querySelector('.cur');
    c.classList.add('on'); l.setAttribute('x1', p.x); l.setAttribute('x2', p.x); t.hidden = false; t.innerHTML = `<b>${esc(p.a)}</b><span>${esc(p.t)}${p.p ? `・計画 ${esc(p.p)}` : ''}</span>`; t.style.left = `${clamp(p.x / k, 60, r.width - 60)}px`;
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', e => { const el = e.target.closest?.('[data-gb]'); if (el && !el.disabled && A[el.dataset.gb]) { e.preventDefault(); A[el.dataset.gb](el.dataset); } });
    document.addEventListener('change', e => { if (e.target.id === 'gb-e-source') syncForm(); });
    document.addEventListener('keydown', e => { const g = e.target.closest?.('[data-gb-grab]'), step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (!g || !step) return; e.preventDefault(); const ids = cardIds(), i = ids.indexOf(g.dataset.gbGrab), j = i + step; if (i < 0 || j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; const id = g.dataset.gbGrab; keepOrder(ids); commit(); document.querySelector(`[data-gb-grab="${id}"]`)?.focus(); });
    document.addEventListener('keydown', e => { const el = e.target.closest?.('[data-gb-bar]'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEdit(el.dataset.gbBar); } });
    document.addEventListener('pointerdown', onDown); document.addEventListener('pointermove', onMove); document.addEventListener('pointerup', onUp); document.addEventListener('pointercancel', () => { if (card) return cardUp(false); if (drag) { drag = null; render(); } });
    document.addEventListener('click', e => { const el = e.target.closest?.('[data-gb-bar]'); if (el && !dragged) openEdit(el.dataset.gbBar); });
    document.addEventListener('scroll', e => { const k = e.target.dataset?.gbScroll; if (k === 'gantt') ui.ganttX = e.target.scrollLeft; else if (k === 'map') { ui.mapX = e.target.scrollLeft; ui.mapY = e.target.scrollTop; } }, true);
  }

  // value＝実績を読むだけ（例：value('sales','all','2027-01-01','2027-01-31')）
  global.EditflowGoalBoard = { logic, renderPage, ui, actions: A, value: (source, biz, from, to) => makeCtx().auto(source, biz, dayNum(from), dayNum(to)) };
})(typeof window !== 'undefined' ? window : globalThis);
