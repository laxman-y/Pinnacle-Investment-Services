/* Mutual fund tools for Pinnacle Investment Services.
   NAV history comes from the public MFapi.in service. */
(function (root) {
  'use strict';
  var API = 'https://api.mfapi.in/mf';
  var DAY = 86400000;

  /* ---------- calculations ---------- */
  function parseDMY(s) { var p = s.split('-'); return Date.UTC(+p[2], +p[1] - 1, +p[0]); }
  function parseISO(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function iso(t) { return new Date(t).toISOString().slice(0, 10); }
  function addMonths(t, n) {
    var d = new Date(t), m = d.getUTCMonth() + n, y = d.getUTCFullYear() + Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return Date.UTC(y, m, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
  }
  function toSeries(rows) {
    var s = rows.map(function (r) { return { t: parseDMY(r.date), v: parseFloat(r.nav) }; })
      .filter(function (r) { return r.v > 0 && !isNaN(r.t); })
      .sort(function (a, b) { return a.t - b.t; });
    return s.filter(function (r, i) { return !i || r.t !== s[i - 1].t; });
  }
  // index of first NAV on or after t (s.length if none)
  function from(s, t) {
    var a = 0, b = s.length;
    while (a < b) { var m = (a + b) >> 1; if (s[m].t < t) a = m + 1; else b = m; }
    return a;
  }
  // last NAV on or before t (null if none)
  function upto(s, t) { var i = from(s, t + 1) - 1; return i < 0 ? null : s[i]; }
  function years(a, b) { return (b - a) / DAY / 365; }
  function cagr(a, b, y) { return Math.pow(b / a, 1 / y) - 1; }
  // flows: [{t, a}] money in is negative, money out is positive
  function xirr(flows) {
    var t0 = flows[0].t;
    function npv(r) { return flows.reduce(function (x, f) { return x + f.a / Math.pow(1 + r, years(t0, f.t)); }, 0); }
    var lo = -0.9999, hi = 100;
    if (!(npv(lo) > 0 && npv(hi) < 0)) return null;
    for (var i = 0; i < 200; i++) { var m = (lo + hi) / 2; if (npv(m) > 0) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  function span(s, start, end) {
    var i = from(s, start), last = upto(s, end);
    if (i >= s.length || !last || last.t <= s[i].t) return null;
    return { i: i, first: s[i], last: last };
  }
  function sip(s, o) {
    var r = span(s, o.start, o.end); if (!r) return null;
    var begin = Math.max(o.start, r.first.t), d = new Date(begin), units = 0, invested = 0, flows = [], buys = {};
    var base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), o.day);
    if (base < begin) base = addMonths(base, 1);
    for (var k = 0; ; k++) {
      var due = addMonths(base, k), j = from(s, due);
      if (due > r.last.t || j >= s.length || s[j].t > r.last.t) break;
      buys[j] = (buys[j] || 0) + 1; flows.push({ t: s[j].t, a: -o.amount });
    }
    if (!flows.length) return null;
    var pts = [], start = flows[0].t;
    for (var i = from(s, start); i < s.length && s[i].t <= r.last.t; i++) {
      if (buys[i]) { units += buys[i] * o.amount / s[i].v; invested += buys[i] * o.amount; }
      pts.push({ t: s[i].t, a: units * s[i].v, b: invested });
    }
    var value = units * r.last.v;
    flows.push({ t: r.last.t, a: value });
    return { count: flows.length - 1, invested: invested, value: value, units: units, start: start, end: r.last.t,
      rate: years(start, r.last.t) >= 1 ? xirr(flows) : null, pts: pts };
  }
  function lumpsum(s, o) {
    var r = span(s, o.start, o.end); if (!r) return null;
    var units = o.amount / r.first.v, y = years(r.first.t, r.last.t), pts = [];
    for (var i = r.i; i < s.length && s[i].t <= r.last.t; i++) pts.push({ t: s[i].t, a: units * s[i].v, b: o.amount });
    var value = units * r.last.v;
    return { invested: o.amount, value: value, units: units, start: r.first.t, end: r.last.t, abs: value / o.amount - 1,
      rate: y >= 1 ? cagr(o.amount, value, y) : null, pts: pts };
  }
  function swp(s, o) {
    var r = span(s, o.start, o.end); if (!r) return null;
    var units = o.amount / r.first.v, out = 0, count = 0, k = 1, ended = null, pts = [];
    var flows = [{ t: r.first.t, a: -o.amount }];
    for (var i = r.i; i < s.length && s[i].t <= r.last.t; i++) {
      while (ended === null && s[i].t >= addMonths(r.first.t, k)) {
        var pay = Math.min(o.monthly, units * s[i].v);
        units -= pay / s[i].v; out += pay; count++; k++;
        flows.push({ t: s[i].t, a: pay });
        if (units * s[i].v < 0.01) { units = 0; ended = s[i].t; }
      }
      pts.push({ t: s[i].t, a: units * s[i].v, b: out });
    }
    var value = units * r.last.v; flows.push({ t: r.last.t, a: value });
    return { invested: o.amount, withdrawn: out, count: count, value: value, ended: ended, start: r.first.t, end: r.last.t,
      rate: years(r.first.t, r.last.t) >= 1 ? xirr(flows) : null, pts: pts };
  }
  function stp(sa, sb, o) {
    var start = Math.max(o.start, sa[0].t, sb[0].t), end = Math.min(o.end, sa[sa.length - 1].t, sb[sb.length - 1].t);
    var r = span(sa, start, end); if (!r) return null;
    var ua = o.amount / r.first.v, ub = 0, k = 1, count = 0, moved = 0, done = false, pts = [], q;
    for (var i = r.i; i < sa.length && sa[i].t <= r.last.t; i++) {
      while (!done && sa[i].t >= addMonths(r.first.t, k)) {
        var j = from(sb, sa[i].t);
        if (j >= sb.length) break;
        var pay = Math.min(o.monthly, ua * sa[i].v);
        ua -= pay / sa[i].v; ub += pay / sb[j].v; moved += pay; count++; k++;
        if (ua * sa[i].v < 0.01) { ua = 0; done = true; }
      }
      q = upto(sb, sa[i].t);
      pts.push({ t: sa[i].t, a: ua * sa[i].v + (q ? ub * q.v : 0), b: o.amount });
    }
    var va = ua * r.last.v, vb = ub * upto(sb, r.last.t).v, y = years(r.first.t, r.last.t);
    return { invested: o.amount, value: va + vb, left: va, target: vb, moved: moved, count: count, start: r.first.t, end: r.last.t,
      rate: y >= 1 ? cagr(o.amount, va + vb, y) : null, pts: pts };
  }
  function rolling(s, o) {
    var pts = [], sEnd = Math.min(o.end, s[s.length - 1].t);
    for (var i = from(s, o.start); i < s.length; i++) {
      var due = addMonths(s[i].t, 12 * o.years); if (due > sEnd) break;
      var e = upto(s, due); if (e.t <= s[i].t) continue;
      pts.push({ t: s[i].t, a: cagr(s[i].v, e.v, o.years) });
    }
    if (!pts.length) return null;
    var v = pts.map(function (p) { return p.a; }).sort(function (a, b) { return a - b; }), n = v.length;
    function share(f) { return v.filter(f).length / n; }
    return { n: n, avg: v.reduce(function (a, b) { return a + b; }, 0) / n, min: v[0], max: v[n - 1],
      median: n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2,
      bands: [share(function (x) { return x < 0; }), share(function (x) { return x >= 0 && x < 0.08; }),
        share(function (x) { return x >= 0.08 && x < 0.12; }), share(function (x) { return x >= 0.12; })],
      start: pts[0].t, end: sEnd, pts: pts };
  }
  // months <= 12: plain change; longer: yearly rate
  function trailing(s, end, months) {
    var last = upto(s, end), t = addMonths(last.t, -months), a = upto(s, t);
    if (!a || t - a.t > 10 * DAY) return null;
    return months <= 12 ? last.v / a.v - 1 : cagr(a.v, last.v, months / 12);
  }
  var calc = { toSeries: toSeries, parseISO: parseISO, addMonths: addMonths, xirr: xirr, sip: sip, lumpsum: lumpsum, swp: swp, stp: stp, rolling: rolling, trailing: trailing };
  if (typeof module !== 'undefined' && module.exports) { module.exports = calc; return; }

  /* ---------- helpers ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  function short(n) {
    var a = Math.abs(n);
    return a >= 1e7 ? '₹' + +(n / 1e7).toFixed(2) + ' Cr' : a >= 1e5 ? '₹' + +(n / 1e5).toFixed(2) + ' L' : inr(n);
  }
  function pct(x) { return x === null ? 'Not available' : (x * 100).toFixed(2) + '%'; }
  function rate(x) { return x === null ? 'Needs 1 year or more' : pct(x); }
  function day(t) { var d = new Date(t); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
  function get(url) {
    var c = new AbortController(), timer = setTimeout(function () { c.abort(); }, 20000);
    return fetch(url, { signal: c.signal }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .finally(function () { clearTimeout(timer); });
  }
  var cache = {};
  function load(code) {
    if (!cache[code]) {
      cache[code] = get(API + '/' + code).then(function (j) {
        var s = toSeries(j.data || []); if (s.length < 2) throw new Error('empty'); return s;
      });
      cache[code].catch(function () { delete cache[code]; });
    }
    return cache[code];
  }

  /* ---------- fund search ---------- */
  var picked = {};
  function setupPicker(k) {
    var input = $('fund' + k), list = $('list' + k), timer, turn = 0, items = [], at = -1;
    function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); at = -1; }
    function open() { list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
    function note(t) { items = []; at = -1; list.innerHTML = '<li class="note" role="presentation">' + esc(t) + '</li>'; open(); }
    function choose(i) { picked[k] = { code: items[i].schemeCode, name: items[i].schemeName }; input.value = picked[k].name; close(); clearError(); }
    function mark(i) {
      at = i;
      [].forEach.call(list.children, function (li, n) { li.setAttribute('aria-selected', n === i); if (n === i) { li.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', li.id); } });
    }
    input.addEventListener('input', function () {
      delete picked[k]; clearTimeout(timer); var q = input.value.trim(), mine = ++turn;
      if (q.length < 3) { close(); return; }
      timer = setTimeout(function () {
        note('Searching…');
        get(API + '/search?q=' + encodeURIComponent(q)).then(function (r) {
          if (mine !== turn) return;
          var g = function (x) { return /growth/i.test(x.schemeName) ? 0 : 1; };
          items = (Array.isArray(r) ? r : []).sort(function (a, b) { return g(a) - g(b) || a.schemeName.localeCompare(b.schemeName); });
          var more = items.length > 60; items = items.slice(0, 60);
          if (!items.length) { note('No fund found. Try fewer words, such as the fund house name.'); return; }
          at = -1;
          list.innerHTML = items.map(function (x, i) { return '<li role="option" aria-selected="false" id="opt' + k + i + '">' + esc(x.schemeName) + '</li>'; }).join('') +
            (more ? '<li class="note" role="presentation">Showing the first 60. Type more to narrow it down.</li>' : '');
          open();
        }).catch(function () { if (mine === turn) note('The fund list did not load. Check your connection and type again.'); });
      }, 350);
    });
    input.addEventListener('keydown', function (e) {
      if (list.hidden || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark((at + 1) % items.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark((at + items.length - 1 + (at < 0 ? 1 : 0)) % items.length); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(at < 0 ? 0 : at); }
      else if (e.key === 'Escape') close();
    });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) { var li = e.target.closest('[role=option]'); if (li) choose([].indexOf.call(list.children, li)); });
    input.addEventListener('blur', close);
  }

  /* ---------- chart ---------- */
  var COLORS = ['#1f5a92', '#c07a10', '#0f9a78', '#b0305a'], current = null;
  function nice(lo, hi) {
    var raw = (hi - lo) / 4 || 1, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p, st = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p, t = [];
    for (var v = Math.floor(lo / st) * st; v < hi + st * 0.999; v += st) t.push(Math.abs(v) < st / 1e6 ? 0 : v);
    return t;
  }
  // c: {series:[{name,color,dash,get}], pts, fmt, label}
  function chart(box, c) {
    var step = Math.max(1, Math.ceil(c.pts.length / 400));
    var P = c.pts.filter(function (_, i) { return i % step === 0 || i === c.pts.length - 1; });
    var W = Math.max(280, box.clientWidth), H = W < 500 ? 260 : 340, L = 76, R = 14, T = 14, B = 34;
    var lo = c.zero ? 0 : Infinity, hi = -Infinity;
    P.forEach(function (p) { c.series.forEach(function (s) { var v = s.get(p); if (v < lo) lo = v; if (v > hi) hi = v; }); });
    var ticks = nice(lo, hi); lo = ticks[0]; hi = ticks[ticks.length - 1];
    var t0 = P[0].t, t1 = P[P.length - 1].t;
    var X = function (t) { return L + (W - L - R) * (t - t0) / (t1 - t0 || 1); }, Y = function (v) { return T + (H - T - B) * (hi - v) / (hi - lo); };
    var svg = ticks.map(function (v) {
      return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + (v === 0 ? '#7e93a9' : '#dce5ee') + '"/><text x="' + (L - 10) + '" y="' + (Y(v) + 5) + '" text-anchor="end">' + c.fmt(v) + '</text>';
    }).join('');
    var n = W < 500 ? 2 : 4;
    for (var i = 0; i <= n; i++) {
      var d = new Date(t0 + (t1 - t0) * i / n);
      svg += '<text x="' + X(+d) + '" y="' + (H - 8) + '" text-anchor="' + (i === 0 ? 'start' : i === n ? 'end' : 'middle') + '">' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + '</text>';
    }
    c.series.forEach(function (s) {
      svg += '<path fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round"' + (s.dash ? ' stroke-dasharray="5 4"' : '') + ' d="M' +
        P.map(function (p) { return X(p.t).toFixed(1) + ',' + Y(s.get(p)).toFixed(1); }).join('L') + '"/>';
    });
    box.innerHTML = (c.series.length > 1 ? '<p class="legend">' + c.series.map(function (s) { return '<span><i style="border-top:3px ' + (s.dash ? 'dashed ' : 'solid ') + s.color + '"></i>' + esc(s.name) + '</span>'; }).join('') + '</p>' : '') +
      '<div class="plot"><svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(c.label) + '">' + svg +
      '<line class="cross" y1="' + T + '" y2="' + (H - B) + '" stroke="#4a5d72" visibility="hidden"/></svg><div class="tip" hidden></div></div>';
    var plot = box.querySelector('.plot'), cross = box.querySelector('.cross'), tip = box.querySelector('.tip');
    plot.addEventListener('pointermove', function (e) {
      var x = e.clientX - plot.getBoundingClientRect().left, t = t0 + (x - L) / (W - L - R) * (t1 - t0);
      var j = Math.min(P.length - 1, from(P, t)); if (j > 0 && t - P[j - 1].t < P[j].t - t) j--;
      var p = P[j], px = X(p.t);
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      tip.innerHTML = '<b>' + day(p.t) + '</b>' + c.series.map(function (s) { return '<span><i style="border-top:3px solid ' + s.color + '"></i>' + esc(s.name) + ': <b>' + c.fmtTip(s.get(p)) + '</b></span>'; }).join('');
      tip.hidden = false; tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, px + (px > W / 2 ? -tip.offsetWidth - 12 : 12))) + 'px';
    });
    plot.addEventListener('pointerleave', function () { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }

  /* ---------- tools ---------- */
  var TOOLS = {
    sip: { show: ['A', 'amount', 'day', 'start', 'end'], amount: ['Monthly SIP amount (₹)', '10,000'], intro: 'See what a monthly SIP in any fund would be worth, using its actual past NAVs.' },
    lumpsum: { show: ['A', 'amount', 'start', 'end'], amount: ['Amount invested once (₹)', '1,00,000'], intro: 'See how a one-time investment in any fund would have grown.' },
    swp: { show: ['A', 'amount', 'monthly', 'start', 'end'], amount: ['Amount invested once (₹)', '10,00,000'], monthly: ['Monthly withdrawal (₹)', '6,000'], intro: 'Invest once, withdraw every month, and see what would be left.' },
    stp: { show: ['A', 'B', 'amount', 'monthly', 'start', 'end'], amount: ['Amount invested in the first fund (₹)', '5,00,000'], monthly: ['Monthly transfer (₹)', '20,000'], intro: 'Move money every month from one fund to another. Both funds should normally be from the same fund house.' },
    rolling: { show: ['A', 'years', 'start', 'end'], intro: 'See the range of returns for every possible start date, not just one lucky or unlucky period.' },
    compare: { show: ['A', 'B', 'C', 'D', 'span'], intro: 'Check the latest NAV and past returns of one fund, or compare up to four side by side.' }
  };
  var tool = 'sip', saved = {}, runs = 0;
  function clearError() { $('mfError').textContent = ''; }
  function fail(m, id) { $('mfError').textContent = m; if (id) $(id).focus(); }
  function select(name) {
    ['amount', 'monthly'].forEach(function (f) { if (TOOLS[tool][f]) saved[tool + f] = $(f).value; });
    tool = name; runs++; var T = TOOLS[name];
    [].forEach.call(document.querySelectorAll('[data-tool]'), function (b) { var on = b.dataset.tool === name; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    [].forEach.call(document.querySelectorAll('[data-field]'), function (f) { f.hidden = T.show.indexOf(f.dataset.field) < 0; });
    ['amount', 'monthly'].forEach(function (f) { if (T[f]) { $(f + 'Label').textContent = T[f][0]; $(f).value = saved[name + f] || T[f][1]; } });
    $('labelA').textContent = name === 'stp' ? 'Move money from this fund' : name === 'compare' ? 'First fund' : 'Fund name';
    $('labelB').textContent = name === 'stp' ? 'Move money to this fund' : 'Second fund (optional)';
    $('mfIntro').textContent = T.intro; clearError(); $('results').innerHTML = ''; current = null; $('mfGo').disabled = false; $('mfGo').textContent = 'Show results';
  }
  function num(id) { return parseInt($(id).value.replace(/\D/g, ''), 10) || 0; }
  function stats(rows) { return '<dl class="stats">' + rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>'; }
  function table(cap, head, rows) {
    return '<div class="scroll" tabindex="0" role="region" aria-label="' + esc(cap) + '"><table><caption>' + esc(cap) + '</caption><thead><tr>' + head.map(function (h) { return '<th scope="col">' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return i ? '<td>' + c + '</td>' : '<th scope="row">' + c + '</th>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function yearly(pts, a, b) {
    var rows = [];
    pts.forEach(function (p, i) { var n = pts[i + 1]; if (!n || new Date(n.t).getUTCFullYear() !== new Date(p.t).getUTCFullYear()) rows.push([day(p.t), inr(p.b), inr(p.a)]); });
    return '<details><summary>Show year by year</summary>' + table('Position at the end of each year', ['Date', b, a], rows) + '</details>';
  }
  function show(title, sub, html, ch, after) {
    $('results').innerHTML = '<h2 tabindex="-1">' + title + '</h2><p class="intro">' + sub + '</p>' + html + '<div id="mfChart"></div>' + (after || '') +
      '<div class="next"><p><strong>Want to know if this fund suits your goal?</strong> Past returns alone cannot tell you that. Talk to us before you decide.</p><a class="btn gold" href="https://wa.me/917734922952?text=' +
      encodeURIComponent('Hello, I was using the mutual fund tools on your website and have a question.') + '" target="_blank" rel="noopener">Ask us on WhatsApp</a></div>';
    current = ch; if (ch) chart($('mfChart'), ch);
    $('results').scrollIntoView({ block: 'start' }); $('results').querySelector('h2').focus({ preventScroll: true });
  }
  function two(a, b, pts, label) {
    return { series: [{ name: a, color: COLORS[0], get: function (p) { return p.a; } }, { name: b, color: COLORS[1], dash: true, get: function (p) { return p.b; } }], pts: pts, zero: true, fmt: short, fmtTip: inr, label: label };
  }
  function warnings(funds, S, start) {
    var w = [];
    funds.forEach(function (f, i) {
      var s = S[i], last = s[s.length - 1].t;
      if (start && s[0].t > start + 7 * DAY) w.push(esc(f.name) + ' has NAVs only from ' + day(s[0].t) + ', so the result starts there.');
      if (Date.now() - last > 15 * DAY) w.push('The latest NAV for ' + esc(f.name) + ' is from ' + day(last) + '. The scheme may be closed or merged.');
      if (/idcw|dividend|payout/i.test(f.name) && !/growth/i.test(f.name)) w.push(esc(f.name) + ' pays out income. Those payouts are not counted here, so its returns look lower than they were. Choose the Growth option for a fair result.');
    });
    return w.length ? '<ul class="warn">' + w.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '';
  }
  function run(e) {
    e.preventDefault(); clearError();
    var T = TOOLS[tool], me = tool, keys = ['A', 'B', 'C', 'D'].filter(function (k) { return T.show.indexOf(k) >= 0; });
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], need = k === 'A' || (me === 'stp' && k === 'B');
      if (!picked[k] && (need || $('fund' + k).value.trim())) return fail('Type a fund name and choose it from the list.', 'fund' + k);
    }
    keys = keys.filter(function (k) { return picked[k]; });
    var funds = keys.map(function (k) { return picked[k]; });
    if (funds.some(function (f, i) { return funds.some(function (g, j) { return j < i && g.code === f.code; }); })) return fail('Choose a different fund in each box.');
    var o = { day: +$('day').value, years: +$('years').value };
    if (T.amount) { o.amount = num('amount'); if (o.amount < 100) return fail('Enter an amount of ₹100 or more.', 'amount'); }
    if (T.monthly) { o.monthly = num('monthly'); if (o.monthly < 100) return fail('Enter a monthly amount of ₹100 or more.', 'monthly'); if (o.monthly > o.amount) return fail('The monthly amount must be less than the amount invested.', 'monthly'); }
    if (T.show.indexOf('start') >= 0) {
      if (!$('start').value) return fail('Choose a start date.', 'start');
      if (!$('end').value) return fail('Choose an end date.', 'end');
      o.start = parseISO($('start').value); o.end = parseISO($('end').value);
      if (o.end <= o.start) return fail('The end date must be after the start date.', 'end');
    }
    var mine = ++runs, btn = $('mfGo'); btn.disabled = true; btn.textContent = 'Getting NAVs…';
    Promise.all(funds.map(function (f) { return load(f.code); })).then(function (S) {
      if (mine === runs) render(me, funds, S, o);
    }, function () { if (mine === runs) fail('The NAV history did not load. Please try again in a minute.'); })
      .then(function () { if (mine === runs) { btn.disabled = false; btn.textContent = 'Show results'; } });
  }
  function render(me, funds, S, o) {
    var n = esc(funds[0].name), r, s = S[0], w = warnings(funds, S, o.start), none = 'There are not enough NAVs between these dates. Choose an earlier start date or another fund.';
    var dates = function (r) { return day(r.start) + ' to ' + day(r.end); };
    if (me === 'sip') {
      r = sip(s, o); if (!r) return fail(none, 'start');
      show(inr(r.invested) + ' became ' + inr(r.value), 'SIP of ' + inr(o.amount) + ' a month in ' + n + ', ' + dates(r) + '.',
        w + stats([['Instalments', r.count], ['Amount invested', inr(r.invested)], ['Gain or loss', inr(r.value - r.invested)], ['Yearly return (XIRR)', rate(r.rate)]]),
        two('Value', 'Amount invested', r.pts, 'Value of the SIP against the amount invested'), yearly(r.pts, 'Value', 'Invested'));
    } else if (me === 'lumpsum') {
      r = lumpsum(s, o); if (!r) return fail(none, 'start');
      show(inr(r.invested) + ' became ' + inr(r.value), 'Invested once in ' + n + ', ' + dates(r) + '.',
        w + stats([['Amount invested', inr(r.invested)], ['Gain or loss', inr(r.value - r.invested)], ['Total return', pct(r.abs)], ['Yearly return (CAGR)', rate(r.rate)]]),
        two('Value', 'Amount invested', r.pts, 'Value of the investment against the amount invested'), yearly(r.pts, 'Value', 'Invested'));
    } else if (me === 'swp') {
      r = swp(s, o); if (!r) return fail(none, 'start');
      show(r.ended ? 'The money ran out on ' + day(r.ended) : inr(r.value) + ' left after withdrawing ' + inr(r.withdrawn), inr(o.amount) + ' in ' + n + ', withdrawing ' + inr(o.monthly) + ' a month, ' + dates(r) + '.',
        w + stats([['Amount invested', inr(r.invested)], ['Withdrawals made', r.count], ['Total withdrawn', inr(r.withdrawn)], ['Value left', inr(r.value)], ['Yearly return (XIRR)', rate(r.rate)]]),
        two('Value left', 'Total withdrawn', r.pts, 'Value left against total withdrawn'), yearly(r.pts, 'Value left', 'Withdrawn'));
    } else if (me === 'stp') {
      r = stp(s, S[1], o); if (!r) return fail(none, 'start');
      show(inr(r.invested) + ' became ' + inr(r.value), 'Moving ' + inr(o.monthly) + ' a month from ' + n + ' to ' + esc(funds[1].name) + ', ' + dates(r) + '.',
        w + stats([['Transfers made', r.count], ['Total moved', inr(r.moved)], ['Left in first fund', inr(r.left)], ['Value in second fund', inr(r.target)], ['Yearly return (CAGR)', rate(r.rate)]]),
        two('Total value', 'Amount invested', r.pts, 'Total value against the amount invested'), yearly(r.pts, 'Total value', 'Invested'));
    } else if (me === 'rolling') {
      r = rolling(s, o); if (!r) return fail('This fund needs at least ' + o.years + ' years of NAVs between these dates. Choose an earlier start date or a shorter period.', 'start');
      show('Average ' + o.years + '-year return: ' + pct(r.avg) + ' a year', n + ', measured from ' + r.n.toLocaleString('en-IN') + ' start dates, ' + dates(r) + '.',
        w + stats([['Lowest', pct(r.min)], ['Middle (median)', pct(r.median)], ['Highest', pct(r.max)], ['Times it lost money', pct(r.bands[0])]]),
        { series: [{ name: o.years + '-year return a year', color: COLORS[0], get: function (p) { return p.a; } }], pts: r.pts, zero: true, fmt: function (v) { return +(v * 100).toFixed(1) + '%'; }, fmtTip: pct, label: 'Rolling return for each start date' },
        '<p class="fine">Each point is the yearly return if you had invested on that date and held for ' + o.years + (o.years > 1 ? ' years.' : ' year.') + '</p>' +
        table('How often each return happened', ['Yearly return', 'Share of start dates'], [['Below 0%', pct(r.bands[0])], ['0% to 8%', pct(r.bands[1])], ['8% to 12%', pct(r.bands[2])], ['12% and above', pct(r.bands[3])]]));
    } else {
      var end = Math.min.apply(null, S.map(function (x) { return x[x.length - 1].t; })), sp = +$('span').value;
      var begin = Math.max.apply(null, S.map(function (x) { return x[0].t; }).concat(sp ? [addMonths(end, -12 * sp)] : []));
      if (begin >= end) return fail('These funds were never running at the same time, so they cannot be compared.');
      var base = S.map(function (x) { return x[from(x, begin)].v; }), pts = [];
      for (var i = from(s, begin); i < s.length && s[i].t <= end; i++) {
        var v = S.map(function (x, j) { var q = upto(x, s[i].t); return q ? 100 * q.v / base[j] : 100; }); pts.push({ t: s[i].t, v: v });
      }
      var names = funds.map(function (f) { return f.name; });
      var row = function (label, m) { return [label].concat(S.map(function (x) { return pct(trailing(x, end, m)); })); };
      show(funds.length > 1 ? 'Fund comparison' : n, 'Returns up to ' + day(end) + '. Periods over 1 year are yearly returns (CAGR).',
        w + table('NAV and past returns', [''].concat(names), [
          ['NAV on ' + day(end)].concat(S.map(function (x) { return '₹' + upto(x, end).v.toFixed(4); })),
          row('3 months', 3), row('6 months', 6), row('1 year', 12), row('3 years', 36), row('5 years', 60), row('10 years', 120),
          ['Since NAV records began'].concat(S.map(function (x) { var y = years(x[0].t, end); return (y >= 1 ? pct(cagr(x[0].v, upto(x, end).v, y)) : pct(upto(x, end).v / x[0].v - 1)) + '<small>from ' + day(x[0].t) + '</small>'; }))
        ]) + '<h3 class="gap">How ₹100 changed from ' + day(begin) + '</h3>',
        { series: names.map(function (x, j) { return { name: x, color: COLORS[j], get: function (p) { return p.v[j]; } }; }), pts: pts, fmt: function (v) { return '₹' + +v.toFixed(1); }, fmtTip: function (v) { return '₹' + v.toFixed(2); }, label: 'Growth of 100 rupees in each fund' });
    }
  }

  /* ---------- start ---------- */
  ['A', 'B', 'C', 'D'].forEach(setupPicker);
  var now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  $('end').value = iso(today); $('end').max = $('start').max = iso(today); $('start').value = iso(addMonths(today, -60));
  ['amount', 'monthly'].forEach(function (f) { $(f).addEventListener('input', function () { var d = this.value.replace(/\D/g, '').slice(0, 11); this.value = d ? (+d).toLocaleString('en-IN') : ''; }); });
  [].forEach.call(document.querySelectorAll('[data-tool]'), function (b) { b.addEventListener('click', function () { select(b.dataset.tool); history.replaceState(null, '', '#' + b.dataset.tool); }); });
  function hash() { var h = location.hash.slice(1); if (TOOLS[h]) select(h); }
  select('sip'); hash(); addEventListener('hashchange', hash);
  $('mfForm').addEventListener('submit', run);
  var rz; addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (current && $('mfChart')) chart($('mfChart'), current); }, 150); });
})(this);
