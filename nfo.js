/* Shows the NFOs listed in nfo.txt. Closed ones are left out. */
(function (root) {
  'use strict';
  var DAY = 86400000, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function date(s) {
    var m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(s || ''); if (!m) return null;
    var t = Date.UTC(+m[3], +m[2] - 1, +m[1]), d = new Date(t);
    return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? t : null;
  }
  // today: midnight of the current day in India, as UTC
  function parse(text, today) {
    return text.replace(/^\uFEFF/, '').split(/\r?\n/).map(function (line) {
      line = line.trim(); if (!line || line[0] === '#') return null;
      var p = line.split('|').map(function (x) { return x.trim(); }), o = date(p[2]), c = date(p[3]);
      if (!p[0] || o === null || c === null || c < o || c < today) return null;
      var n = parseInt((p[4] || '').replace(/\D/g, ''), 10);
      return { name: p[0], cat: p[1] || '', opens: o, closes: c, min: n || 0, link: /^https?:\/\/\S+$/i.test(p[5] || '') ? p[5] : '', open: o <= today, left: Math.round((c - today) / DAY) };
    }).filter(Boolean).sort(function (a, b) { return (b.open - a.open) || (a.open ? a.closes - b.closes : a.opens - b.opens); });
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = parse; return; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function day(t) { var d = new Date(t); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
  function row(n) {
    var when = !n.open ? 'Opens ' + day(n.opens) : n.left === 0 ? 'Closes today' : n.left === 1 ? 'Closes tomorrow' : 'Closes in ' + n.left + ' days';
    return '<li><div><h3>' + esc(n.name) + '</h3><p>' + esc(n.cat) + '</p></div>' +
      '<div><p class="when">' + when + '</p><p>' + day(n.opens) + ' to ' + day(n.closes) + '</p>' + (n.min ? '<p>Minimum ₹' + n.min.toLocaleString('en-IN') + '</p>' : '') + '</div>' +
      '<div class="act"><a class="btn gold" href="https://wa.me/917734922952?text=' + encodeURIComponent('Hello, I want to know more about this NFO: ' + n.name) + '" target="_blank" rel="noopener">Ask about this NFO</a>' +
      (n.link ? '<a href="' + esc(n.link) + '" target="_blank" rel="noopener">Scheme document</a>' : '') + '</div></li>';
  }
  var page = document.getElementById('nfoPage'), home = document.getElementById('nfoHome');
  var ist = new Date(Date.now() + 19800000), today = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  fetch('nfo.txt', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }).then(function (t) {
    var all = parse(t, today), open = all.filter(function (n) { return n.open; }), soon = all.filter(function (n) { return !n.open; });
    if (home && open.length) { home.querySelector('ul').innerHTML = open.slice(0, 3).map(row).join(''); home.hidden = false; }
    if (page) page.innerHTML = '<h2>Open now</h2>' + (open.length ? '<ul class="nfo">' + open.map(row).join('') + '</ul>' : '<p class="intro">We have no open NFO listed today. Message us on WhatsApp and we will tell you what is coming.</p>') +
      (soon.length ? '<h2 class="soon">Opening soon</h2><ul class="nfo">' + soon.map(row).join('') + '</ul>' : '');
  }).catch(function () { if (page) page.innerHTML = '<p class="intro">The NFO list did not load. Refresh the page, or message us on WhatsApp.</p>'; });
})(this);
