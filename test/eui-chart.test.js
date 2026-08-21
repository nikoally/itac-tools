// Unit tests for the benchmark chart renderer (assets/js/eui-chart.js).
//
// Covers formatting, the model that pairs facility values with benchmark rows,
// both row forms (single published benchmark vs. a full range), and the two
// exports: SVG and the LaTeX/prose payload. The SVG is checked structurally
// rather than pixel-compared.
//
// Run with: npm test   (or: node --test)

const test = require('node:test');
const assert = require('node:assert/strict');
const { EUIChart: C, band } = require('./helpers/load-eui.js');

// The shipped shape: ITAC publishes one value per industry per index, no range.
const only = function (over) {
  return band(Object.assign({ low: null, p25: null, p75: null, high: null,
    naics: '332', industry: 'Fab', source: 'ITAC Report Guidance', year: '' }, over));
};
const BENCH = [
  only({ metric: 'area_eui',   unit: 'kBtu/ft2-yr',       median: 241 }),
  only({ metric: 'worker_eui', unit: 'MMBtu/employee-yr', median: 329.3 }),
  only({ metric: 'sales_eui',  unit: 'kBtu/$',            median: 1.0 })
];

// A hypothetical set that does carry a range, for the range-form tests.
const RANGED = [
  band({ industry: 'Range', naics: '332', metric: 'area_eui', unit: 'kBtu/ft2-yr',
         low: 25, p25: 50, median: 85, p75: 130, high: 260 })
];

const DENOM = { floorArea: 120000, employees: 85, sales: 24500000 };

function model(over) {
  return C.buildModel(Object.assign({
    benchmarks: BENCH,
    industry: 'Fab',
    selected: ['area_eui', 'worker_eui', 'sales_eui'],
    values: { area_eui: 191.09, worker_eui: 269.78, sales_eui: 0.94 },
    denominators: DENOM,
    title: 'Energy Benchmarking Summary'
  }, over || {}));
}

function ranged(over) {
  return C.buildModel(Object.assign({
    benchmarks: RANGED, industry: 'Range', selected: ['area_eui'],
    values: { area_eui: 191.09 }, denominators: DENOM
  }, over || {}));
}

test('the renderer loaded from the shipped file', () => {
  assert.equal(typeof C, 'object');
  assert.equal(typeof C.renderSVG, 'function');
});

// --- formatting -----------------------------------------------------------

test.describe('number formatting', () => {
  test.it('prints MMBtu totals with no decimals', () => {
    assert.equal(C.fmtEnergy(12731.4), '12,731');
    assert.equal(C.fmtEnergy(0), '0', 'a zero total must not read 0.000');
  });

  test.it('prints dollar totals with no decimals', () => {
    assert.equal(C.fmtMoney(449900), '$449,900');
    assert.equal(C.fmtMoney(0), '$0');
  });

  test.it('prints index values to one decimal', () => {
    assert.equal(C.fmtIndex(191.0916, 'kBtu/ft2-yr'), '191.1');
    assert.equal(C.fmtIndex(1150, 'MMBtu/employee-yr'), '1,150.0');
  });

  test.it('prefixes index values on a money unit', () => {
    assert.equal(C.fmtIndex(3.749, '$/ft2-yr'), '$3.7');
  });

  test.it('keeps enough precision on unit prices to mean something', () => {
    assert.equal(C.fmtRate(0.0894, 'kWh'), '$0.0894/kWh');
    assert.equal(C.fmtRate(19.618, 'MMBtu'), '$19.62/MMBtu');
  });

  test.it('renders a dash for null, undefined and NaN', () => {
    [C.fmtEnergy, C.fmtMoney].forEach(function (fn) {
      assert.equal(fn(null), '-');
      assert.equal(fn(NaN), '-');
    });
    assert.equal(C.fmtIndex(null, ''), '-');
  });
});

