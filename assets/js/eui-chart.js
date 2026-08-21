// Benchmark chart renderer for the EUI / ECI calculator.
//
// Pure string building — takes a model, returns SVG / LaTeX / prose. No DOM and
// no charting library: the benchmark-marker form is specific enough that
// hand-drawn SVG is shorter than bending a general chart library into shape, and
// it means the TikZ export reuses the exact same geometry instead of
// approximating a screenshot. Attaches window.EUIChart.
//
// TWO ROW FORMS, chosen per benchmark row:
//   * benchmark  — ITAC publishes ONE value per industry per index. The row
//                  shows that value as a tick, the facility as a marker, and
//                  the gap between them. No percentile: one point is not a
//                  distribution.
//   * range      — if a benchmark set ever carries low/high (e.g. built from
//                  our own assessment history), the row becomes the familiar
//                  low-median-high bar with an optional quartile band.
//
// NO CLIENT-IDENTIFYING TEXT IS EVER DRAWN INTO THE FIGURE. Per ITAC report
// guidance the facility name must not appear in the report; the page shows it
// above the chart instead, and the analyst writes their own text underneath.
(function () {

  const M = (typeof window !== 'undefined' && window.EUIMetrics) || null;

  // `unit` is the fallback label for an index with no benchmark row — the cost
  // index has none, because ITAC publishes no cost benchmark, and it still has
  // to render with its units in the readout.
  const METRICS = [
    { key: 'area_eui',   label: 'Energy per Floor Area',  short: 'Area EUI',   unit: 'kBtu/ft2-yr',       denom: 'floorArea', denomName: 'floor area' },
    { key: 'worker_eui', label: 'Energy per Worker',      short: 'Worker EUI', unit: 'MMBtu/employee-yr', denom: 'employees', denomName: 'employee count' },
    { key: 'sales_eui',  label: 'Energy per $1000 Sales', short: 'Sales EUI',  unit: 'kBtu/$',            denom: 'sales',     denomName: 'annual sales' },
    { key: 'eci',        label: 'Energy Cost Index',      short: 'ECI',        unit: '$/ft2-yr',          denom: 'floorArea', denomName: 'floor area' }
  ];

  // UConn ITAC Design System tokens, resolved to literals because the exported
  // figure has to stand alone in a LaTeX document with no stylesheet.
  const PRINT = {
    bg: '#ffffff', track: '#eef0f4', band: '#d6e0fa', median: '#0d1426',
    ink: '#0d1426', muted: '#6b7385', rule: '#c7ccd6',
    good: '#20bf55', mid: '#ff7700', poor: '#db2955'
  };
  const SCREEN_DARK = {
    bg: 'transparent', track: 'rgba(210,216,230,0.09)', band: 'rgba(88,140,240,0.30)',
    median: 'rgba(226,230,240,0.85)', ink: 'rgba(226,230,240,0.88)', muted: 'rgba(226,230,240,0.55)',
    rule: 'rgba(226,230,240,0.14)',
    good: '#3ad46f', mid: '#ff9433', poor: '#f0567c'
  };

  // --- type scale ----------------------------------------------------------
  //
  // ITAC graph standard: minimum 10 pt for axis labels, 8 pt for tick labels.
  // The figure is 980 units wide and lands at \linewidth (~6.5 in), so one unit
  // renders at 6.5/980 in = 0.477 pt. Everything below is sized from that:
  // 17 units = 8.1 pt (tick floor), 22 units = 10.5 pt (axis-label floor).
  const FS = {
    title: 26,     // 12.4 pt
    sub: 18,       //  8.6 pt
    rowLabel: 22,  // 10.5 pt — axis label
    rowUnit: 17,   //  8.1 pt
    rowNote: 17,   //  8.1 pt
    tick: 17,      //  8.1 pt — tick floor
    value: 19,     //  9.1 pt
    legend: 17,    //  8.1 pt
    footer: 17     //  8.1 pt
  };

  // --- formatting ----------------------------------------------------------

  function group(v, dp) {
    return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }

  function fmtEnergy(v) { return (v == null || !isFinite(v)) ? '-' : group(v, 0); }
  function fmtMoney(v) { return (v == null || !isFinite(v)) ? '-' : '$' + group(v, 0); }

  function fmtIndex(v, unit) {
    if (v == null || !isFinite(v)) return '-';
    return (/^\$/.test(unit || '') ? '$' : '') + group(v, 1);
  }

  function fmtRate(v, per) {
    if (v == null || !isFinite(v)) return '-';
    return '$' + group(v, per === 'kWh' ? 4 : 2) + '/' + per;
  }

  // "20.7% below benchmark" reads better than a bare ratio.
  function fmtGap(rel) {
    if (rel == null || !isFinite(rel)) return null;
    const pct = Math.abs(rel) * 100;
    const dp = pct < 10 ? 1 : 0;
    return group(pct, dp) + '% ' + (rel > 0 ? 'above' : 'below');
  }

  function ordinal(n) {
    n = Math.round(n);
    const t = n % 100;
    if (t >= 11 && t <= 13) return n + 'th';
    return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  }

  function prettyUnit(u) {
    return String(u || '').replace(/ft2/g, 'ft²').replace(/-yr/g, '·yr');
  }

  function unitPhrase(u) {
    return /^\$/.test(u) ? 'per ' + prettyUnit(u).replace(/^\$\//, '') : prettyUnit(u);
  }

  function esc(s) {
    return String(s).replace(/[&<>]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
    });
  }

  function tex(s) {
    return String(s)
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}');
  }

  function texUnit(u) {
    return tex(String(u || '').replace(/-yr/g, '/yr')).replace(/ft2/g, 'ft\\textsuperscript{2}');
  }

  const r1 = function (n) { return Math.round(n * 10) / 10; };

  // --- model ---------------------------------------------------------------

  function buildModel(opts) {
    const rows = [];
    (opts.selected || []).forEach(function (key) {
      const meta = metaFor(key);
      const b = M.lookup(opts.benchmarks, opts.industry, key);
      const v = opts.values ? opts.values[key] : null;
      if (!meta || !b || v == null || !isFinite(v)) return;
      rows.push({
        meta: meta, b: b, value: v, unit: b.unit || '',
        ranged: M.hasRange(b),
        pct: M.percentile(v, b),
        rel: M.relativeToBenchmark(v, b),
        rate: M.rating(v, b),
        savingsToMedian: M.savingsToTarget(key, v, b.median, opts.denominators),
        savingsToP25: b.p25 == null ? null : M.savingsToTarget(key, v, b.p25, opts.denominators)
      });
    });
    return {
      rows: rows,
      title: opts.title || 'Energy Benchmarking Summary',
      showTitle: opts.showTitle !== false,
      industry: opts.industry || '',
      naics: rows.length ? (rows[0].b.naics || '') : '',
      denominators: opts.denominators || {},
      showIQR: opts.showIQR !== false,
      dataSource: rows.length ? (rows[0].b.source || 'unspecified source') : '',
      dataYear: rows.length ? (rows[0].b.year || '') : '',
      dataNote: opts.dataNote || ''
    };
  }

  function metaFor(key) {
    let found = null;
    METRICS.forEach(function (m) { if (m.key === key) found = m; });
    return found;
  }

  // --- geometry ------------------------------------------------------------

  const W = 980, PAD_L = 372, PAD_R = 78, ROW_H = 148, HEAD = 76, FOOT = 100;
  const BAR_H = 30;

  // Ranged rows: domain covers the peer range, stretched to include the
  // facility, clamped so one outlier cannot squash the bar into a sliver.
  // Benchmark rows: domain spans the benchmark and the facility with generous
  // padding, so the gap between them is the visual subject.
  function scaleFor(b, value) {
    const x0 = PAD_L, x1 = W - PAD_R;
    let lo, hi, offHi = false, offLo = false;

    if (M.hasRange(b)) {
      const lo0 = b.low, hi0 = b.high;
      const span = (hi0 - lo0) || Math.abs(hi0) || 1;
      lo = Math.min(lo0, value); hi = Math.max(hi0, value);
      const capHi = hi0 + span * 0.55, capLo = lo0 - span * 0.55;
      if (hi > capHi) { hi = capHi; offHi = true; }
      if (lo < capLo) { lo = capLo; offLo = true; }
      const pad = (hi - lo) * 0.05;
      lo -= pad; hi += pad;
    } else {
      const lo0 = Math.min(b.median, value), hi0 = Math.max(b.median, value);
      let span = hi0 - lo0;
      if (!(span > 0)) span = Math.abs(b.median) * 0.25 || 1;
      const pad = span * 0.55;
      lo = Math.max(0, lo0 - pad);
      hi = hi0 + pad;
    }

    return {
      lo: lo, hi: hi, offHi: offHi, offLo: offLo, x0: x0, x1: x1,
      f: function (t) { return x0 + (t - lo) / ((hi - lo) || 1) * (x1 - x0); }
    };
  }

  // Benchmark rows share ONE axis, in multiples of each row's own benchmark.
  //
  // Scaling each row to its own two points would put the marker and the tick at
  // the same place on every row regardless of the gap — a 6% miss would look
  // identical to a 21% miss. Plotting every row against a common "% of
  // benchmark" axis is what makes the gaps comparable down the figure, and it
  // is the axis the rows are actually sharing.
  function ratioDomain(rows) {
    const ratios = rows.filter(function (r) { return !r.ranged && r.b.median > 0; })
      .map(function (r) { return r.value / r.b.median; });
    if (!ratios.length) return null;
    let lo = Math.min(1, Math.min.apply(null, ratios));
    let hi = Math.max(1, Math.max.apply(null, ratios));
    const pad = Math.max(0.10, (hi - lo) * 0.30);
    return { lo: Math.max(0, lo - pad), hi: hi + pad };
  }

  function ratioScale(rd) {
    const x0 = PAD_L, x1 = W - PAD_R;
    return {
      x0: x0, x1: x1,
      f: function (t) { return x0 + (t - rd.lo) / ((rd.hi - rd.lo) || 1) * (x1 - x0); }
    };
  }

  // 4-7 ticks on a round step, always including 100%.
  function ratioTicks(rd) {
    const steps = [0.05, 0.1, 0.2, 0.25, 0.5, 1];
    const span = rd.hi - rd.lo;
    let step = steps[steps.length - 1];
    for (let i = 0; i < steps.length; i++) {
      if (span / steps[i] <= 7) { step = steps[i]; break; }
    }
    const out = [];
    for (let t = Math.ceil(rd.lo / step) * step; t <= rd.hi + 1e-9; t += step) {
      out.push(Math.round(t * 1000) / 1000);
    }
    return out;
  }

  // --- SVG -----------------------------------------------------------------

  function renderSVG(model, options) {
    const pal = (options && options.palette === 'dark') ? SCREEN_DARK : PRINT;
    const rows = model.rows;
    // The shared % axis sits below the plot block and needs its own band.
    const needsAxis = rows.some(function (r) { return !r.ranged; });
    // Dropping the title reclaims its band; the subtitle slides up into it.
    const head = model.showTitle === false ? HEAD - 32 : HEAD;
    const plotBottom = head + Math.max(rows.length, 1) * ROW_H;
    const axisY = needsAxis ? plotBottom + 6 : null;
    const H = plotBottom + FOOT + (needsAxis ? 30 : 0);
    const P = [];
    const mono = ' font-family="DM Mono, ui-monospace, monospace"';

    P.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H +
      '" viewBox="0 0 ' + W + ' ' + H + '" font-family="DM Sans, Helvetica, Arial, sans-serif">');
    P.push('<rect width="' + W + '" height="' + H + '" fill="' + pal.bg + '"/>');
    if (model.showTitle !== false) {
      P.push('<text x="24" y="34" font-size="' + FS.title + '" font-weight="700" fill="' + pal.ink + '">' +
        esc(model.title) + '</text>');
    }
    // Industry, never the client — this line identifies what is being compared
    // against, so it stays even when the title is off.
    P.push('<text x="24" y="' + (model.showTitle === false ? 28 : 34 + FS.sub + 8) +
      '" font-size="' + FS.sub + '" fill="' + pal.muted + '">' +
      'Compared with the ' + esc(model.industry) + ' benchmark' +
      (model.naics ? ' (NAICS ' + esc(model.naics) + ')' : '') + '</text>');

    if (!rows.length) {
      P.push('<text x="24" y="' + (head + 40) + '" font-size="' + FS.rowLabel + '" fill="' + pal.muted +
        '">Choose a peer group and enter at least one facility value.</text></svg>');
      return P.join('');
    }

    // Shared "% of benchmark" axis for every benchmark row, so the gaps are
    // comparable down the figure instead of every row looking alike.
    const rd = ratioDomain(rows);
    const rs = rd ? ratioScale(rd) : null;

    rows.forEach(function (r, i) {
      const y0 = head + i * ROW_H;
      const yc = y0 + 78, barY = yc - BAR_H / 2;
      const useRatio = !r.ranged && rs;
      const s = useRatio ? rs : scaleFor(r.b, r.value);
      const col = pal[r.rate];
      const xMed = useRatio ? rs.f(1) : s.f(r.b.median);
      const xV = useRatio
        ? rs.f(Math.max(rd.lo, Math.min(rd.hi, r.value / r.b.median)))
        : s.f(Math.max(s.lo, Math.min(s.hi, r.value)));
      const lY = barY + BAR_H + 24;

      if (i) P.push('<line x1="24" y1="' + (y0 + 2) + '" x2="' + (W - 24) + '" y2="' + (y0 + 2) +
        '" stroke="' + pal.rule + '" stroke-width="1"/>');

      // ---- left label block
      P.push('<text x="' + (PAD_L - 24) + '" y="' + (yc - 6) + '" text-anchor="end" font-size="' + FS.rowLabel +
        '" font-weight="600" fill="' + pal.ink + '">' + esc(r.meta.label) + '</text>');
      P.push('<text x="' + (PAD_L - 24) + '" y="' + (yc + 18) + '" text-anchor="end" font-size="' + FS.rowUnit + '"' +
        mono + ' fill="' + pal.muted + '">' + esc(prettyUnit(r.unit)) + '</text>');
      const note = r.ranged
        ? (r.pct != null ? ordinal(r.pct) + ' percentile of peers' : '')
        : (fmtGap(r.rel) ? fmtGap(r.rel) + ' benchmark' : '');
      if (note) {
        P.push('<text x="' + (PAD_L - 24) + '" y="' + (yc + 42) + '" text-anchor="end" font-size="' + FS.rowNote +
          '" fill="' + col + '">' + esc(note) + '</text>');
      }

      if (r.ranged) {
        // ---- range form: low-high track, optional quartile band, median tick
        const xLo = s.f(r.b.low), xHi = s.f(r.b.high);
        P.push('<rect x="' + r1(xLo) + '" y="' + barY + '" width="' + r1(Math.max(1, xHi - xLo)) +
          '" height="' + BAR_H + '" rx="3" fill="' + pal.track + '"/>');
        if (model.showIQR && r.b.p25 != null && r.b.p75 != null) {
          const a = s.f(r.b.p25), c = s.f(r.b.p75);
          P.push('<rect x="' + r1(a) + '" y="' + barY + '" width="' + r1(Math.max(1, c - a)) +
            '" height="' + BAR_H + '" rx="3" fill="' + pal.band + '"/>');
        }
        [xLo, xHi].forEach(function (x) {
          P.push('<line x1="' + r1(x) + '" y1="' + (barY - 5) + '" x2="' + r1(x) + '" y2="' + (barY + BAR_H + 5) +
            '" stroke="' + pal.median + '" stroke-width="1.5"/>');
        });
        P.push('<line x1="' + r1(xMed) + '" y1="' + (barY - 9) + '" x2="' + r1(xMed) + '" y2="' + (barY + BAR_H + 9) +
          '" stroke="' + pal.median + '" stroke-width="3"/>');
        P.push('<text x="' + r1(xLo) + '" y="' + lY + '" text-anchor="start" font-size="' + FS.tick + '"' + mono +
          ' fill="' + pal.muted + '">' + esc(fmtIndex(r.b.low, r.unit)) + '</text>');
        P.push('<text x="' + r1(xHi) + '" y="' + lY + '" text-anchor="end" font-size="' + FS.tick + '"' + mono +
          ' fill="' + pal.muted + '">' + esc(fmtIndex(r.b.high, r.unit)) + '</text>');
        const nearEdge = (xMed - xLo < 90) || (xHi - xMed < 90);
        P.push('<text x="' + r1(xMed) + '" y="' + (nearEdge ? lY + 21 : lY) + '" text-anchor="middle" font-size="' +
          FS.tick + '" font-weight="600"' + mono + ' fill="' + pal.median + '">median ' +
          esc(fmtIndex(r.b.median, r.unit)) + '</text>');
      } else {
        // ---- benchmark form: shared % axis, benchmark tick, gap to the facility
        ratioTicks(rd).forEach(function (t) {
          const gx = rs.f(t);
          if (Math.abs(t - 1) < 1e-9) return;   // the benchmark gets its own tick
          P.push('<line x1="' + r1(gx) + '" y1="' + (yc - 26) + '" x2="' + r1(gx) + '" y2="' + (yc + 26) +
            '" stroke="' + pal.rule + '" stroke-width="1" stroke-dasharray="2 4"/>');
        });
        P.push('<line x1="' + s.x0 + '" y1="' + yc + '" x2="' + s.x1 + '" y2="' + yc +
          '" stroke="' + pal.rule + '" stroke-width="1.5"/>');
        const gapLo = Math.min(xMed, xV), gapHi = Math.max(xMed, xV);
        P.push('<rect x="' + r1(gapLo) + '" y="' + (yc - 7) + '" width="' + r1(Math.max(1, gapHi - gapLo)) +
          '" height="14" rx="2" fill="' + col + '" fill-opacity="0.22"/>');
        P.push('<line x1="' + r1(xMed) + '" y1="' + (yc - 20) + '" x2="' + r1(xMed) + '" y2="' + (yc + 20) +
          '" stroke="' + pal.median + '" stroke-width="3"/>');
        const anchorB = xMed > W - PAD_R - 130 ? 'end' : (xMed < PAD_L + 110 ? 'start' : 'middle');
        P.push('<text x="' + r1(xMed) + '" y="' + lY + '" text-anchor="' + anchorB + '" font-size="' + FS.tick +
          '" font-weight="600"' + mono + ' fill="' + pal.median + '">benchmark ' +
          esc(fmtIndex(r.b.median, r.unit)) + '</text>');
      }

      // ---- facility marker (identical in both forms)
      const my = barY - 22;
      P.push('<line x1="' + r1(xV) + '" y1="' + my + '" x2="' + r1(xV) + '" y2="' + (yc + (r.ranged ? BAR_H / 2 + 2 : 12)) +
        '" stroke="' + col + '" stroke-width="2.5"/>');
      const beyondHi = s.offHi && r.b.high != null && r.value > r.b.high;
      const beyondLo = s.offLo && r.b.low != null && r.value < r.b.low;
      if (beyondHi || beyondLo) {
        const dir = beyondHi ? 1 : -1;
        P.push('<path d="M ' + r1(xV) + ' ' + (my - 12) + ' L ' + r1(xV + dir * 17) + ' ' + my +
          ' L ' + r1(xV) + ' ' + (my + 12) + ' Z" fill="' + col + '"/>');
      } else {
        P.push('<path d="M ' + r1(xV) + ' ' + (my - 12) + ' L ' + r1(xV + 12) + ' ' + my +
          ' L ' + r1(xV) + ' ' + (my + 12) + ' L ' + r1(xV - 12) + ' ' + my + ' Z" fill="' + col + '"/>');
      }
      const anchor = xV > W - PAD_R - 110 ? 'end' : (xV < PAD_L + 90 ? 'start' : 'middle');
      P.push('<text x="' + r1(xV) + '" y="' + (my - 20) + '" text-anchor="' + anchor + '" font-size="' + FS.value +
        '" font-weight="700"' + mono + ' fill="' + col + '">' + esc(fmtIndex(r.value, r.unit)) + '</text>');
    });

    // ---- shared % axis for the benchmark rows
    // ITAC: "every axis must be labeled with quantity and units".
    if (rs && axisY != null) {
      const ay = axisY;
      ratioTicks(rd).forEach(function (t) {
        P.push('<text x="' + r1(rs.f(t)) + '" y="' + ay + '" text-anchor="middle" font-size="' + FS.tick + '"' +
          mono + ' fill="' + (Math.abs(t - 1) < 1e-9 ? pal.median : pal.muted) + '">' +
          Math.round(t * 100) + '%</text>');
      });
      P.push('<text x="' + (PAD_L - 24) + '" y="' + ay + '" text-anchor="end" font-size="' + FS.tick +
        '" fill="' + pal.muted + '">% of ITAC benchmark</text>');
    }

    // ---- legend and provenance
    const anyRanged = rows.some(function (r) { return r.ranged; });
    const fy = plotBottom + 34 + (needsAxis ? 30 : 0);
    P.push('<line x1="24" y1="' + (fy - 26) + '" x2="' + (W - 24) + '" y2="' + (fy - 26) +
      '" stroke="' + pal.rule + '" stroke-width="1"/>');
    let lx = 26;
    function legend(draw, text) {
      P.push(draw(r1(lx)));
      P.push('<text x="' + r1(lx + 28) + '" y="' + (fy + 6) + '" font-size="' + FS.legend + '" fill="' + pal.muted +
        '">' + esc(text) + '</text>');
      lx += 46 + text.length * 9.8;
    }
    if (anyRanged) {
      legend(function (x) { return '<rect x="' + x + '" y="' + (fy - 8) + '" width="20" height="15" rx="2" fill="' + pal.track + '"/>'; }, 'peer range');
      if (model.showIQR) legend(function (x) { return '<rect x="' + x + '" y="' + (fy - 8) + '" width="20" height="15" rx="2" fill="' + pal.band + '"/>'; }, '25th-75th pct');
      legend(function (x) { return '<line x1="' + (x + 10) + '" y1="' + (fy - 10) + '" x2="' + (x + 10) + '" y2="' + (fy + 9) + '" stroke="' + pal.median + '" stroke-width="3"/>'; }, 'peer median');
    } else {
      legend(function (x) { return '<line x1="' + (x + 10) + '" y1="' + (fy - 10) + '" x2="' + (x + 10) + '" y2="' + (fy + 9) + '" stroke="' + pal.median + '" stroke-width="3"/>'; }, 'ITAC benchmark');
      legend(function (x) { return '<rect x="' + x + '" y="' + (fy - 6) + '" width="20" height="11" rx="2" fill="' + pal.mid + '" fill-opacity="0.22"/>'; }, 'gap to benchmark');
    }
    legend(function (x) {
      return '<path d="M ' + (x + 10) + ' ' + (fy - 9) + ' L ' + (x + 20) + ' ' + (fy - 1) +
        ' L ' + (x + 10) + ' ' + (fy + 7) + ' L ' + x + ' ' + (fy - 1) + ' Z" fill="' + pal.mid + '"/>';
    }, 'this facility');

    const placeholder = String(model.dataSource).toUpperCase() === 'PLACEHOLDER';
    P.push('<text x="24" y="' + (fy + 38) + '" font-size="' + FS.footer + '" fill="' +
      (placeholder ? pal.mid : pal.muted) + '">' +
      (placeholder
        ? 'Benchmark is PLACEHOLDER data — invented stand-ins, not sourced.'
        : 'Benchmark: ' + esc(model.dataSource) + (model.dataYear ? ' (' + esc(model.dataYear) + ')' : '') +
          (model.dataNote ? ' — ' + esc(model.dataNote) : '') + '.') +
      ' Site energy. Lower is better on every index.</text>');
    P.push('</svg>');
    return P.join('');
  }

  // --- LaTeX ---------------------------------------------------------------

  function diamond(cx, cy, rad) {
    function p(x, y) { return '(' + x.toFixed(2) + ',' + y.toFixed(2) + ')'; }
    return p(cx, cy + rad) + ' -- ' + p(cx + rad, cy) + ' -- ' + p(cx, cy - rad) + ' -- ' + p(cx - rad, cy) + ' -- cycle';
  }

  // One clipboard payload covering both routes into Overleaf: the TikZ figure
  // for anyone who wants it self-contained, and the two lines needed if they
  // saved the PNG instead. The caption names the industry, never the client.
  function toLatex(model, pngName) {
    if (!model.rows.length) return '% Nothing to plot yet.';
    const L = [];
    const barW = 12.0;

    L.push('% ITAC energy benchmark chart.');
    L.push('% Saved the PNG instead? Upload it, then use these two lines in place of');
    L.push('% the tikzpicture below (needs \\usepackage{graphicx}):');
    L.push('%   \\includegraphics[width=\\linewidth]{' + (pngName || 'eui-benchmark.png') + '}');
    L.push('% Otherwise paste this as-is (needs \\usepackage{tikz}).');
    L.push('\\begin{figure}[htbp]');
    L.push('\\centering');
    L.push('\\begin{tikzpicture}[x=1cm,y=1cm,font=\\footnotesize]');
    L.push('  \\definecolor{peertrack}{HTML}{EEF0F4}');
    L.push('  \\definecolor{peerband}{HTML}{D6E0FA}');
    L.push('  \\definecolor{peermed}{HTML}{0D1426}');
    L.push('  \\definecolor{markgood}{HTML}{20BF55}');
    L.push('  \\definecolor{markmid}{HTML}{FF7700}');
    L.push('  \\definecolor{markpoor}{HTML}{DB2955}');

    model.rows.forEach(function (r, i) {
      const y = -(i * 2.1);
      const s = scaleFor(r.b, r.value);
      const toCm = function (px) { return ((px - s.x0) / (s.x1 - s.x0)) * barW; };
      const xMed = toCm(s.f(r.b.median));
      const xV = toCm(s.f(Math.max(s.lo, Math.min(s.hi, r.value))));
      const col = 'mark' + r.rate;
      const u = r.unit;

      L.push('  %% ' + tex(r.meta.label));
      L.push('  \\node[anchor=east,align=right] at (-0.25,' + y.toFixed(2) + ') {\\bfseries ' +
        tex(r.meta.short) + '\\\\[-1pt]\\scriptsize ' + texUnit(u) + '};');

      if (r.ranged) {
        const xLo = toCm(s.f(r.b.low)), xHi = toCm(s.f(r.b.high));
        L.push('  \\fill[peertrack,rounded corners=1pt] (' + xLo.toFixed(2) + ',' + (y - 0.22).toFixed(2) +
          ') rectangle (' + xHi.toFixed(2) + ',' + (y + 0.22).toFixed(2) + ');');
        if (model.showIQR && r.b.p25 != null && r.b.p75 != null) {
          L.push('  \\fill[peerband,rounded corners=1pt] (' + toCm(s.f(r.b.p25)).toFixed(2) + ',' + (y - 0.22).toFixed(2) +
            ') rectangle (' + toCm(s.f(r.b.p75)).toFixed(2) + ',' + (y + 0.22).toFixed(2) + ');');
        }
        L.push('  \\draw[peermed,line width=0.6pt] (' + xLo.toFixed(2) + ',' + (y - 0.3).toFixed(2) + ') -- (' + xLo.toFixed(2) + ',' + (y + 0.3).toFixed(2) + ');');
        L.push('  \\draw[peermed,line width=0.6pt] (' + xHi.toFixed(2) + ',' + (y - 0.3).toFixed(2) + ') -- (' + xHi.toFixed(2) + ',' + (y + 0.3).toFixed(2) + ');');
        L.push('  \\node[anchor=north west,peermed,scale=0.8] at (' + xLo.toFixed(2) + ',' + (y - 0.34).toFixed(2) + ') {' + tex(fmtIndex(r.b.low, u)) + '};');
        L.push('  \\node[anchor=north east,peermed,scale=0.8] at (' + xHi.toFixed(2) + ',' + (y - 0.34).toFixed(2) + ') {' + tex(fmtIndex(r.b.high, u)) + '};');
        L.push('  \\node[anchor=north,peermed,scale=0.8] at (' + xMed.toFixed(2) + ',' + (y - 0.42).toFixed(2) + ') {median ' + tex(fmtIndex(r.b.median, u)) + '};');
      } else {
        const gapLo = Math.min(xMed, xV), gapHi = Math.max(xMed, xV);
        L.push('  \\draw[peermed!25,line width=0.5pt] (0,' + y.toFixed(2) + ') -- (' + barW.toFixed(2) + ',' + y.toFixed(2) + ');');
        L.push('  \\fill[' + col + ',opacity=0.22] (' + gapLo.toFixed(2) + ',' + (y - 0.11).toFixed(2) +
          ') rectangle (' + gapHi.toFixed(2) + ',' + (y + 0.11).toFixed(2) + ');');
        L.push('  \\node[anchor=north,peermed,scale=0.8] at (' + xMed.toFixed(2) + ',' + (y - 0.42).toFixed(2) + ') {benchmark ' + tex(fmtIndex(r.b.median, u)) + '};');
      }
      L.push('  \\draw[peermed,line width=1.4pt] (' + xMed.toFixed(2) + ',' + (y - 0.36).toFixed(2) + ') -- (' + xMed.toFixed(2) + ',' + (y + 0.36).toFixed(2) + ');');
      L.push('  \\draw[' + col + ',line width=0.9pt] (' + xV.toFixed(2) + ',' + (y + 0.22).toFixed(2) + ') -- (' + xV.toFixed(2) + ',' + (y + 0.62).toFixed(2) + ');');
      L.push('  \\fill[' + col + '] ' + diamond(xV, y + 0.44, 0.16) + ';');
      L.push('  \\node[anchor=south,' + col + ',scale=0.85] at (' + xV.toFixed(2) + ',' + (y + 0.66).toFixed(2) + ') {\\bfseries ' + tex(fmtIndex(r.value, u)) + '};');
    });

    const legY = -(model.rows.length * 2.1) + 0.7;
    L.push('  \\draw[peermed,line width=1.4pt] (0,' + legY.toFixed(2) + ') -- (0,' + (legY + 0.22).toFixed(2) + ');');
    L.push('  \\node[anchor=west,scale=0.8] at (0.2,' + (legY + 0.11).toFixed(2) + ') {benchmark};');
    L.push('  \\fill[markmid] ' + diamond(3.2, legY + 0.11, 0.13) + ';');
    L.push('  \\node[anchor=west,scale=0.8] at (3.4,' + (legY + 0.11).toFixed(2) + ') {this facility};');
    L.push('\\end{tikzpicture}');
    L.push('\\caption{' + (model.showTitle === false ? '' : tex(model.title) + ' --- ') +
      'Facility indices against the ' + tex(model.industry) + ' benchmark' +
      (model.naics ? ' (NAICS ' + tex(model.naics) + ')' : '') + '.}');
    L.push('\\label{fig:eui-benchmark}');
    L.push('\\end{figure}');
    return L.join('\n');
  }

  // --- prose ---------------------------------------------------------------

  function describeSaving(s) {
    if (!s) return null;
    return s.kind === 'cost' ? fmtMoney(s.amount) + '/yr' : fmtEnergy(s.amount) + ' ' + s.unit;
  }

  function writeUp(model) {
    if (!model.rows.length) return 'Choose a peer group and enter at least one facility value.';
    const out = [];
    out.push('The facility was benchmarked against the ' + model.industry +
      (model.naics ? ' (NAICS ' + model.naics + ')' : '') + ' benchmark on ' +
      model.rows.length + ' energy ' + (model.rows.length === 1 ? 'index' : 'indices') + '.');
    out.push('');

    model.rows.forEach(function (r) {
      const u = r.unit;
      const bits = [];
      bits.push(r.meta.label + ': ' + fmtIndex(r.value, u) + ' ' + unitPhrase(u) + '.');

      if (r.ranged) {
        bits.push('The peer range runs ' + fmtIndex(r.b.low, u) + ' to ' + fmtIndex(r.b.high, u) +
          ' with a median of ' + fmtIndex(r.b.median, u) + '.');
        if (r.pct != null) {
          bits.push(r.value <= r.b.median
            ? 'The facility sits at the ' + ordinal(r.pct) + ' percentile - at or below the median.'
            : 'The facility sits at the ' + ordinal(r.pct) + ' percentile - above the median.');
        }
      } else {
        const gap = fmtGap(r.rel);
        bits.push('The ITAC benchmark for this subsector is ' + fmtIndex(r.b.median, u) + '.');
        if (gap) bits.push('The facility is ' + gap + ' the benchmark.');
      }

      const toMed = describeSaving(r.savingsToMedian);
      if (toMed) {
        bits.push('Closing the gap to the benchmark would cut roughly ' + toMed + '.');
        const toQ = describeSaving(r.savingsToP25);
        if (toQ) bits.push('Reaching top-quartile performance (' + fmtIndex(r.b.p25, u) + ') would be about ' + toQ + '.');
      } else if (r.value > r.b.median) {
        bits.push('Enter the ' + r.meta.denomName + ' to size the savings.');
      }
      out.push(bits.join(' '));
      out.push('');
    });

    const energyRows = model.rows.filter(function (r) {
      return r.meta.key !== 'eci' && r.savingsToMedian;
    });
    if (energyRows.length > 1) {
      out.push('These energy indices normalise the same annual site energy by different denominators. ' +
        'The savings figures above are alternative views of one opportunity and must not be summed.');
      out.push('');
    }

    const over = model.rows.filter(function (r) { return r.rel != null && r.rel > 0; })
      .sort(function (a, b) { return b.rel - a.rel; });
    if (over.length) {
      out.push('Priority: ' + over[0].meta.label.toLowerCase() + ' is the weakest index at ' +
        fmtGap(over[0].rel) + ' the benchmark. Target assessment recommendations there first.');
    } else {
      out.push('Every benchmarked index is at or below the ITAC benchmark for this subsector; savings ' +
        'will come from equipment-level measures rather than from closing a benchmark gap.');
    }

    // ITAC's golden rule for this section is explain, then analyse. The tool can
    // only do the first half — it has never been inside the plant.
    out.push('');
    out.push('[Analyse: which major energy consumers drive these figures, and does the pattern ' +
      'follow production schedule, season, or neither?]');

    if (model.rows.some(function (r) { return String(r.b.source || '').toUpperCase() === 'PLACEHOLDER'; })) {
      out.push('');
      out.push('NOTE: the benchmark values above are PLACEHOLDER data, not sourced. Replace before use.');
    }
    return out.join('\n');
  }

  function writeUpTex(model) {
    return writeUp(model).split('\n\n')
      .map(function (p) { return tex(p.replace(/\n/g, ' ')).trim(); })
      .filter(Boolean)
      .join('\n\n');
  }

  window.EUIChart = {
    METRICS: METRICS,
    PRINT: PRINT,
    FS: FS,
    fmtEnergy: fmtEnergy,
    fmtMoney: fmtMoney,
    fmtIndex: fmtIndex,
    fmtRate: fmtRate,
    fmtGap: fmtGap,
    ordinal: ordinal,
    prettyUnit: prettyUnit,
    unitPhrase: unitPhrase,
    tex: tex,
    texUnit: texUnit,
    buildModel: buildModel,
    scaleFor: scaleFor,
    renderSVG: renderSVG,
    toLatex: toLatex,
    writeUp: writeUp,
    writeUpTex: writeUpTex
  };
})();
