/* 目標管理ページ（経営 › 目標管理）
 *
 * 目標・KPI・施策を1本の木（S.goalNodes＝shared/mcapp で共有）で持ち、
 * 「今日」「KPIマップ」「ガント」「振り返り」は同じ木の見せ方を変えたもの。
 * 「未来」は理想の未来の場面（kind:'vision'）。木には入れず、壁と対策だけを施策として木につなぐ。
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
  const MONEY = new Set(['sales', 'paid', 'profit']);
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
    const live = (nodes || []).filter(n => n && n.id && !n.deleted && n.kind !== 'review' && n.kind !== 'vision');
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

  // 入金の目標（会長 2026-12-30）：入金日が countFrom〜期限 の物だけを数える。空なら今までどおり 始める日〜期限。
  // 始める日は「動き始める日」なので、月末の入金が次の支払いの目標に混ざらないように分ける。
  const payStart = n => n.measure !== 'month' && MONEY.has(n.source) ? dayNum(n.countFrom) : null;
  const countSpan = (n, day) => n.measure === 'month' ? [monthStart(day), monthEnd(day)] : [payStart(n) ?? dayNum(n.start), dayNum(n.end)];
  // 数え始めの初期値：同じ月に先の期限の入金の目標があれば その翌日・なければ その月の1日（二重に数えない）。
  // 期限が月末の目標は 1か月ぜんぶを数える（会長 2026-12-30「今月末に設定しているやつは1か月含めてでいい」）
  function payFrom(end, list) {
    const e = dayNum(end); if (e == null) return ''; if (e === monthEnd(e)) return dayStr(monthStart(e));
    return dayStr((list || []).filter(n => n.kind !== 'action' && n.measure !== 'month' && MONEY.has(n.source)).map(n => dayNum(n.end)).filter(d => d != null && d < e && d >= monthStart(e)).reduce((a, d) => Math.max(a, d + 1), monthStart(e)));
  }

  // 繰り越し（会長 2026-12-30「6万円必要なところ10万円入ったとしたら…1/20までのやつに繰り越せる？」）：
  // 同じ月の1つ前の期限で余った分を足す。不足は送らない。月末の目標は1か月ぜんぶを数えているので、もう一度は足さない（前の期限が数え始めより後になる）。
  function carryIn(n, ix, ctx) {
    const from = payStart(n); if (from == null) return { v: 0 };
    const before = ix.live.filter(x => x.id !== n.id && x.kind !== 'action' && payStart(x) != null && x.source === n.source && (x.biz || 'all') === (n.biz || 'all') && num(x.target) != null && dayNum(x.end) < from && dayNum(x.end) >= monthStart(from));
    if (!before.length) return { v: 0 };
    const end = Math.max(...before.map(x => dayNum(x.end))), last = before.filter(x => dayNum(x.end) === end), got = last.map(x => current(x, ix, ctx).v);
    return got.some(v => v == null) ? { v: 0 } : { v: Math.max(0, Math.max(...got) - last.reduce((a, x) => a + num(x.target), 0)), end };
  }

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
      const [s, e] = countSpan(n, day); if (s == null || e == null) return { v: null };
      const v = ctx.auto(n.source, n.biz || 'all', s, e);
      if (v == null) return { v: null, loading: true };
      const c = carryIn(n, ix, ctx); return { v: v + c.v, d: ctx.today, carry: c.v, carryEnd: c.end };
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
    const today = ctx.today, s = dayNum(n.start), e = dayNum(n.end), target = num(n.target), month = n.measure === 'month', pay = payStart(n) != null, cur = current(n, ix, ctx);
    const out = { value: cur.v, target, start: s, end: e, daysLeft: e == null ? null : e - today, logDay: cur.d, expected: null, ratio: null, pct: 0, barPct: 0, tickPct: null, next: null, forecast: null, need: null, status: 'on', pay, carry: cur.carry || 0, carryEnd: cur.carryEnd };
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
    if (s != null && today < s && !pay) { out.status = 'future'; return out; }
    if (cur.v == null) { out.status = 'norecord'; return out; }
    // 手の記録は、記録した日の計画と比べる（1週間前の数字を今日の計画と比べて「遅れ」にしない）
    const at = manual ? cur.d : day;
    const dim = monthEnd(day) - monthStart(day) + 1, dom = clamp(at, monthStart(day), monthEnd(day)) - monthStart(day) + 1;
    if (pay) out.expected = goal;   // 決まった日にまとめて入る物なので、日割りの計画とは比べない
    else if (month) out.expected = booked ? goal : goal * dom / dim;
    else out.expected = s != null && e != null ? planAt(n, at) : null;
    if (out.expected != null && span && !pay && !(month && booked)) out.tickPct = clamp((out.expected - base) / span * 100, 0, 100);
    const reached = month ? cur.v >= goal : (target >= base ? cur.v >= target : cur.v <= target);
    out.ratio = out.expected == null ? null : (out.expected === base ? (cur.v >= base === target >= base || cur.v === base ? 1 : 0) : (cur.v - base) / (out.expected - base));
    // 着地の予測（次の関門の日の値）
    if (reached || pay) out.forecast = cur.v;
    else if (month) out.forecast = booked ? cur.v : dom >= 5 ? cur.v / dom * dim : null;
    else if (AUTO.has(n.source)) out.forecast = booked ? cur.v : s != null && today - s >= 6 ? cur.v + cur.v / (today - s + 1) * Math.max(0, out.next.d - today) : null;
    else if (manual && out.next.d != null) {
      const logs = sortedLogs(n).filter(l => l.d <= today), last = logs[logs.length - 1], first = logs.find(l => l.d >= last.d - 35);
      if (first && last.d - first.d >= 6) out.forecast = last.v + (last.v - first.v) / (last.d - first.d) * Math.max(0, out.next.d - last.d);
    }
    const left = out.next.d == null ? null : out.next.d - today;
    if (!reached) out.need = { gap: goal - cur.v, days: left, perDay: left > 0 && !booked && !pay ? (goal - cur.v) / left : null };
    if (reached) out.status = 'done';
    else if (manual && today - cur.d > STALE_DAYS && !(e != null && today > e)) out.status = 'stale';
    else if (e != null && today > e) out.status = 'late';
    else if (out.ratio == null) out.status = 'on';
    else out.status = out.ratio >= 0.95 && !pay ? 'on' : out.ratio >= 0.7 ? 'watch' : 'late';
    if (pay && !(today > e)) out.label = reached ? '足りる' : '足りない';   // 予定の段階で「達成」と言わない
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
      const why = [ev.daysLeft != null && ev.daysLeft < 0 ? `${-ev.daysLeft}日超過` : '', bad ? `${p.title}が${pe.label || STATUS[pe.status].l}` : p ? p.title : ''].filter(Boolean).join('・');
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
      if (['late', 'watch'].includes(ev.status) && !ix.descendants(n.id).some(c => c.kind === 'action' && !c.done) && !ix.descendants(n.id).some(c => c.kind !== 'action' && ['late', 'watch'].includes(evs.get(c.id).status))) out.push({ id: n.id, w: ev.status === 'late' ? 4 : 1, act: 'addAction', t: n.title, why: `${ev.label || STATUS[ev.status].l}・施策がない` });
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

  /* ───────── 理想の未来（会長 2026-12-29「理想の未来を記入できるところを作成して」） ───────── */
  // 未来の1場面＝{kind:'vision', ym:'2030-04', tod, a:{where…feel}, say:[…3], goalId, wall, plan, actId, story, img:{at}}
  // 答えの言葉は変えない。名詞で終わる答えにだけ前後の言葉を足し、文になっている答えはそのまま出す。
  const TOD = { asa: '朝', hiru: '昼', yugata: '夕方', yoru: '夜' };
  const SENSES = [
    { k: 'where', l: '場所', q: 'あなたは今 どこにいますか', ph: '例：海が見える家の2階' },
    { k: 'who', l: '一緒にいる人', q: '誰と一緒にいますか', ph: '例：家族（一人なら「一人」）' },
    { k: 'doing', l: 'していること', q: '今 何をしていますか', ph: '例：窓ぎわでコーヒーを飲んでいる' },
    { k: 'see', l: '見える物', q: '目の前に 何が見えますか', ph: '例：朝日で光る海と白いカーテン' },
    { k: 'hear', l: '音', q: '何が聞こえますか', ph: '例：波の音と子どもの笑い声' },
    { k: 'smell', l: '匂い', q: 'どんな匂いがしますか', ph: '例：いれたてのコーヒー' },
    { k: 'touch', l: '手ざわり', q: '手や肌に 何を感じますか', ph: '例：あたたかいカップ' },
    { k: 'taste', l: '味', q: '口の中は どんな味ですか', ph: '例：少し苦いコーヒー' },
    { k: 'feel', l: '気持ち', q: '心は どんな気持ちですか', ph: '例：静かな安心' },
  ];
  const noStop = s => text(s).replace(/[。．\s]+$/, '');
  function isSentence(s) {
    s = noStop(s); if (/[。！？!?\n]/.test(s)) return true; if (/(近く|遠く|多く|奥)$/.test(s)) return false;
    return /る$|[一-龠][うくすむぶぐつ]$|[ぁ-ん][ただ]$|(です|ます)$|(しい|たい|ない|かい|よい|いい|ごい)$|[青赤白黒甘辛苦寒暑熱高低広近遠良深強弱軽重柔]い$/.test(s);
  }
  const splitLines = s => (text(s).match(/[^。！？!?\n]+[。！？!?]*/g) || []).map(x => x.trim()).filter(Boolean).map(x => /[。！？!?]$/.test(x) ? x : `${x}。`);
  const WRAP = {
    where: x => `私は今 ${x}にいる。`, who: x => /^(一人|ひとり|1人|自分だけ|自分一人)$/.test(x.normalize('NFKC')) ? '私は一人でいる。' : `一緒にいるのは ${x}。`, doing: x => `${x}。`,
    see: x => `目の前に見えるのは ${x}。`, hear: x => `聞こえるのは ${x}。`, smell: x => `${x}${/(匂い|におい|臭い|香り|かおり)$/.test(x) ? '' : 'の匂い'}がする。`,
    touch: x => `肌に感じるのは ${x}。`, taste: x => `口の中には ${x}${/味$/.test(x) ? '' : 'の味'}。`, feel: x => `今の気持ちは ${x}。`,
  };
  function parseYm(v) { const m = /^(\d{4})[-/.年](\d{1,2})/.exec(text(v).normalize('NFKC')); return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2].padStart(2, '0')}` : ''; }
  function futureWhen(v) { const ym = parseYm(v.ym), tod = TOD[v.tod] || ''; return ym ? `${+ym.slice(0, 4)}年${+ym.slice(5)}月${tod ? `の${tod}` : ''}` : tod; }
  function futureLeft(v, day) {
    const ym = parseYm(v.ym); if (!ym) return ''; const d = new Date(day * DAY), n = (+ym.slice(0, 4) - d.getUTCFullYear()) * 12 + (+ym.slice(5) - 1 - d.getUTCMonth());
    return n < 0 ? '' : n === 0 ? '今月' : `あと${n >= 12 ? `${Math.floor(n / 12)}年` : ''}${n % 12 ? `${n % 12}か月` : ''}`;
  }
  // 答えから作る文（1文ずつの配列）
  function autoLines(v) {
    const w = futureWhen(v), out = w ? [`${w}。`] : [];
    SENSES.forEach(({ k }) => { const x = text(v.a?.[k]); if (x) out.push(...(isSentence(x) ? splitLines(x) : [WRAP[k](noStop(x))])); });
    return out;
  }
  const storyLines = v => text(v.story) ? splitLines(v.story) : autoLines(v);
  const says = v => (v.say || []).map(noStop).filter(Boolean).map(x => /^(私|わたし|僕|ぼく|俺|おれ|自分)/.test(x) ? x : `私は${x}`);
  const isWish = s => /(たい|たいです|つもり|予定|ように|だろう|はず)$/.test(noStop(s));
  const answered = v => (futureWhen(v) ? 1 : 0) + SENSES.filter(s => text(v.a?.[s.k])).length;
  const visionsOf = list => (list || []).filter(n => n && n.id && !n.deleted && n.kind === 'vision').sort((a, b) => text(a.createdAt).localeCompare(text(b.createdAt)) || text(a.id).localeCompare(text(b.id)));
  // 日付だけで決まる今日の1本（どの端末でも同じ・記録は残さない）
  function dailySay(list, day) { const all = visionsOf(list).flatMap(v => says(v).map(t => ({ id: v.id, t }))); return all.length ? all[((day % all.length) + all.length) % all.length] : null; }
  // ChatGPT に貼る文。本人の目から見た景色にして、本人や実在の人の顔は描かせない
  function imagePrompt(v) {
    const a = v.a || {}, row = (l, x) => text(x) ? `${l}：${noStop(x).replace(/\s*\n\s*/g, ' ')}` : '', air = [['音', a.hear], ['匂い', a.smell], ['手ざわり', a.touch], ['味', a.taste]].filter(x => text(x[1])).map(([l, x]) => `${l}は${noStop(x).replace(/\s*\n\s*/g, ' ')}`).join(' / ');
    const rows = [row('いつ', futureWhen(v)), row('場所', a.where), row('一緒にいる人', a.who), row('していること', a.doing), row('見える物', a.see), air ? `空気感：${air}（絵の中の物と光で感じさせる）` : '', row('気持ち', a.feel) && `${row('気持ち', a.feel)}（光と色で表す）`].filter(Boolean);
    return ['次の場面を1枚の絵にしてください。', '', ...(rows.length > 1 || !text(v.story) ? rows : storyLines(v)), '', '・その場にいる本人の目から見た景色にする（本人の姿と顔は描かない）', '・ほかの人は後ろ姿か遠くに小さく（特定の人に似せない）', '・本物の写真のような質感で 横長 16:9', '・文字 ロゴ 透かしは入れない'].join('\n');
  }
  // ひたる時間：1文ずつの台本。全体で約2分になるように1文の長さを決める
  function soakPlan(v) {
    const body = [...storyLines(v).map(t => ({ t, k: 'line' })), ...says(v).map(t => ({ t: `${t}。`, k: 'say' }))]; if (!body.length) return [];
    const sec = clamp(90 / body.length, 6, 14);
    return [{ t: 'ゆっくり息を3回', sub: '文が消える間に その場を思い描きます', k: 'in', s: 14 }, ...body.map(x => ({ ...x, s: sec })), { t: 'この場所に 今いる', k: 'out', s: 16 }];
  }
  const soakTotal = plan => plan.reduce((a, x) => a + x.s, 0);
  function soakAt(plan, sec) { let t = 0; for (let i = 0; i < plan.length; i += 1) { if (sec < t + plan[i].s) return { i, on: sec - t < plan[i].s * 0.68, from: t }; t += plan[i].s; } return { i: plan.length, on: false, from: t }; }

  const logic = { isSentence, autoLines, storyLines, says, isWish, answered, visionsOf, dailySay, imagePrompt, soakPlan, soakTotal, soakAt, parseYm, futureWhen, futureLeft, dayNum, dayStr, monthStart, monthEnd, weekStart, parseNum, fmt, parseCheckpoints, buildIndex, planAt, planDay, monthTarget, recordState, payFrom, current, evaluate, breakdownGap, bottleneck, sortRoots, nextMoves, alerts, layoutMap, esc, TEMPLATE, STATUS };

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
    const pick = (source, biz, from, to) => salesRows().map(r => ({ d: source === 'paid' ? r.paid : r.d, v: source === 'profit' ? r.in - r.out : r.in, biz: r.biz })).filter(r => (biz === 'all' || r.biz === biz) && r.d != null && r.d >= from && r.d <= to);
    const unitRows = () => units || (units = global.EditflowOwnerPerformance.logic.completedWorkUnits(global.EditflowOwnerPerformance.logic.normalizeWorkUnits(PORTAL_JOBS, S.jobs, SELF_WID)).map(u => ({ biz: u.category === 'dispatch' ? 'haken' : 'edit', d: dayNum(u.completedDeliveryDate) })));
    return {
      today: todayNum(),
      auto(source, biz, from, to) {
        const key = `${source}|${biz}|${from}|${to}`; if (cache.has(key)) return cache.get(key);
        let v = null;
        try {
          if (source === 'delivered') { if (_teamCloudLoaded && _ownerPerformanceSourcesReady()) v = unitRows().filter(r => (biz === 'all' || r.biz === biz) && r.d != null && r.d >= from && r.d <= to).length; }
          else if (ready() && salesRows() && !LEGACY_FINANCE_CORRECTION_WARNINGS.length) v = pick(source, biz, from, to).reduce((a, r) => a + r.v, 0);
        } catch (e) { console.error('goal board auto value:', e); v = null; }
        cache.set(key, v); return v;
      },
      // 数えた入金を日ごとにまとめる。next＝その後の最初の入金日（台帳の読み込み前は null）
      list(source, biz, from, to) {
        if (!MONEY.has(source) || this.auto(source, biz, from, to) == null) return null;
        const byDay = rows => { const m = new Map(); rows.forEach(r => { const o = m.get(r.d) || { d: r.d, n: 0, v: 0 }; o.n += 1; o.v += r.v; m.set(r.d, o); }); return [...m.values()].sort((a, b) => a.d - b.d); };
        const days = byDay(pick(source, biz, from, to));
        return { days, n: days.reduce((a, r) => a + r.n, 0), v: days.reduce((a, r) => a + r.v, 0), next: byDay(pick(source, biz, to + 1, Infinity))[0] || null };
      },
    };
  }

  /* ───────── 画面の状態（端末ごと） ───────── */
  const LS = 'ef_goal_board';
  const ui = { tab: 'today', focus: 'all', zoom: 'month', collapsed: new Set(), ganttX: null, mapX: 0, mapY: 0, undo: null, chartAll: false, week: null, vision: null };
  try { const o = JSON.parse(global.localStorage?.getItem(LS) || 'null'); if (o) { ui.tab = o.tab || ui.tab; ui.focus = o.focus || ui.focus; ui.zoom = o.zoom || ui.zoom; ui.collapsed = new Set(o.collapsed || []); } } catch (_) {}
  const keep = () => { try { global.localStorage?.setItem(LS, JSON.stringify({ tab: ui.tab, focus: ui.focus, zoom: ui.zoom, collapsed: [...ui.collapsed] })); } catch (_) {} };

  const TABS = [['future', '未来', '<path d="M3 17h18"></path><path d="M7 17a5 5 0 0 1 10 0"></path><path d="M12 5v3M5.5 8.5l2 2M18.5 8.5l-2 2M7 20.5h10"></path>'], ['today', '今日', '<path d="M4 13l4 4L20 5"></path><path d="M20 12v7H4V5h9"></path>'], ['map', 'KPIマップ', '<rect x="3" y="9" width="6" height="6" rx="1"></rect><rect x="15" y="3" width="6" height="6" rx="1"></rect><rect x="15" y="15" width="6" height="6" rx="1"></rect><path d="M9 12h3M12 6h3M12 18h3M12 6v12"></path>'], ['gantt', 'ガント', '<path d="M4 4v16h16"></path><path d="M8 7h7M10 12h8M8 17h5"></path>'], ['review', '振り返り', '<path d="M5 4h14v16H5z"></path><path d="M8 9h8M8 13h8M8 17h4"></path>']];
  const icon = d => `<svg class="ref-tab-icon" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const chip = (s, l) => `<span class="gb-chip gb-s-${s}"><i aria-hidden="true">${STATUS[s].g}</i>${l || STATUS[s].l}</span>`;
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
    const future = ui.tab === 'future', empty = !f.ix.live.length;
    const focus = !future && f.ix.roots.length > 1 ? `<div class="gb-focus" role="group" aria-label="見る目標">${[['all', 'すべて'], ...f.ix.roots.map(r => [r.id, r.title])].map(([k, l]) => `<button type="button" aria-pressed="${ui.focus === k}" data-gb="focus" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>` : '';
    const hand = isByHand(f.ix.roots), sorter = ui.tab === 'today' && ui.focus === 'all' && f.ix.roots.filter(r => r.kind !== 'action').length > 1 ? `<div class="gb-seg gb-sort" role="group" aria-label="並び">${[['date', '日付順'], ['hand', '手動']].map(([k, l]) => `<button type="button" aria-pressed="${(k === 'hand') === hand}" data-gb="sort" data-v="${k}">${l}</button>`).join('')}</div>` : '';
    const body = future ? futureView(f) : empty ? `${ui.tab === 'today' ? sayBand(f) : ''}${emptyView()}` : ui.tab === 'map' ? mapView(f) : ui.tab === 'gantt' ? ganttView(f) : ui.tab === 'review' ? reviewView(f) : todayView(f);
    if (typeof queueMicrotask === 'function') queueMicrotask(afterRender);
    return `<div id="goal-board" class="ref-owner-page"><section class="ref-workspace ref-renderer-workspace" aria-label="目標管理">${nav}<main class="ref-renderer-main"><div class="ref-renderer-heading"><div><small>経営 › 目標管理</small><h2>${future ? '理想の未来' : tab[1]}</h2></div><div class="ref-renderer-actions">${future ? (visions().length ? '<button class="btn btn-g" data-gb="write">＋ 別の場面</button>' : '') : empty ? '' : `<button class="btn btn-g" data-gb="checkin">数字を記録${due ? `<b class="gb-count">${due}</b>` : ''}</button><button class="btn btn-p" data-gb="add">＋ 追加</button>`}</div></div>${empty || future ? '' : sorter ? `<div class="gb-top">${focus}${sorter}</div>` : focus}${body}</main></section></div>`;
  }

  function emptyView() {
    return `<div class="gb-empty"><h3>目標がまだありません</h3><p>売上と納品本数は案件の台帳から自動で入ります。目標の数字はあとで決められます。</p>
      <div><button class="btn btn-p" data-gb="template">売上と納品本数から始める</button><button class="btn btn-g" data-gb="add" data-kind="kgi">自分で作る</button></div></div>`;
  }

  /* ── 今日 ── */
  // 近い日付は年を省く（カードの幅に収める）
  const near = (d, ref) => Math.abs(d - ref) < 300 ? md(d) : mdy(d, ref);
  const spanText = ([s, e], ref) => s === e ? near(s, ref) : `${near(s, ref)}〜${near(e, ref)}`;
  // 何を数えた数字かを、日ごとに見せる
  function countedView(n, f) {
    if (!MONEY.has(n.source)) return ''; const [s, e] = countSpan(n, refDay(n, f.ctx.today)); if (s == null || e == null) return '';
    const r = f.ctx.list(n.source, n.biz || 'all', s, e); if (!r) return '';
    const what = n.source === 'paid' ? '入金済み' : '入金予定', span = spanText([s, e], f.ctx.today);
    if (!r.n) return `<p class="gb-src">${span} の${what}は まだありません${r.next ? `（次は ${near(r.next.d, f.ctx.today)} の ${fmt(r.next.v, n.unit)}）` : ''}</p>`;
    return `<details class="gb-logs" ${r.days.length <= 6 ? 'open' : ''}><summary>${span} の${what} ${r.n}件</summary><table><tbody>${r.days.map(x => `<tr><td>${near(x.d, f.ctx.today)}</td><td>${x.n}件</td><td>${fmt(x.v, n.unit)}</td></tr>`).join('')}</tbody></table></details>`;
  }
  function kgiCard(n, f) {
    const ev = f.evs.get(n.id), bn = bottleneck(n, f.ix, f.evs), nx = ev.next, u = n.unit, facts = [];
    if (ev.pay) { facts.push(['数える入金日', spanText(countSpan(n), f.ctx.today)]); if (ev.carry) facts.push([`${near(ev.carryEnd, f.ctx.today)}からの余り`, `+${fmt(ev.carry, u)}`]); if (ev.status === 'done' && ev.value > ev.target) facts.push(['余り', fmt(ev.value - ev.target, u)]); }
    else if (nx && nx.d != null) facts.push([n.measure === 'month' ? `${new Date(nx.d * DAY).getUTCMonth() + 1}月の${nx.est ? '目安' : '目標'}` : nx.final ? `最終 ${mdy(nx.d, f.ctx.today)}` : `次の関門 ${mdy(nx.d, f.ctx.today)}`, fmt(nx.v, u, true)]);
    if (ev.forecast != null && ev.status !== 'done' && !BOOKED.has(n.source) && !ev.pay) facts.push(['このままだと', fmt(Math.round(ev.forecast), u, true)]);
    if (ev.need) { const p = ev.need.perDay; facts.push(p == null ? ['あと', fmt(ev.need.gap, u, !ev.pay)] : p >= 1 || u === '円' ? ['1日に必要', `+${fmt(Math.ceil(p), u, true)}`] : p * 7 >= 1 ? ['1週間に必要', `+${fmt(Math.ceil(p * 7), u, true)}`] : ['あと', fmt(ev.need.gap, u, true)]); }
    if (nx && !nx.final) facts.push([`最終 ${mdy(ev.end, f.ctx.today)}`, fmt(ev.target, u, true)]);
    return `<article class="gb-kgi" data-gb-card="${n.id}"><header>${f.grab ? `<span class="gb-grab" role="button" tabindex="0" data-gb-grab="${n.id}" aria-label="${esc(n.title)}を並び替える（矢印キーでも動く）" title="つまんで動かす"><svg viewBox="0 0 12 18" aria-hidden="true"><path d="M3 3h.01M9 3h.01M3 9h.01M9 9h.01M3 15h.01M9 15h.01"></path></svg></span>` : ''}<button type="button" data-gb="open" data-id="${n.id}">${esc(n.title)}</button>${chip(ev.status, ev.label)}</header>
      <div class="gb-now"><strong>${fmt(ev.value, u)}</strong>${nx && nx.v != null ? `<span>／ ${nx.est ? '目安 ' : ''}${fmt(nx.v, u, true)}</span>` : ''}</div>
      ${ev.target == null ? `<button type="button" class="gb-link" data-gb="edit" data-id="${n.id}">目標の数字を決める</button>` : bar(ev)}
      ${facts.length ? `<dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
      ${bn ? `<button type="button" class="gb-bn" data-gb="open" data-id="${bn.id}"><b>詰まり</b>${esc(bn.title)}<em>計画の ${Math.round((f.evs.get(bn.id).ratio || 0) * 100)}%</em></button>` : ''}</article>`;
  }
  function todayView(f) {
    const kgis = f.roots.filter(n => n.kind !== 'action'), moves = nextMoves(f.ix, f.evs, f.ctx, f.scope), al = alerts(f.ix, f.evs, f.scope), top = moves.slice(0, 3);
    const done = f.ix.live.filter(n => n.kind === 'action' && n.done && f.scope.has(n.id) && dayNum(n.doneAt) >= weekStart(f.ctx.today)).length;
    f.grab = kgis.length > 1 && ui.focus === 'all' && isByHand(f.ix.roots);
    return `${sayBand(f)}<div class="gb-kgis">${kgis.map(n => kgiCard(n, f)).join('')}</div>
      <div class="gb-two"><section class="gb-panel"><header><h3>今週の一手</h3>${done ? `<span>今週 ${done}件 完了</span>` : ''}<button type="button" class="gb-help" aria-label="選び方" title="遅れている KPI に効く・効果が大きい・手間が小さい・期限が近い順に3つ。星を付けると先頭に固定。">？</button></header>
        ${top.length ? `<ol class="gb-moves">${top.map(({ node: n, ev, why }) => `<li><button type="button" class="gb-check" data-gb="done" data-id="${n.id}" aria-label="${esc(n.title)}を完了にする"></button><button type="button" class="gb-move" data-gb="edit" data-id="${n.id}"><b>${esc(n.title)}</b><span>${esc([why, n.whenWhere].filter(Boolean).join('・'))}</span></button>${ev.end != null ? `<time class="${ev.daysLeft < 0 ? 'late' : ''}">${md(ev.end)}</time>` : ''}<button type="button" class="gb-star" aria-pressed="${!!n.pinned}" aria-label="先頭に固定" data-gb="pin" data-id="${n.id}">${n.pinned ? '★' : '☆'}</button></li>`).join('')}</ol>${moves.length > 3 ? `<button type="button" class="gb-link" data-gb="tab" data-v="gantt">ほか ${moves.length - 3}件をガントで見る</button>` : ''}` : `<p class="gb-none">今週動く施策がありません</p><button class="btn btn-g btn-sm" data-gb="add" data-kind="action">＋ 施策を足す</button>`}</section>
      <section class="gb-panel"><header><h3>要注意</h3></header>${al.length ? `<ul class="gb-alerts">${al.slice(0, 5).map(a => `<li><button type="button" data-gb="open" data-id="${a.id}"><b>${esc(a.t)}</b><span>${esc(a.why)}</span></button>${a.act === 'addAction' ? `<button type="button" class="btn btn-g btn-sm" data-gb="add" data-kind="action" data-parent="${a.id}">＋ 施策</button>` : ''}</li>`).join('')}</ul>${al.length > 5 ? `<p class="gb-none">ほか ${al.length - 5}件</p>` : ''}` : '<p class="gb-none">今はありません</p>'}</section></div>`;
  }

  /* ── 理想の未来 ── */
  const visions = () => visionsOf(nodes());
  const curVision = () => { const list = visions(), v = list.find(x => x.id === ui.vision) || list[0] || null; ui.vision = v ? v.id : null; return v; };
  const planMin = plan => `約${Math.max(1, Math.round(soakTotal(plan) / 60))}分`;
  const goalsOf = ix => ix.live.filter(n => n.kind !== 'action');
  function sayBand(f) {
    const s = dailySay(nodes(), f.ctx.today); if (!s) return '';
    return `<section class="gb-say" aria-label="今日のアファメーション"><p>${esc(s.t)}</p><button type="button" class="btn btn-g btn-sm" data-gb="soak" data-id="${s.id}">ひたる</button></section>`;
  }
  function linkPanel(v, f) {
    const g = v.goalId ? f.ix.by.get(v.goalId) : null, a = v.actId ? f.ix.by.get(v.actId) : null, wall = text(v.wall), plan = text(v.plan), ev = g && f.evs.get(g.id);
    const state = !plan ? '' : a && !a.done ? `<p class="gb-linked"><i aria-hidden="true">✓</i>今週の一手に入っています<button type="button" class="gb-link" data-gb="tab" data-v="today">今日で見る</button></p>`
      : `<p class="gb-linked">${a ? `<i aria-hidden="true">✓</i>${a.doneAt ? `${md(dayNum(a.doneAt))} に` : ''}完了` : 'まだ今週の一手に入っていません'}<button type="button" class="btn btn-g btn-sm" data-gb="pushMove" data-id="${v.id}">${a ? 'もう一度 入れる' : '今週の一手に入れる'}</button></p>`;
    return `<section class="gb-panel"><header><h3>今の自分とつなぐ</h3><button type="button" class="gb-link gb-end" data-gb="write" data-id="${v.id}" data-step="link">${g || wall || plan ? '直す' : '書く'}</button></header>
      ${g || wall || plan ? `<dl class="gb-chain">${g ? `<div><dt>つながる目標</dt><dd><button type="button" class="gb-link" data-gb="open" data-id="${g.id}">${esc(g.title)}</button> ${chip(ev.status)}</dd></div>` : ''}${wall ? `<div><dt>一番の壁</dt><dd>${esc(wall)}</dd></div>` : ''}${plan ? `<div><dt>壁が出たら</dt><dd>${esc(plan)}</dd></div>` : ''}</dl>${state}` : '<p class="gb-none">一番の壁と 壁が出た時にやる事を決めます</p>'}</section>`;
  }
  function futureView(f) {
    const list = visions(), v = curVision();
    if (!v) return `<div class="gb-fstart"><h3>その未来に 今いるつもりで書く</h3><p>場所 音 匂い 気持ちを 1問ずつ聞きます。<br>途中で止めても残ります。</p><button class="btn btn-p" data-gb="write">書きはじめる</button></div>`;
    const lines = storyLines(v), plan = soakPlan(v), left = futureLeft(v, f.ctx.today), total = SENSES.length + 1, n = answered(v), blank = [...(futureWhen(v) ? [] : [{ k: 'when', l: 'いつ' }]), ...SENSES.filter(s => !text(v.a?.[s.k]))], sayList = says(v);
    const stale = text(v.story) && v.storyBase != null && v.storyBase !== autoLines(v).join('\n');
    if (v.img && typeof queueMicrotask === 'function') queueMicrotask(() => loadImg(v));
    return `${list.length > 1 ? `<div class="gb-focus" role="group" aria-label="見る場面">${list.map(x => `<button type="button" aria-pressed="${x.id === v.id}" data-gb="vision" data-id="${x.id}">${esc(visionName(x))}</button>`).join('')}</div>` : ''}
      <article class="gb-story ${v.img ? 'has-img' : ''}">${v.img ? `<div class="gb-pic" data-gb-pic="${v.id}">${picHtml(v)}</div>` : ''}
        <div class="gb-tale">${left ? `<small>${left}</small>` : ''}${lines.length ? `<div class="gb-lines">${lines.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : '<p class="gb-none">まだ1問も答えていません</p>'}
        ${stale ? `<p class="gb-stale">文を直した後に 答えが変わりました<button type="button" class="gb-link" data-gb="autoStory" data-id="${v.id}">答えから作り直す</button></p>` : ''}
        <div class="gb-acts">${plan.length ? `<button type="button" class="btn btn-p" data-gb="soak" data-id="${v.id}">ひたる（${planMin(plan)}）</button>` : ''}${lines.length ? `<button type="button" class="btn btn-g" data-gb="picture" data-id="${v.id}">${v.img ? '絵を替える' : '絵にする'}</button><button type="button" class="btn btn-g" data-gb="editStory" data-id="${v.id}">文を直す</button>` : ''}<button type="button" class="btn ${lines.length ? 'btn-g' : 'btn-p'}" data-gb="write" data-id="${v.id}">${n < total ? `続きを書く（${n}/${total}）` : '答えを直す'}</button></div>
        ${blank.length && n ? `<div class="gb-blank"><span>まだの問い</span>${blank.map(s => `<button type="button" data-gb="write" data-id="${v.id}" data-step="${s.k}">${s.l}</button>`).join('')}</div>` : ''}</div></article>
      <div class="gb-two gb-even"><section class="gb-panel"><header><h3>アファメーション</h3><button type="button" class="gb-link gb-end" data-gb="write" data-id="${v.id}" data-step="say">${sayList.length ? '直す' : '書く'}</button></header>${sayList.length ? `<ul class="gb-says">${sayList.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="gb-none">「私は〜している」と言い切る言葉を3本まで。毎日1本 「今日」の一番上に出ます</p>'}</section>${linkPanel(v, f)}</div>
      <button type="button" class="gb-link gb-fdel" data-gb="delVision" data-id="${v.id}">この場面を削除</button>`;
  }
  const visionName = v => { const y = parseYm(v.ym), w = noStop(v.a?.where).split('\n')[0]; return [y ? `${+y.slice(0, 4)}年` : '', w.length > 14 ? `${w.slice(0, 14)}…` : w].filter(Boolean).join(' ') || '書きかけの場面'; };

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
      const pd = n.kind !== 'action' && n.measure !== 'month' && !ev.pay && ev.value != null ? planDay(n, ev.value) : null, gt = `${esc(n.title)} ${span}${pd != null ? `（計画の ${md(Math.floor(pd))} の位置）` : ''}`;
      if (n.kind !== 'action') return `<button type="button" class="gb-g gb-g-${n.kind} gb-s-${ev.status}" data-gb="open" data-id="${n.id}" style="left:${l}px;width:${w}px" title="${gt}" aria-label="${gt}">${pd != null ? `<span style="width:${clamp(X(pd) - l, 0, w)}px"></span>` : ''}</button>${(n.checkpoints || []).map(c => ({ d: dayNum(c.d), v: c.v })).filter(c => c.d != null && c.d >= R.from && c.d <= R.to).map(c => `<i class="gb-dia${ev.value != null && ev.value >= c.v ? ' ok' : ''}" style="left:${X(c.d) + px / 2}px" title="${md(c.d)}：${fmt(c.v, n.unit, true)}"></i>`).join('')}<i class="gb-dia end" style="left:${X(Math.min(e, R.to)) + px}px" title="${md(e)}：${fmt(num(n.target), n.unit, true)}"></i>`;
      const over = ev.status === 'late' ? `<i class="gb-over" style="left:${X(e + 1)}px;width:${Math.max(0, f.ctx.today - e) * px}px"></i>` : '';
      return `${over}<div class="gb-g gb-g-action gb-s-${ev.status}" role="button" tabindex="0" data-gb-bar="${n.id}" style="left:${l}px;width:${w}px" title="${esc(n.title)} ${span}" aria-label="${esc(n.title)} ${span} 進み${ev.pct}%"><span style="width:${ev.pct}%"></span>${w >= [...n.title].length * 11.5 + 18 ? `<em>${esc(n.title)}</em>` : ''}<b data-edge="l"></b><b data-edge="r"></b></div>`;
    };
    const at = new Map(rows.map((r, i) => [r.n.id, i]));
    const deps = rows.filter(r => r.n.dependsOn && at.has(r.n.dependsOn)).map(({ n }) => { const d = f.ix.by.get(n.dependsOn), de = dayNum(d.end), s = dayNum(n.start); if (de == null || s == null) return ''; const x1 = X(de + 1), y1 = at.get(d.id) * ROW + ROW / 2, x2 = X(s), y2 = at.get(n.id) * ROW + ROW / 2, bad = s <= de && !d.done, mx = Math.max(x1 + 8, x2 - 8); return `<path class="${bad ? 'bad' : ''}" d="${x2 >= x1 + 12 ? `M${x1} ${y1}H${mx}V${y2}H${x2 - 2}` : `M${x1} ${y1}h8V${(y1 + y2) / 2}H${x2 - 10}V${y2}H${x2 - 2}`}" marker-end="url(#gb-arrow${bad ? '-bad' : ''})"></path>`; }).join('');
    const none = !rows.some(r => r.n.kind === 'action');
    return `<div class="gb-gtool"><div class="gb-seg" role="group" aria-label="表示の幅">${Object.entries(ZOOM).map(([k, [l]]) => `<button type="button" aria-pressed="${ui.zoom === k}" data-gb="zoom" data-v="${k}">${l}</button>`).join('')}</div><button type="button" class="btn btn-g btn-sm" data-gb="gotoday">今日へ</button>${ui.undo ? '<button type="button" class="btn btn-g btn-sm" data-gb="undo">元に戻す</button>' : ''}<span>${none ? '施策を足すと、ここに帯が並びます' : '帯をつかむと日付を動かせます'}</span></div>
      <div class="gb-gantt" data-gb-scroll="gantt" data-from="${R.from}" data-px="${px}" data-today="${X(f.ctx.today)}"><div class="gb-ginner" style="--w:${W}px"><div class="gb-ghead"><div class="gb-gl">目標・施策</div><div class="gb-gt">${months.join('')}${weeks.join('')}</div></div>
      <div class="gb-gbody">${rows.map(({ n, depth }) => { const ev = f.evs.get(n.id), kids = f.ix.children(n.id).length; return `<div class="gb-grow gb-k-${n.kind}"><div class="gb-gl" style="--d:${Math.min(depth, 4)}">${kids ? `<button type="button" class="gb-tw" data-gb="fold" data-id="${n.id}" aria-expanded="${!ui.collapsed.has(n.id)}" aria-label="${ui.collapsed.has(n.id) ? '開く' : 'たたむ'}">${ui.collapsed.has(n.id) ? '▸' : '▾'}</button>` : '<span class="gb-tw"></span>'}<button type="button" class="gb-gn" data-gb="${n.kind === 'action' ? 'edit' : 'open'}" data-id="${n.id}">${esc(n.title)}</button><i class="gb-dot gb-s-${ev.status}" title="${ev.label || STATUS[ev.status].l}">${STATUS[ev.status].g}</i></div><div class="gb-gt">${barOf(n)}</div></div>`; }).join('')}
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
    openModalLg(`${mhead(esc(n.title))}<div class="gb-modal"><div class="gb-now"><strong>${fmt(ev.value, n.unit)}</strong>${nx && nx.v != null ? `<span>／ ${nx.est ? '目安 ' : ''}${fmt(nx.v, n.unit)}${nx.d != null ? `（${mdy(nx.d, f.ctx.today)}まで）` : ''}</span>` : ''}${chip(ev.status, ev.label)}</div>${ev.pay ? '' : chart(n, f)}${countedView(n, f)}${ev.carry ? `<p class="gb-src">${near(ev.carryEnd, f.ctx.today)} までの余り ${fmt(ev.carry, n.unit)} を足しています</p>` : ''}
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
    const kinds = { kgi: '目標', pay: '入金', kpi: 'KPI', action: '施策' };
    openModalLg(`${mhead(n ? `${kinds[kind]}を編集` : '追加')}<div class="gb-modal" id="gb-form" data-id="${n ? n.id : ''}" data-kind="${kind}" data-end="${esc(v.end)}">
      ${n ? '' : `<div class="gb-seg gb-kind" role="group" aria-label="種類">${Object.entries(kinds).map(([k, l]) => `<button type="button" aria-pressed="${k === kind}" data-gb="kind" data-v="${k}">${l}</button>`).join('')}</div>`}
      ${field('title', '名前', `<input id="gb-e-title" value="${esc(v.title)}" placeholder="例：登録者 1万人" maxlength="80">`)}
      ${field('parent', 'どれに効く？', `<select id="gb-e-parent"><option value="">なし</option>${parents.map(p => `<option value="${p.id}" ${p.id === (n ? n.parentId : preset.parentId) ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select>`)}
      <div class="gb-f2 gb-only-goal">${field('source', '数字の取り方', `<select id="gb-e-source">${opts(SOURCES, v.source)}</select>`)}${field('biz', '事業', `<select id="gb-e-biz">${opts(BIZ, v.biz)}</select>`)}${field('measure', '測り方', `<select id="gb-e-measure">${opts({ level: '期限までに届く', month: '毎月の合計' }, v.measure)}</select>`)}</div>
      <div class="gb-f3 gb-only-goal">${field('target', '目標', `<input id="gb-e-target" inputmode="decimal" value="${n?.target ?? ''}" placeholder="例：1万">`)}${field('unit', '単位', `<input id="gb-e-unit" value="${esc(v.unit)}" list="gb-units" maxlength="8"><datalist id="gb-units"><option>円</option><option>人</option><option>回</option><option>本</option><option>件</option><option>%</option></datalist>`)}${field('sv', '始めの値', `<input id="gb-e-sv" inputmode="decimal" value="${n?.startValue ?? ''}" placeholder="0">`)}</div>
      <div class="gb-f2">${field('start', '始める日', `<input type="date" id="gb-e-start" value="${esc(v.start)}">`)}${field('end', '期限', `<input type="date" id="gb-e-end" value="${esc(v.end)}">`)}${field('cf', '数え始める入金日', `<input type="date" id="gb-e-cf" value="${esc(v.countFrom)}">`)}</div>
      <p class="gb-src" id="gb-e-count" aria-live="polite" hidden></p>
      <div class="gb-only-goal" id="gb-w-cp"><details ${(v.checkpoints || []).length ? 'open' : ''}><summary>途中の目標</summary><textarea id="gb-e-cp" rows="4" placeholder="2027-04-01 300&#10;2027-07-01 1000">${esc((v.checkpoints || []).map(c => `${c.d} ${c.v}`).join('\n'))}</textarea></details></div>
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
    const kind = form.dataset.kind, pay = kind === 'pay', money = kind !== 'action' && MONEY.has(src) && val('gb-e-measure') !== 'month', name = (id, t) => { const el = document.querySelector(`#gb-w-${id}>span`); if (el) el.textContent = t; };
    // 入金＝金額と日付だけ。ほかの欄は決まった値のまま隠す（あとから「編集」で全部出る）
    show('biz', AUTO.has(src) && !pay); show('parent', kind !== 'kgi' && !pay); ['source', 'measure', 'unit', 'sv', 'start', 'cp'].forEach(id => show(id, !pay)); show('cf', money);
    name('target', pay ? 'いくら必要？' : '目標'); name('end', pay ? 'いつまでに？' : '期限');
    const ti = document.getElementById('gb-e-title'), s = dayNum(val('gb-e-cf')) ?? dayNum(val('gb-e-start')), e = dayNum(val('gb-e-end')), out = document.getElementById('gb-e-count');
    if (ti) ti.placeholder = pay ? `空なら「${e == null ? '1/15' : md(e)}までの入金」` : { kgi: '例：登録者 1万人', kpi: '例：週の投稿本数', action: '例：ショートを毎日1本 投稿' }[kind] || '';
    const r = out && money && s != null && e != null && s <= e ? makeCtx().list(src, val('gb-e-biz') || 'all', s, e) : null;
    if (out) { out.hidden = !r; out.textContent = r ? `${spanText([s, e], todayNum())} の${src === 'paid' ? '入金済み' : src === 'profit' ? '利益' : '入金予定'}：${fmt(r.v, '円')}（${r.n}件）` : ''; }
  }
  function setPay(form, on) {
    if (on === (form.dataset.pay === '1')) return; form.dataset.pay = on ? '1' : ''; form.dataset.cf = '';
    const set = (id, x) => { document.getElementById(id).value = x; }; set('gb-e-source', on ? 'sales' : ''); set('gb-e-biz', 'all'); set('gb-e-measure', 'level'); set('gb-e-cf', '');
    if (on) { set('gb-e-unit', '円'); set('gb-e-sv', ''); set('gb-e-cp', ''); set('gb-e-start', dayStr(todayNum())); set('gb-e-end', ''); } else if (form.dataset.kind !== 'action') set('gb-e-end', form.dataset.end);
  }
  // 入金の目標は、期限を選んだら 数え始めの日も入れる（自分で変えた後は触らない）
  function formChange(el) {
    const form = document.getElementById('gb-form'), cf = document.getElementById('gb-e-cf'); if (!form) return;
    if (el === cf) form.dataset.cf = 'hand'; else if (el.id === 'gb-e-end' && form.dataset.kind === 'pay' && form.dataset.cf !== 'hand') cf.value = payFrom(el.value, buildIndex(nodes()).live);
    syncForm();
  }
  const val = id => document.getElementById(id)?.value ?? '';
  function saveNode() {
    const form = document.getElementById('gb-form'); if (!form) return; const id = form.dataset.id, pay = form.dataset.kind === 'pay', kind = pay ? 'kgi' : form.dataset.kind, err = m => { const el = document.getElementById('gb-e-err'); el.textContent = m; el.hidden = false; };
    const end = val('gb-e-end'), start = pay && end && end < val('gb-e-start') ? end : val('gb-e-start');
    if (pay && (parseNum(val('gb-e-target')) == null || dayNum(end) == null)) return err('いくら・いつまで を入れてください');
    const title = text(val('gb-e-title')) || (pay ? `${md(dayNum(end))}までの入金` : ''); if (!title) return err('名前を入れてください');
    if (start && end && start > end) return err('期限が始める日より前になっています');
    const data = { kind, title, start, end, parentId: kind === 'kgi' ? '' : val('gb-e-parent'), memo: text(val('gb-e-memo')) };
    if (kind === 'action') Object.assign(data, { impact: num(val('gb-e-impact')) || 2, effort: num(val('gb-e-effort')) || 2, owner: text(val('gb-e-owner')), whenWhere: text(val('gb-e-ww')), dependsOn: val('gb-e-dep'), progress: clamp(num(val('gb-e-prog')) || 0, 0, 100) });
    else {
      const target = parseNum(val('gb-e-target')), sv = parseNum(val('gb-e-sv')), cp = parseCheckpoints(val('gb-e-cp'));
      if (Number.isNaN(target)) return err('目標は数字で入れてください（例：1万、500000）'); if (Number.isNaN(sv)) return err('始めの値は数字で入れてください');
      if (cp.bad.length) return err(`途中の目標を読めません：${cp.bad[0]}（例：2027-04-01 300）`);
      if (cp.points.some(c => (start && c.d <= start) || (end && c.d >= end))) return err('途中の目標は、始める日と期限の間に入れてください');
      if (!start || !end) return err('始める日と期限を入れてください');
      const cf = MONEY.has(val('gb-e-source')) && val('gb-e-measure') !== 'month' ? val('gb-e-cf') : ''; if (cf && cf > end) return err('数え始める入金日が期限より後になっています');
      Object.assign(data, { countFrom: cf, source: val('gb-e-source'), biz: val('gb-e-biz') || 'all', measure: val('gb-e-measure') || 'level', target, startValue: sv, unit: text(val('gb-e-unit')), checkpoints: cp.points });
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
  /* ───────── 理想の未来：書く窓 ───────── */
  // 入力は窓（body の上）の中だけで持つ。画面の描き直しが来ても、打っている文字は消えない。
  const STEPS = [{ k: 'when', q: 'その未来は いつですか' }, ...SENSES, { k: 'say', q: 'その未来の自分を 言い切ってください' }, { k: 'link', q: '今の自分とつなぎます' }];
  let wiz = null, wizWatch = null;
  function openWrite(id, step) {
    const old = id ? find(id) : null; if (id && !old) return;
    const v = old || { id: `gbf_${uid()}`, kind: 'vision', createdAt: new Date().toISOString(), ym: '', tod: '', a: {}, say: [], goalId: '', wall: '', plan: '', actId: '' };
    let i = STEPS.findIndex(s => s.k === step); if (i < 0) { i = old ? STEPS.findIndex(s => s.k === 'when' ? !futureWhen(v) : s.k === 'say' ? !says(v).length : s.k === 'link' ? !text(v.plan) : !text(v.a?.[s.k])) : 0; if (i < 0) i = 0; }
    wiz = { id: v.id, fresh: old ? null : v, i, dirty: false, touched: false, link: false };
    openModalLg(`<div class="mhdr"><div class="mtitle" id="gb-fw-t"></div><button type="button" class="mclose" data-gb="wizEnd" aria-label="保存して閉じる">✕</button></div><div class="gb-modal gb-fw" id="gb-fw"></div>`, 'gb-fw-ov'); drawStep();
    if (!wizWatch) wizWatch = new MutationObserver(() => { if (wiz && !document.getElementById('gb-fw')) endWiz(); }); wizWatch.observe(document.body, { childList: true });   // 窓の外を押して閉じた時も、✕と同じに終える
  }
  function endWiz() { const v = wizNode(), kept = !!(v && wiz.touched), moved = kept && wiz.link && syncMove(v); wiz = null; wizWatch?.disconnect(); if (kept) commit(moved ? '保存しました。今週の一手に入れました' : '保存しました'); }
  const wizNode = () => wiz && (find(wiz.id) || wiz.fresh);
  function stepBody(s, v) {
    if (s.k === 'when') { const y0 = new Date(todayNum() * DAY), ym = n => `${y0.getUTCFullYear() + n}-${String(y0.getUTCMonth() + 1).padStart(2, '0')}`;
      return `<div class="gb-pick" role="group" aria-label="何年後">${[1, 3, 5, 10].map(n => `<button type="button" aria-pressed="${v.ym === ym(n)}" data-gb="fYear" data-v="${ym(n)}">${n}年後</button>`).join('')}</div><label class="gb-f"><span>年と月</span><input type="month" id="gb-f-ym" data-gb-f="ym" value="${esc(v.ym)}" placeholder="2030-04"></label><div class="gb-pick" role="group" aria-label="時間">${Object.entries(TOD).map(([k, l]) => `<button type="button" aria-pressed="${v.tod === k}" data-gb="fTod" data-v="${k}">${l}</button>`).join('')}</div>`; }
    if (s.k === 'say') return `${[0, 1, 2].map(i => `<label class="gb-sayin"><span>私は</span><input data-gb-f="say" data-i="${i}" aria-label="アファメーション ${i + 1}" value="${esc(v.say?.[i])}" maxlength="60" placeholder="${['例：毎朝 海を見て暮らしている', '例：大切な人との時間を選べている', '例：仲間に仕事を任せている'][i]}"></label>`).join('')}<p class="gb-hint" id="gb-f-hint" aria-live="polite"></p>`;
    if (s.k === 'link') { const goals = goalsOf(buildIndex(nodes())); return `${goals.length ? field('fgoal', 'つながる目標', `<select data-gb-f="goalId"><option value="">選んでください</option>${goals.map(g => `<option value="${g.id}" ${g.id === v.goalId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select>`) : ''}${field('fwall', '一番の壁', `<input data-gb-f="wall" value="${esc(v.wall)}" maxlength="40" placeholder="例：忙しい日は後回しにする">`)}${field('fplan', '壁が出たら こうする', `<input data-gb-f="plan" value="${esc(v.plan)}" maxlength="80" placeholder="例：朝いちばんに10分だけ手をつける">`)}<p class="gb-hint" id="gb-f-hint" aria-live="polite"></p>`; }
    return `<textarea data-gb-f="a" data-k="${s.k}" rows="4" aria-label="${s.q}" placeholder="${s.ph}">${esc(v.a?.[s.k])}</textarea>`;
  }
  function drawStep() {
    const box = document.getElementById('gb-fw'), v = wizNode(); if (!box || !v) return; const s = STEPS[wiz.i], last = wiz.i === STEPS.length - 1;
    document.getElementById('gb-fw-t').textContent = `${wiz.i + 1} / ${STEPS.length}`;
    box.innerHTML = `<div class="gb-fbar" aria-hidden="true"><i style="width:${(wiz.i + 1) / STEPS.length * 100}%"></i></div><h3>${s.q}</h3>${stepBody(s, v)}<div class="gb-mfoot">${wiz.i ? '<button type="button" class="btn btn-g gb-back" data-gb="wizMove" data-v="-1">戻る</button>' : ''}<button type="button" class="btn btn-p" data-gb="${last ? 'wizEnd' : 'wizMove'}" data-v="1">${last ? 'できあがり' : '次へ'}</button></div>`;
    hint(); box.querySelector('textarea,input:not([type=month]),select')?.focus({ preventScroll: true });
  }
  function hint() {
    const el = document.getElementById('gb-f-hint'), v = wizNode(); if (!el || !v) return;
    el.textContent = STEPS[wiz.i].k === 'say' ? ((v.say || []).some(isWish) ? '「〜したい」ではなく「〜している」と言い切ると 今の事になります' : '') : text(v.plan) && !text(v.goalId) && el.parentNode.querySelector('[data-gb-f="goalId"]') ? '目標を選ぶと「今週の一手」に入ります' : '';
  }
  // 打つたびに手元の S へ入れ、保存は 欄を出た時・次へ・閉じた時だけ（変換中に描き直さない・書き込みを増やさない）
  function wizInput(el) {
    const v = wizNode(), k = el.dataset.gbF; if (!v) return;
    if (k === 'a') v.a = { ...(v.a || {}), [el.dataset.k]: el.value }; else if (k === 'say') { const s = [0, 1, 2].map(i => v.say?.[i] || ''); s[Number(el.dataset.i)] = el.value; v.say = s; } else if (k === 'ym') v.ym = parseYm(el.value); else { v[k] = el.value; wiz.link = true; }
    wizTouch(); hint();
  }
  function wizTouch() {
    if (wiz.fresh && !find(wiz.id)) { nodes().push(wiz.fresh); ui.vision = wiz.id; } wiz.fresh = null; wiz.dirty = wiz.touched = true;
    setTimeout(() => { _modalDirty = false; }, 0);
  }
  function wizSave() { if (!wiz || !wiz.dirty) return; wiz.dirty = false; save(); render(); }
  // 「壁が出たらこうする」を今週の一手（施策）にする。会長が消した一手は、押すまで作り直さない
  function syncMove(v, force) {
    const plan = noStop(v.plan), g = find(v.goalId), a = v.actId ? find(v.actId) : null; if (!plan || (!g && goalsOf(buildIndex(nodes())).length)) return false;
    const data = { title: plan, parentId: g ? g.id : '', whenWhere: noStop(v.wall) ? `壁：${noStop(v.wall)}` : '' };
    if (a && !a.done) { Object.assign(a, data); return true; }
    if (!force && v.actId && !(a && a.title !== plan)) return false;
    const t = todayNum(), id = `gb${uid()}`; nodes().push({ id, kind: 'action', ...data, start: dayStr(t), end: dayStr(t + 6), impact: 3, effort: 2, owner: '会長', progress: 0, pinned: true, createdAt: today() }); v.actId = id; return true;
  }
  function openStory(id) {
    const v = find(id); if (!v) return;
    openModalLg(`${mhead('文を直す')}<div class="gb-modal gb-fw"><textarea id="gb-f-story" rows="10" aria-label="物語の文">${esc(storyLines(v).join('\n'))}</textarea><div class="gb-mfoot">${text(v.story) ? `<button type="button" class="btn btn-g gb-back" data-gb="autoStory" data-id="${v.id}">答えから作り直す</button>` : ''}<button type="button" class="btn btn-p" data-gb="saveStory" data-id="${v.id}">保存</button></div></div>`);
  }

  /* ───────── 理想の未来：絵 ───────── */
  // 絵の中身は共有の台帳（shared/mcapp・1件1MiBまで）に入れない。場面ごとに別の文書（shared/goal_vision_<id>）へ置く。
  const pics = new Map(), IMG_MAX = 700000;
  const picDoc = id => fbDb.collection('shared').doc(`goal_vision_${id}`);
  const inTime = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), 20000); })]).finally(() => clearTimeout(t)); };
  const picSrc = v => { const p = v.img && pics.get(v.id); return p && p.at === v.img.at && p.src || ''; };
  function picHtml(v) { const p = pics.get(v.id), src = picSrc(v); return src ? `<img src="${src}" alt="${esc(visionName(v))}の絵">` : `<span>${p && p.at === v.img.at && p.err ? '絵を読み込めませんでした' : '絵を読み込み中'}</span>`; }
  const okSrc = s => typeof s === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);
  async function loadImg(v) {
    const at = v.img?.at, had = pics.get(v.id); if (!at || (had && had.at === at && !had.err)) return; if (had?.err && Date.now() - had.when < 30000) return;
    pics.set(v.id, { at });
    try { const d = await inTime(picDoc(v.id).get()), src = d.exists ? d.data().data : ''; if (!okSrc(src)) throw new Error('no image'); pics.set(v.id, { at, src }); } catch (e) { console.warn('goal vision image:', e?.message || e); pics.set(v.id, { at, err: true, when: Date.now() }); }
    const el = document.querySelector(`[data-gb-pic="${v.id}"]`); if (el) el.innerHTML = picHtml(v);
  }
  async function shrink(file) {
    const bmp = await createImageBitmap(file); let side = 1400, q = 0.85, out = '';
    for (let i = 0; i < 8; i += 1) { const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); out = c.toDataURL('image/jpeg', q); if (out.length <= IMG_MAX) break; if (q > 0.7) q -= 0.08; else side = Math.round(side * 0.8); }
    bmp.close?.(); if (out.length > IMG_MAX) throw new Error('too big'); return out;
  }
  function openPicture(id) {
    const v = find(id); if (!v) return;
    openModalLg(`${mhead('絵にする')}<div class="gb-modal gb-fw" id="gb-fp" data-id="${v.id}"><ol class="gb-psteps"><li><b>文をコピー</b><textarea id="gb-f-prompt" rows="8" aria-label="ChatGPT に貼る文">${esc(imagePrompt(v))}</textarea><div class="gb-acts"><button type="button" class="btn btn-p" data-gb="copyPrompt">コピー</button><a class="btn btn-g" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT を開く</a></div></li><li><b>できた絵を貼る</b><label class="gb-drop" data-gb-drop><input type="file" accept="image/*" id="gb-f-file"><span id="gb-f-drop">ここで貼り付け（⌘V）か 押して選ぶ</span></label></li></ol>${v.img ? `<div class="gb-mfoot"><button type="button" class="btn btn-red" data-gb="delPicture" data-id="${v.id}">絵を外す</button></div>` : ''}</div>`);
  }
  let putting = false;
  async function putPicture(file) {
    const box = document.getElementById('gb-fp'), v = box && find(box.dataset.id), say = m => { const el = document.getElementById('gb-f-drop'); if (el) el.textContent = m; }; if (!v || putting) return;
    if (!file || !/^image\//.test(file.type)) return say('絵のファイルではありません');
    putting = true; say('保存しています');
    try {
      let src; try { src = await shrink(file); } catch (_) { return say('この絵は読めませんでした（PNG か JPEG で試してください）'); }
      const at = Date.now(); await inTime(picDoc(v.id).set({ data: src, at, by: FB_USER?.uid || '' }));
      const now = find(v.id); if (!now) return; now.img = { at }; pics.set(v.id, { at, src }); if (document.getElementById('gb-fp')) closeModal(); commit('絵を入れました');
    } catch (e) { console.warn('goal vision image save:', e?.message || e); say('保存できませんでした。もう一度貼ってください'); } finally { putting = false; }
  }
  const dropPicture = v => { v.img = null; pics.delete(v.id); inTime(picDoc(v.id).delete()).catch(e => console.warn('goal vision image delete:', e?.message || e)); };

  /* ───────── 理想の未来：ひたる時間 ───────── */
  let soak = null;
  function openSoak(id) {
    const v = find(id), plan = v ? soakPlan(v) : []; if (!plan.length || soak) return; const el = document.createElement('div');
    el.id = 'gb-soak'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'ひたる時間');
    el.innerHTML = `<div class="gb-sbg" aria-hidden="true"></div><button type="button" class="gb-sx" data-gb="soakEnd" aria-label="終わる">✕</button><div class="gb-stext" aria-live="polite"><p></p><small></small></div><div class="gb-send" hidden>${text(v.plan) ? `<small>今日の一手</small><p>${esc(noStop(v.plan))}</p>` : '<p>おかえりなさい</p>'}<div><button type="button" data-gb="soakToday">「今日」へ</button><button type="button" data-gb="soakEnd">閉じる</button></div></div><div class="gb-sctl"><button type="button" data-gb="soakStep" data-v="-1" aria-label="前の文">‹</button><button type="button" data-gb="soakPause" id="gb-spause">一時停止</button><button type="button" data-gb="soakStep" data-v="1" aria-label="次の文">›</button></div><div class="gb-sbar" aria-hidden="true"><i></i></div>`;
    document.body.appendChild(el); document.documentElement.classList.add('gb-soaking');
    soak = { el, plan, total: soakTotal(plan), sec: 0, last: performance.now(), paused: false, i: -1, back: document.activeElement, timer: setInterval(tick, 100), id: v.id };
    const bg = () => { const now = find(id), src = now && picSrc(now); if (soak && src) { soak.el.querySelector('.gb-sbg').style.backgroundImage = `url("${src}")`; soak.el.classList.add('has-img'); } }; if (v.img) { bg(); if (!picSrc(v)) loadImg(v).then(bg); }
    document.addEventListener('keydown', soakKey, true); el.querySelector('#gb-spause').focus({ preventScroll: true }); wake(); tick();
  }
  async function wake() { try { const w = await navigator.wakeLock?.request('screen'); if (!soak) w?.release(); else soak.wake = w; } catch (_) { /* 使えない端末ではそのまま */ } }
  function tick() {
    if (!soak) return; const now = performance.now(), dt = (now - soak.last) / 1000; soak.last = now; if (!soak.paused && !document.hidden) soak.sec += Math.min(dt, 1);
    const at = soakAt(soak.plan, soak.sec), box = soak.el.querySelector('.gb-stext'), s = soak.plan[at.i];
    if (at.i !== soak.i) { soak.i = at.i; soak.el.querySelector('.gb-send').hidden = !!s; soak.el.querySelector('.gb-sctl').hidden = !s; box.hidden = !s; if (s) { box.className = `gb-stext k-${s.k}`; box.querySelector('p').textContent = s.t; box.querySelector('small').textContent = s.sub || ''; void box.offsetWidth; } else { clearInterval(soak.timer); soak.el.querySelector('.gb-send button').focus({ preventScroll: true }); } }
    box.classList.toggle('on', at.on); soak.el.querySelector('.gb-sbar i').style.width = `${Math.min(100, soak.sec / soak.total * 100)}%`;
  }
  function soakStep(d) { if (!soak || soak.i >= soak.plan.length) return; const at = soakAt(soak.plan, soak.sec), i = d < 0 && soak.sec - at.from > 2 ? at.i : clamp(at.i + d, 0, soak.plan.length); soak.sec = soak.plan.slice(0, i).reduce((a, x) => a + x.s, 0); soak.i = -1; tick(); }
  function soakPause() { if (!soak || soak.i >= soak.plan.length) return; soak.paused = !soak.paused; soak.el.classList.toggle('paused', soak.paused); document.getElementById('gb-spause').textContent = soak.paused ? 'つづける' : '一時停止'; }
  function endSoak() { if (!soak) return; const o = soak; soak = null; clearInterval(o.timer); document.removeEventListener('keydown', soakKey, true); o.wake?.release?.().catch?.(() => {}); o.el.remove(); document.documentElement.classList.remove('gb-soaking'); if (o.back?.isConnected) o.back.focus({ preventScroll: true }); }
  function soakKey(e) {
    if (!soak) return; const on = e.target.closest?.('#gb-soak button');
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endSoak(); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); soakStep(e.key === 'ArrowLeft' ? -1 : 1); } else if (e.key === ' ' && !on) { e.preventDefault(); soakPause(); }
    else if (e.key === 'Tab') { const b = [...soak.el.querySelectorAll('button')].filter(x => x.offsetParent), i = b.indexOf(document.activeElement); if (!b.length) return; e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); }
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
    write: d => openWrite(d.id, d.step), vision: d => { ui.vision = d.id; render(); },
    wizMove: d => { if (!wiz) return; wizSave(); wiz.i = clamp(wiz.i + Number(d.v), 0, STEPS.length - 1); drawStep(); },
    wizEnd: () => { closeModal(); endWiz(); },
    fYear: d => { const v = wizNode(); if (!v) return; v.ym = d.v; wizTouch(); drawStep(); }, fTod: d => { const v = wizNode(); if (!v) return; v.tod = v.tod === d.v ? '' : d.v; wizTouch(); drawStep(); },
    pushMove: d => { const v = find(d.id); if (!v) return; if (syncMove(v, true)) commit('今週の一手に入れました'); else openWrite(v.id, 'link'); },
    editStory: d => openStory(d.id), autoStory: d => { const v = find(d.id); if (!v) return; v.story = ''; v.storyBase = null; closeModal(); commit('答えから作り直しました'); },
    saveStory: d => { const v = find(d.id); if (!v) return; const auto = autoLines(v).join('\n'), s = splitLines(val('gb-f-story')).join('\n'); if (!s || s === auto) { v.story = ''; v.storyBase = null; } else { v.story = s; v.storyBase = auto; } closeModal(); commit('保存しました'); },
    picture: d => openPicture(d.id), copyPrompt: async () => { const el = document.getElementById('gb-f-prompt'); try { await navigator.clipboard.writeText(el.value); toast('コピーしました'); } catch (_) { el.focus(); el.select(); toast('⌘C でコピーしてください', 'warn'); } },
    delPicture: d => { const v = find(d.id); if (!v || !global.confirm('この絵を外しますか？元には戻せません。')) return; dropPicture(v); closeModal(); commit('絵を外しました'); },
    delVision: d => { const v = find(d.id); if (!v || !global.confirm('この場面を削除しますか？\n「今週の一手」に入れた物は残ります。')) return; if (v.img) dropPicture(v); v.deleted = true; ui.vision = null; commit('削除しました'); },
    soak: d => openSoak(d.id), soakEnd: endSoak, soakPause, soakStep: d => soakStep(Number(d.v)), soakToday: () => { endSoak(); ui.tab = 'today'; keep(); render(); },
    sort: d => { const roots = buildIndex(nodes()).roots; if ((d.v === 'hand') === isByHand(roots)) return; if (d.v === 'date') { roots.forEach(n => { n.byHand = false; }); return commit('日付順にしました'); } if (roots.every(n => num(n.pos) == null)) keepOrder(cardIds()); else roots.forEach(n => { n.byHand = true; }); commit('左上の点をつまんで動かせます'); },
    tab: d => { ui.tab = d.v; ui.ganttX = null; keep(); render(); }, focus: d => { ui.focus = d.v; ui.ganttX = null; ui.mapX = ui.mapY = 0; keep(); render(); }, zoom: d => { ui.zoom = d.v; ui.ganttX = null; keep(); render(); },
    fold: d => { ui.collapsed.has(d.id) ? ui.collapsed.delete(d.id) : ui.collapsed.add(d.id); keep(); render(); }, gotoday: () => { ui.ganttX = null; afterRender(); },
    open: d => openDetail(d.id), edit: d => openEdit(d.id), add: d => openEdit('', { kind: d.kind, parentId: d.parent }), checkin: openCheckin, writeReview: openReview, saveNode, saveReview, template: insertTemplate,
    kind: d => { const form = document.getElementById('gb-form'); form.dataset.kind = d.v; form.querySelectorAll('[data-gb="kind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === d.v))); const e = document.getElementById('gb-e-end'); if (e && d.v === 'action') { document.getElementById('gb-e-start').value = dayStr(todayNum()); e.value = dayStr(todayNum() + 6); } setPay(form, d.v === 'pay'); syncForm(); },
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
    document.addEventListener('change', e => { if (e.target.closest?.('#gb-form')) formChange(e.target); else if (e.target.id === 'gb-f-file') { putPicture(e.target.files?.[0]); e.target.value = ''; } else if (e.target.closest?.('#gb-fw')) wizSave(); });
    document.addEventListener('input', e => { if (e.target.dataset?.gbF && e.target.closest('#gb-fw')) wizInput(e.target); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) wizSave(); });   // 書いている途中でアプリを切り替えても残す
    document.addEventListener('paste', e => { if (!document.getElementById('gb-fp')) return; const it = [...(e.clipboardData?.items || [])].find(x => x.kind === 'file' && /^image\//.test(x.type)); if (it) { e.preventDefault(); putPicture(it.getAsFile()); } });
    ['dragover', 'drop'].forEach(t => document.addEventListener(t, e => { if (!e.target.closest?.('[data-gb-drop]')) return; e.preventDefault(); if (t === 'drop') putPicture(e.dataTransfer?.files?.[0]); }));
    document.addEventListener('keydown', e => { const g = e.target.closest?.('[data-gb-grab]'), step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (!g || !step) return; e.preventDefault(); const ids = cardIds(), i = ids.indexOf(g.dataset.gbGrab), j = i + step; if (i < 0 || j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; const id = g.dataset.gbGrab; keepOrder(ids); commit(); document.querySelector(`[data-gb-grab="${id}"]`)?.focus(); });
    document.addEventListener('keydown', e => { const el = e.target.closest?.('[data-gb-bar]'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEdit(el.dataset.gbBar); } });
    document.addEventListener('pointerdown', onDown); document.addEventListener('pointermove', onMove); document.addEventListener('pointerup', onUp); document.addEventListener('pointercancel', () => { if (card) return cardUp(false); if (drag) { drag = null; render(); } });
    document.addEventListener('click', e => { const el = e.target.closest?.('[data-gb-bar]'); if (el && !dragged) openEdit(el.dataset.gbBar); });
    document.addEventListener('scroll', e => { const k = e.target.dataset?.gbScroll; if (k === 'gantt') ui.ganttX = e.target.scrollLeft; else if (k === 'map') { ui.mapX = e.target.scrollLeft; ui.mapY = e.target.scrollTop; } }, true);
  }

  // value＝実績を読むだけ（例：value('sales','all','2027-01-01','2027-01-31')）
  global.EditflowGoalBoard = { logic, renderPage, ui, actions: A, value: (source, biz, from, to) => makeCtx().auto(source, biz, dayNum(from), dayNum(to)) };
})(typeof window !== 'undefined' ? window : globalThis);