test.describe('fmtGap', () => {
  test.it('says above or below, never a bare signed number', () => {
    assert.equal(C.fmtGap(0.2), '20% above');
    assert.equal(C.fmtGap(-0.2071), '21% below');
  });

  test.it('keeps a decimal only when the gap is small', () => {
    assert.equal(C.fmtGap(0.06), '6.0% above');
    assert.equal(C.fmtGap(-0.45), '45% below');
  });

  test.it('is null when there is nothing to compare', () => {
    assert.equal(C.fmtGap(null), null);
  });
});

test.describe('ordinal', () => {
  test.it('uses st/nd/rd/th correctly', () => {
    ['1st', '2nd', '3rd', '4th'].forEach(function (want, i) {
      assert.equal(C.ordinal(i + 1), want);
    });
    assert.equal(C.ordinal(33), '33rd');
  });

  test.it('handles the teens, which are all th', () => {
    [11, 12, 13].forEach(function (n) { assert.equal(C.ordinal(n), n + 'th'); });
  });
});

test.describe('units', () => {
  test.it('typesets ASCII CSV units for display', () => {
    assert.equal(C.prettyUnit('kBtu/ft2-yr'), 'kBtu/ft²·yr');
  });

  test.it('turns a money unit into a readable phrase', () => {
    assert.equal(C.unitPhrase('$/ft2-yr'), 'per ft²·yr');
    assert.equal(C.unitPhrase('kBtu/$'), 'kBtu/$');
  });

  test.it('escapes LaTeX specials and superscripts exponents', () => {
    assert.equal(C.texUnit('kBtu/ft2-yr'), 'kBtu/ft\\textsuperscript{2}/yr');
    assert.equal(C.tex('$1000 & more_stuff'), '\\$1000 \\& more\\_stuff');
  });
});

// --- ITAC graph standard --------------------------------------------------

test.describe('type scale', () => {
  // "Minimum 10-point font for axis labels; 8-point minimum for tick labels."
  // The figure is 980 units wide and lands at \linewidth (~6.5 in), so one unit
  // is 6.5/980 in = 0.477 pt.
  const PT_PER_UNIT = (6.5 / 980) * 72;

  test.it('renders tick labels at 8 pt or larger', () => {
    ['tick', 'rowUnit', 'rowNote', 'legend', 'footer'].forEach(function (k) {
      const pt = C.FS[k] * PT_PER_UNIT;
      assert.ok(pt >= 8, k + ' is ' + pt.toFixed(1) + ' pt, below the 8 pt tick floor');
    });
  });

  test.it('renders axis labels at 10 pt or larger', () => {
    const pt = C.FS.rowLabel * PT_PER_UNIT;
    assert.ok(pt >= 10, 'row label is ' + pt.toFixed(1) + ' pt, below the 10 pt floor');
  });

  test.it('actually uses those sizes in the markup', () => {
    const svg = C.renderSVG(model());
    assert.match(svg, new RegExp('font-size="' + C.FS.tick + '"'));
    assert.match(svg, new RegExp('font-size="' + C.FS.rowLabel + '"'));
    // Nothing may be smaller than the tick floor.
    const sizes = (svg.match(/font-size="([\d.]+)"/g) || [])
      .map(function (s) { return parseFloat(s.replace(/\D+([\d.]+)"/, '$1')); });
    assert.ok(sizes.length > 5);
    assert.ok(Math.min.apply(null, sizes) >= C.FS.tick,
      'smallest font in the figure is ' + Math.min.apply(null, sizes) + ' units');
  });
});

// --- model ----------------------------------------------------------------

test.describe('METRICS', () => {
  test.it('is the four indices, with sales replacing physical production', () => {
    assert.deepEqual(C.METRICS.map(function (m) { return m.key; }),
      ['area_eui', 'worker_eui', 'sales_eui', 'eci']);
  });

  test.it('names the sales index after what it actually divides by', () => {
    const sales = C.METRICS.filter(function (m) { return m.key === 'sales_eui'; })[0];
    assert.match(sales.label, /Sales/);
    assert.equal(sales.denom, 'sales');
  });
});

test.describe('buildModel', () => {
  test.it('pairs each selected index with its benchmark row', () => {
    const m = model();
    assert.equal(m.rows.length, 3);
    assert.equal(m.rows[0].meta.key, 'area_eui');
    assert.equal(m.rows[0].unit, 'kBtu/ft2-yr');
  });

  test.it('marks benchmark-only rows as unranged, and range rows as ranged', () => {
    assert.equal(model().rows[0].ranged, false);
    assert.equal(ranged().rows[0].ranged, true);
  });

  test.it('carries the NAICS code through for the caption', () => {
    assert.equal(model().naics, '332');
  });

  test.it('drops an index with no facility value', () => {
    assert.equal(model({ values: { area_eui: 191.09 } }).rows.length, 1);
  });

  test.it('drops an index with no benchmark row', () => {
    const m = C.buildModel({
      benchmarks: [BENCH[0]], industry: 'Fab',
      selected: ['area_eui', 'worker_eui'],
      values: { area_eui: 191.09, worker_eui: 269.78 }, denominators: DENOM
    });
    assert.equal(m.rows.length, 1);
  });

  test.it('gives no percentile on a benchmark-only row', () => {
    model().rows.forEach(function (r) { assert.equal(r.pct, null); });
    assert.ok(ranged().rows[0].pct > 80);
  });

  test.it('measures the gap to the benchmark instead', () => {
    const r = model().rows[0];   // 191.09 against 241
    assert.ok(r.rel < 0, 'should read as below the benchmark');
    assert.equal(C.fmtGap(r.rel), '21% below');
  });

  test.it('rates at-or-below the benchmark as good', () => {
    model().rows.forEach(function (r) { assert.equal(r.rate, 'good'); });
  });

  test.it('rates above the benchmark as mid, not poor, without quartiles', () => {
    // "poor" would assert a top-quartile finding the published data cannot support.
    const m = model({ values: { area_eui: 300 }, selected: ['area_eui'] });
    assert.equal(m.rows[0].rate, 'mid');
    assert.equal(ranged({ values: { area_eui: 191.09 } }).rows[0].rate, 'poor');
  });

  test.it('sizes the saving from closing the gap to the benchmark', () => {
    const r = model({ values: { area_eui: 300 }, selected: ['area_eui'] }).rows[0];
    assert.ok(Math.abs(r.savingsToMedian.amount - (300 - 241) * 120000 / 1000) < 1e-6);
    assert.equal(r.savingsToP25, null, 'no quartile published, so no quartile target');
  });

  test.it('leaves savings null when the facility already beats the benchmark', () => {
    assert.equal(model().rows[0].savingsToMedian, null);
  });

  test.it('survives an empty selection', () => {
    assert.deepEqual(model({ selected: [] }).rows, []);
  });
});

// --- SVG ------------------------------------------------------------------

test.describe('renderSVG', () => {
  const svg = C.renderSVG(model());

  test.it('emits a well-formed root element with matching dimensions', () => {
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="980" height="\d+"/);
    assert.ok(svg.trim().endsWith('</svg>'));
    const m = svg.match(/width="980" height="(\d+)" viewBox="0 0 980 (\d+)"/);
    assert.equal(m[1], m[2], 'height and viewBox height disagree');
  });

  test.it('closes every text element', () => {
    assert.equal((svg.match(/<text\b/g) || []).length, (svg.match(/<\/text>/g) || []).length);
  });

  test.it('grows by one row height per index charted', () => {
    const h = function (n) {
      const keys = ['area_eui', 'worker_eui', 'sales_eui'].slice(0, n);
      return +C.renderSVG(model({ selected: keys })).match(/height="(\d+)"/)[1];
    };
    assert.equal(h(2) - h(1), h(3) - h(2));
  });

  // ITAC report guidance: no client-identifying text anywhere in the report.
  test.describe('carries no client-identifying text', () => {
    test.it('has no facility field to leak in the first place', () => {
      const m = model({ facility: 'Acme Fabrication Plant 2' });
      assert.equal(m.facility, undefined, 'the model should not carry a facility name');
      assert.equal(C.renderSVG(m).indexOf('Acme'), -1);
    });

    test.it('names the industry and NAICS instead', () => {
      assert.match(svg, /Compared with the Fab benchmark \(NAICS 332\)/);
    });

    test.it('keeps the client out of the LaTeX caption too', () => {
      const tex = C.toLatex(model({ facility: 'Acme Fabrication' }));
      assert.equal(tex.indexOf('Acme'), -1);
      assert.match(tex, /\\caption\{[^}]*Fab benchmark/);
    });
  });

  test.describe('chart title', () => {
    test.it('uses the supplied title', () => {
      assert.match(C.renderSVG(model({ title: 'Plant 2 Energy Summary' })), />Plant 2 Energy Summary</);
    });

    test.it('falls back to a default when the field is blank', () => {
      assert.match(C.renderSVG(model({ title: '' })), />Energy Benchmarking Summary</);
    });

    test.it('omits the title entirely when switched off', () => {
      const off = C.renderSVG(model({ showTitle: false }));
      assert.equal(/Energy Benchmarking Summary/.test(off), false);
      assert.equal(new RegExp('font-size="' + C.FS.title + '"').test(off), false);
    });

    test.it('keeps the benchmark subtitle, which is data not decoration', () => {
      assert.match(C.renderSVG(model({ showTitle: false })), /Compared with the Fab benchmark/);
    });

    test.it('reclaims the title band so the figure gets shorter', () => {
      const on = +C.renderSVG(model()).match(/height="(\d+)"/)[1];
      const off = +C.renderSVG(model({ showTitle: false })).match(/height="(\d+)"/)[1];
      assert.ok(off < on, 'dropping the title should shorten the figure');
      assert.equal(on - off, 32);
    });

    test.it('still captions the LaTeX figure with the title off', () => {
      const t = C.toLatex(model({ showTitle: false }));
      assert.match(t, /\\caption\{Facility indices against the Fab benchmark \(NAICS 332\)\.\}/);
      assert.equal(/Energy Benchmarking Summary/.test(t), false);
    });
  });

  test.it('draws the benchmark tick and the facility marker', () => {
    assert.match(svg, /benchmark 241\.0/);
    assert.match(svg, />191\.1<\/text>/);
    assert.match(svg, /this facility/);
    assert.match(svg, /ITAC benchmark/);
    assert.match(svg, /gap to benchmark/);
  });

  test.it('labels each row with its gap, not a percentile', () => {
    assert.match(svg, /21% below benchmark/);
    assert.equal(/percentile/.test(svg), false);
  });

  // Scaling each row to its own two points would make every gap look the same.
  test.describe('shared % of benchmark axis', () => {
    const svgOf = function (vals) {
      return C.renderSVG(model({ values: vals }));
    };
    const benchXs = function (s) {
      // Row benchmark ticks are 3-wide vertical lines spanning 40 units; the
      // legend's sample tick is shorter, so filter on the height.
      const out = [];
      const re = /<line x1="([\d.]+)" y1="(\d+)" x2="\1" y2="(\d+)" stroke="[^"]+" stroke-width="3"\/>/g;
      let m;
      while ((m = re.exec(s)) !== null) {
        if (Math.abs(+m[3] - +m[2]) === 40) out.push(parseFloat(m[1]));
      }
      return out;
    };
    const gapWidths = function (s) {
      return (s.match(/<rect x="[\d.]+" y="\d+" width="([\d.]+)" height="14"/g) || [])
        .map(function (m) { return parseFloat(m.match(/width="([\d.]+)"/)[1]); });
    };

    test.it('puts every benchmark tick at the same x', () => {
      const xs = benchXs(svgOf({ area_eui: 191.09, worker_eui: 269.78, sales_eui: 1.4 }));
      assert.equal(xs.length, 3);
      assert.equal(new Set(xs).size, 1, 'benchmark ticks must line up at 100%: ' + xs.join(', '));
    });

    test.it('draws a wider gap for a wider miss', () => {
      // -21%, -18%, +40% — the 40% band must be the widest by a clear margin.
      const w = gapWidths(svgOf({ area_eui: 191.09, worker_eui: 269.78, sales_eui: 1.4 }));
      assert.equal(w.length, 3);
      assert.ok(w[2] > w[0] * 1.5, 'a 40% gap should dwarf a 21% gap, got ' + w.join(', '));
      assert.ok(w[0] > w[1], 'a 21% gap should exceed an 18% gap, got ' + w.join(', '));
    });

    test.it('scales the gap band with the size of the miss', () => {
      const small = gapWidths(svgOf({ area_eui: 241 * 1.05 }))[0];
      const big = gapWidths(svgOf({ area_eui: 241 * 1.40 }))[0];
      assert.ok(big > small, 'a 40% miss must not render like a 5% miss');
    });

    test.it('labels the axis with its quantity', () => {
      const s = svgOf({ area_eui: 191.09 });
      assert.match(s, /% of ITAC benchmark/);
      assert.match(s, />100%<\/text>/);
    });

    test.it('always includes 100% in the domain, even when every row is under', () => {
      assert.match(svgOf({ area_eui: 100, worker_eui: 100, sales_eui: 0.2 }), />100%<\/text>/);
    });
  });

  test.it('switches to the range form when the data has one', () => {
    const r = C.renderSVG(ranged());
    assert.match(r, /median 85\.0/);
    assert.match(r, /peer range/);
    assert.match(r, /\d+(st|nd|rd|th) percentile of peers/);
    assert.equal(/gap to benchmark/.test(r), false);
  });

  test.it('keeps every drawn x-coordinate inside the canvas', () => {
    [svg, C.renderSVG(ranged())].forEach(function (s) {
      const re = /\b(?:x|x1|x2)="(-?[\d.]+)"/g;
      let m, seen = 0;
      while ((m = re.exec(s)) !== null) {
        const x = parseFloat(m[1]);
        assert.ok(x >= 0 && x <= 980, 'x coordinate ' + x + ' is off-canvas');
        seen++;
      }
      assert.ok(seen > 15, 'expected coordinates to check, saw ' + seen);
    });
  });

  test.it('colours the marker by rating', () => {
    assert.ok(svg.indexOf(C.PRINT.good) !== -1, 'expected the good colour below benchmark');
    assert.ok(C.renderSVG(model({ values: { area_eui: 300 }, selected: ['area_eui'] }))
      .indexOf(C.PRINT.mid) !== -1, 'expected the mid colour above benchmark');
  });

  test.it('hides the quartile band when asked', () => {
    const bars = function (s) { return (s.match(/<rect [^>]*rx="3"/g) || []).length; };
    assert.equal(bars(C.renderSVG(ranged())), 2, 'track plus band');
    assert.equal(bars(C.renderSVG(ranged({ showIQR: false }))), 1, 'track only');
  });

  test.it('draws the band in a different colour from the chrome', () => {
    assert.notEqual(C.PRINT.band, C.PRINT.rule);
    assert.notEqual(C.PRINT.band, C.PRINT.track);
  });

  test.it('uses a dark palette on request but keeps the print one by default', () => {
    assert.equal(C.renderSVG(model(), { palette: 'dark' }).indexOf('fill="#ffffff"'), -1);
    assert.match(C.renderSVG(model()), /fill="#ffffff"/);
  });

  test.it('renders an off-scale marker as an arrow on a ranged row', () => {
    const far = C.renderSVG(ranged({ values: { area_eui: 1400 } }));
    const triangles = (far.match(/<path d="M [\d.]+ \d+ L [\d.]+ \d+ L [\d.]+ \d+ Z"/g) || []).length;
    assert.equal(triangles, 1);
  });

  test.it('escapes markup in text it does draw', () => {
    const nasty = C.renderSVG(model({ industry: '<script>x</script>' }));
    assert.equal(nasty.indexOf('<script>'), -1);
    assert.match(nasty, /&lt;script&gt;/);
  });

  test.it('says so instead of drawing nothing when there is no data', () => {
    const empty = C.renderSVG(model({ selected: [] }));
    assert.match(empty, /Choose a peer group/);
    assert.ok(empty.trim().endsWith('</svg>'));
  });

  test.it('states the basis and the benchmark source on the figure', () => {
    assert.match(svg, /Site energy/);
    assert.match(svg, /Lower is better/);
    assert.match(svg, /Benchmark: ITAC Report Guidance/);
  });

  test.it('flags placeholder data in the figure if any ever reappears', () => {
    const ph = C.renderSVG(C.buildModel({
      benchmarks: [only({ metric: 'area_eui', median: 241, source: 'PLACEHOLDER' })],
      industry: 'Fab', selected: ['area_eui'], values: { area_eui: 191 }, denominators: DENOM
    }), { palette: 'light' });
    assert.match(ph, /fill="#ff7700">Benchmark is PLACEHOLDER/);
  });

  test.it('has no decorative chartjunk', () => {
    // ITAC: "remove everything that does not directly support interpretation".
    assert.equal(/linearGradient/.test(svg), false);
  });
});

// --- LaTeX ----------------------------------------------------------------

test.describe('toLatex', () => {
  const tex = C.toLatex(model(), 'eui-benchmark-acme.png');

  test.it('wraps a complete figure environment', () => {
    assert.match(tex, /\\begin\{figure\}/);
    assert.match(tex, /\\end\{figure\}/);
    assert.match(tex, /\\begin\{tikzpicture\}/);
    assert.match(tex, /\\end\{tikzpicture\}/);
    assert.match(tex, /\\caption\{/);
    assert.match(tex, /\\label\{fig:eui-benchmark\}/);
  });

  test.it('folds the PNG route in as a leading comment', () => {
    assert.match(tex, /^% ITAC energy benchmark chart\./);
    assert.match(tex, /%\s+\\includegraphics\[width=\\linewidth\]\{eui-benchmark-acme\.png\}/);
    assert.match(tex, /graphicx/);
    assert.match(tex, /usepackage\{tikz\}/);
  });

  test.it('names the actual PNG file, falling back to a sane default', () => {
    assert.match(C.toLatex(model()), /\{eui-benchmark\.png\}/);
  });

  test.it('balances every environment it opens', () => {
    ['figure', 'tikzpicture'].forEach(function (env) {
      const open = (tex.match(new RegExp('\\\\begin\\{' + env + '\\}', 'g')) || []).length;
      const close = (tex.match(new RegExp('\\\\end\\{' + env + '\\}', 'g')) || []).length;
      assert.equal(open, close, env + ' is unbalanced');
    });
  });

  test.it('balances braces overall', () => {
    [tex, C.toLatex(ranged())].forEach(function (t) {
      let depth = 0;
      for (let i = 0; i < t.length; i++) {
        if (t[i] === '{' && t[i - 1] !== '\\') depth++;
        if (t[i] === '}' && t[i - 1] !== '\\') depth--;
        assert.ok(depth >= 0, 'closed a brace that was never opened');
      }
      assert.equal(depth, 0, 'unbalanced braces');
    });
  });

  test.it('defines every colour it references', () => {
    [tex, C.toLatex(ranged())].forEach(function (t) {
      const defined = (t.match(/\\definecolor\{(\w+)\}/g) || [])
        .map(function (s) { return s.match(/\{(\w+)\}/)[1]; });
      (t.match(/\\(?:fill|draw)\[(\w+)/g) || [])
        .map(function (s) { return s.replace(/\\(?:fill|draw)\[/, ''); })
        .forEach(function (c) {
          assert.ok(defined.indexOf(c) !== -1, 'colour ' + c + ' used but not defined');
        });
    });
  });

  test.it('escapes every dollar sign, including the kBtu/$ unit', () => {
    [tex, C.toLatex(model({ selected: ['sales_eui'] })), C.toLatex(ranged())].forEach(function (t) {
      assert.equal((t.match(/(^|[^\\])\$/g) || []).length, 0, 'unescaped $ would open math mode');
    });
  });

  test.it('closes every polygon path with cycle', () => {
    const polygons = tex.split('\n').filter(function (l) {
      return /\\fill\[[^\]]+\]\s*\(/.test(l) && l.indexOf(' -- ') !== -1;
    });
    assert.ok(polygons.length >= 3, 'expected a diamond per row plus the legend');
    polygons.forEach(function (l) {
      assert.match(l, /-- cycle;\s*$/, 'unterminated path: ' + l.trim());
    });
  });

  test.it('emits absolute coordinates for the markers, not relative hops', () => {
    assert.equal(/\(\s*[-\d.]+,[-\d.]+\)\s*\+\+/.test(tex), false);
  });

  test.it('says so rather than emitting a broken figure when empty', () => {
    assert.match(C.toLatex(model({ selected: [] })), /^% Nothing to plot/);
  });
});

// --- prose ----------------------------------------------------------------

test.describe('writeUp', () => {
  const prose = C.writeUp(model());

  test.it('names the peer group and NAICS, never the client', () => {
    assert.match(prose, /Fab \(NAICS 332\) benchmark/);
    assert.match(prose, /^The facility was benchmarked/);
    assert.equal(C.writeUp(model({ facility: 'Acme' })).indexOf('Acme'), -1);
  });

  test.it('counts the indices, singular and plural', () => {
    assert.match(prose, /3 energy indices/);
    assert.match(C.writeUp(model({ selected: ['area_eui'] })), /1 energy index\./);
  });

  test.it('states the benchmark and the gap for each index', () => {
    assert.match(prose, /The ITAC benchmark for this subsector is 241\.0\./);
    assert.match(prose, /The facility is 21% below the benchmark\./);
    assert.equal(/percentile/.test(prose), false);
  });

  test.it('uses percentile language on a ranged set instead', () => {
    const r = C.writeUp(ranged());
    assert.match(r, /peer range runs 25\.0 to 260\.0/);
    assert.match(r, /\d+(st|nd|rd|th) percentile/);
  });

  test.it('reports savings with no decimals and no doubled "per year"', () => {
    const over = C.writeUp(model({ values: { area_eui: 300 }, selected: ['area_eui'] }));
    assert.match(over, /would cut roughly [\d,]+ MMBtu\/yr\./);
    assert.equal(/MMBtu\/yr per year/.test(over), false);
    assert.equal(/\.\d+ MMBtu\/yr/.test(over), false, 'savings should be whole numbers');
  });

  test.it('warns that the energy indices must not be summed', () => {
    const over = C.writeUp(model({ values: { area_eui: 300, worker_eui: 400, sales_eui: 2 } }));
    assert.match(over, /must not be summed/);
  });

  test.it('omits that warning when only one energy index is over', () => {
    assert.equal(/must not be summed/.test(C.writeUp(model({ selected: ['area_eui'] }))), false);
  });

  test.it('never adds the energy indices together', () => {
    const m = model({ values: { area_eui: 300, worker_eui: 400, sales_eui: 2 } });
    const sum = m.rows.filter(function (r) { return r.savingsToMedian; })
      .reduce(function (a, r) { return a + r.savingsToMedian.amount; }, 0);
    assert.equal(C.writeUp(m).indexOf(C.fmtEnergy(sum)), -1, 'a summed total leaked into the prose');
  });

  test.it('names the weakest index as the priority', () => {
    const over = C.writeUp(model({ values: { area_eui: 300, worker_eui: 340, sales_eui: 0.94 } }));
    assert.match(over, /Priority: energy per floor area is the weakest index at \d+(\.\d)?% above/);
  });

  test.it('says so when everything is at or below the benchmark', () => {
    assert.match(prose, /at or below the ITAC benchmark/);
    assert.equal(/Priority:/.test(prose), false);
  });

  // ITAC's golden rule for this section is explain, then analyse.
  test.it('leaves an explicit cue for the analysis half', () => {
    assert.match(prose, /\[Analyse: which major energy consumers/);
  });

  test.it('asks for the denominator instead of silently omitting savings', () => {
    const noDenom = C.writeUp(model({ values: { area_eui: 300 }, selected: ['area_eui'], denominators: {} }));
    assert.match(noDenom, /Enter the .* to size the savings/);
  });

  test.it('escapes to LaTeX without losing the paragraph breaks', () => {
    const tex = C.writeUpTex(model());
    assert.ok(tex.indexOf('\n\n') !== -1);
    assert.equal(/(^|[^\\])\$/.test(tex), false, 'unescaped $ in the LaTeX write-up');
  });
});
