// Unit tests for the energy-index engine (assets/js/eui-metrics.js).
//
// This is the pure, DOM-free math behind the energy benchmark calculator
// (eui-benchmark.html): fuel-to-MMBtu conversion, the annual roll-up, the four
// indices, and position within a peer distribution. eui-benchmark.js is DOM glue
// over these functions; everything worth pinning lives here.
//
// Run with: npm test   (or: node --test)

const test = require('node:test');
const assert = require('node:assert/strict');
const { EUIMetrics: M, band } = require('./helpers/load-eui.js');

function approx(actual, expected, epsilon) {
  epsilon = epsilon == null ? 1e-9 : epsilon;
  assert.ok(
    Math.abs(actual - expected) <= epsilon * Math.max(1, Math.abs(expected)),
    'expected ' + actual + ' ≈ ' + expected + ' (±' + epsilon + ' rel)'
  );
}

// The worked example: a 120,000 ft² fabricated-metal plant, 85 employees,
// $24.5M annual sales.
const BILLS = [
  { fuelKey: 'electricity',       quantity: 4200000, energyCost: 318000, demandCost: 42000, otherCost: 15400 },
  { fuelKey: 'natural_gas_therm', quantity: 86000,   energyCost: 74500,  demandCost: 0,     otherCost: 0 }
];
const ELEC_MMBTU = 4200000 * 0.003412;       // 14,330.4
const GAS_MMBTU = 86000 * 0.1;               // 8,600
const TOTAL_MMBTU = ELEC_MMBTU + GAS_MMBTU;  // 22,930.4
const DENOM = { floorArea: 120000, employees: 85, sales: 24500000 };

test('the engine loaded from the shipped file', () => {
  assert.equal(typeof M, 'object');
  assert.equal(typeof M.summarize, 'function');
});

// --- the fuel list --------------------------------------------------------

test.describe('fuel list', () => {
  test.it('carries exactly the sources an assessment uses', () => {
    assert.deepEqual(M.FUELS.map(function (f) { return f.key; }), [
      'electricity', 'electricity_mwh',
      'natural_gas_therm', 'natural_gas_ccf', 'natural_gas_mcf', 'natural_gas_dth',
      'fuel_oil_2', 'propane', 'fuel_oil_6', 'mmbtu'
    ]);
  });

  test.it('has dropped the sources we never assess', () => {
    const keys = M.FUELS.map(function (f) { return f.key; }).join(' ');
    ['coal', 'coke', 'wood', 'paper', 'gasoline', 'kerosene',
     'fuel_oil_4', 'steam', 'chilled', 'gj'].forEach(function (gone) {
      assert.equal(keys.indexOf(gone), -1, gone + ' should have been removed');
    });
  });

  test.it('spells out the gas volume so M is never ambiguous', () => {
    // Portfolio Manager reads M as million; utility bills read M as thousand.
    assert.equal(M.fuel('natural_gas_ccf').unit, 'CCF (100 ft3)');
    assert.equal(M.fuel('natural_gas_mcf').unit, 'MCF (1000 ft3)');
  });

  test.it('keeps an MMBtu pass-through as the escape hatch', () => {
    assert.equal(M.fuel('mmbtu').mmbtu, 1);
    assert.equal(M.toMMBtu(250, 'mmbtu'), 250);
  });

  test.it('every fuel has a positive factor, a unit and a documented basis', () => {
    M.FUELS.forEach(function (f) {
      assert.ok(f.mmbtu > 0, f.key + ' has no factor');
      assert.ok(f.unit && f.unit.length, f.key + ' has no unit');
      assert.ok(f.note && f.note.length > 10, f.key + ' has no documented basis');
      assert.ok(['electric', 'fuel'].indexOf(f.kind) !== -1, f.key + ' has a bad kind');
    });
  });
});

test.describe('conversion factors', () => {
  test.it('uses the ITAC electrical conversion, not a generation heat rate', () => {
    // ITAC Training, Power and Energy: 1 kWh = 3,412 Btu.
    // Anything near 10,000 would be source energy.
    assert.equal(M.fuel('electricity').mmbtu, 0.003412);
    approx(M.fuel('electricity_mwh').mmbtu, M.fuel('electricity').mmbtu * 1000);
  });

  test.it('defines a therm as exactly 100,000 Btu, a dekatherm as ten of them', () => {
    assert.equal(M.fuel('natural_gas_therm').mmbtu, 0.1);
    assert.equal(M.fuel('natural_gas_dth').mmbtu, 1.0);
    approx(M.fuel('natural_gas_dth').mmbtu, M.fuel('natural_gas_therm').mmbtu * 10);
  });

  test.it('uses the ITAC gas volume equivalence, 1 CCF ~ 1.03 therms', () => {
    assert.equal(M.fuel('natural_gas_ccf').mmbtu, 0.103);
    assert.equal(M.fuel('natural_gas_mcf').mmbtu, 1.03);
    approx(M.fuel('natural_gas_mcf').mmbtu, M.fuel('natural_gas_ccf').mmbtu * 10, 1e-12);
  });

  test.it('uses the ITAC delivered-fuel heating values', () => {
    assert.equal(M.fuel('fuel_oil_2').mmbtu, 0.1385);  // ~138,500 Btu/gal
    assert.equal(M.fuel('propane').mmbtu, 0.092);      // ~91,500 Btu/gal
  });

  test.it('cites the ITAC docs for every factor ITAC publishes', () => {
    ['electricity', 'natural_gas_therm', 'natural_gas_ccf', 'fuel_oil_2', 'propane']
      .forEach(function (k) {
        assert.match(M.fuel(k).note, /ITAC/, k + ' should cite the ITAC docs');
      });
  });

  test.it('flags fuel oil #6 as outside the ITAC docs', () => {
    // ITAC covers only #2 and propane as delivered fuels.
    assert.match(M.fuel('fuel_oil_6').note, /ITAC docs cover only/);
  });
});

test.describe('toMMBtu', () => {
  test.it('multiplies quantity by the published factor', () => {
    approx(M.toMMBtu(4200000, 'electricity'), ELEC_MMBTU);
    assert.equal(M.toMMBtu(86000, 'natural_gas_therm'), 8600);
  });

  test.it('honours a heat-content override from the bill', () => {
    assert.equal(M.toMMBtu(1000, 'natural_gas_ccf', 0.102), 102);
  });

  test.it('ignores a zero, negative, blank or non-numeric override', () => {
    [0, -1, '', 'abc', null].forEach(function (bad) {
      approx(M.toMMBtu(1000, 'natural_gas_ccf', bad), 103);
    });
  });

  test.it('is zero for blank, zero or unparseable quantities', () => {
    [0, '', null, undefined, 'abc'].forEach(function (q) {
      assert.equal(M.toMMBtu(q, 'electricity'), 0);
    });
  });

  test.it('is zero for an unknown fuel rather than NaN', () => {
    assert.equal(M.toMMBtu(100, 'unobtanium'), 0);
  });
});

// --- annual roll-up -------------------------------------------------------

test.describe('summarize', () => {
  const s = M.summarize(BILLS);

  test.it('totals site energy across every source', () => {
    approx(s.mmbtu, TOTAL_MMBTU);
  });

  test.it('separates electric from combusted fuel', () => {
    approx(s.electricMMBtu, ELEC_MMBTU);
    approx(s.fuelMMBtu, GAS_MMBTU);
    approx(s.electricMMBtu + s.fuelMMBtu, s.mmbtu);
  });

  test.it('recovers kWh so a blended electric rate can be quoted', () => {
    approx(s.kWh, 4200000, 1e-9);
  });

  test.it('keeps the three cost buckets separate and sums them', () => {
    assert.equal(s.energyCost, 392500);
    assert.equal(s.demandCost, 42000);
    assert.equal(s.otherCost, 15400);
    assert.equal(s.totalCost, 449900);
  });

  test.it('ignores Other $ on a non-electric row', () => {
    // ITAC's fee stream is electric-only, so a gas-row value has no peer
    // analogue and must not silently inflate the cost index.
    const withGasFees = M.summarize([
      { fuelKey: 'natural_gas_therm', quantity: 1000, energyCost: 900, otherCost: 500 }
    ]);
    assert.equal(withGasFees.otherCost, 0);
    assert.equal(withGasFees.totalCost, 900);
  });

  test.it('keeps Other $ on both electricity units', () => {
    ['electricity', 'electricity_mwh'].forEach(function (k) {
      assert.equal(M.summarize([{ fuelKey: k, quantity: 1, otherCost: 250 }]).otherCost, 250);
    });
  });

  test.it('reports each source share of total energy', () => {
    const total = s.byFuel.reduce(function (a, r) { return a + r.share; }, 0);
    approx(total, 1);
    approx(s.byFuel[0].share, ELEC_MMBTU / TOTAL_MMBTU);
  });

  test.it('is all zeros for no entries', () => {
    const z = M.summarize([]);
    assert.equal(z.mmbtu, 0);
    assert.equal(z.totalCost, 0);
    assert.deepEqual(z.byFuel, []);
  });

  test.it('treats missing cost fields as zero, not NaN', () => {
    const p = M.summarize([{ fuelKey: 'electricity', quantity: 1000 }]);
    assert.equal(p.totalCost, 0);
    assert.ok(isFinite(p.mmbtu));
  });
});

test.describe('blendedRates', () => {
  test.it('gives an all-in $/kWh when electricity is the only source', () => {
    const s = M.summarize([
      { fuelKey: 'electricity', quantity: 1000000, energyCost: 90000, demandCost: 18000, otherCost: 12000 }
    ]);
    approx(M.blendedRates(s).electricPerKWh, 0.12);
  });

  test.it('gives $/MMBtu across every source', () => {
    const s = M.summarize(BILLS);
    approx(M.blendedRates(s).allPerMMBtu, s.totalCost / TOTAL_MMBTU);
  });

  test.it('returns null rather than dividing by zero', () => {
    const r = M.blendedRates(M.summarize([]));
    assert.equal(r.allPerMMBtu, null);
    assert.equal(r.electricPerKWh, null);
  });
});

// --- the four indices -----------------------------------------------------

test.describe('indices', () => {
  const s = M.summarize(BILLS);
  const idx = M.indices(s, DENOM);

  test.it('exposes exactly the four documented index keys', () => {
    assert.deepEqual(M.INDEX_KEYS, ['area_eui', 'worker_eui', 'sales_eui', 'eci']);
  });

  test.it('has no commodity-only cost index left', () => {
    assert.equal(M.INDEX_KEYS.indexOf('eci_with_taxes'), -1);
    assert.equal(Object.keys(idx).length, 4);
  });

  test.it('converts MMBtu to kBtu for the area EUI', () => {
    // 1000 x MMBtu / ft2
    approx(idx.area_eui, TOTAL_MMBTU * 1000 / 120000);
    approx(idx.area_eui, TOTAL_MMBTU * 1000 / 120000, 1e-12);
  });

  test.it('divides straight by headcount for the worker EUI', () => {
    approx(idx.worker_eui, TOTAL_MMBTU / 85);
    approx(idx.worker_eui, TOTAL_MMBTU / 85, 1e-12);
  });

  test.it('normalises sales to thousands of dollars', () => {
    // MMBtu / (sales / 1000) -> MMBtu per $1000
    approx(idx.sales_eui, TOTAL_MMBTU / (24500000 / 1000));
    approx(idx.sales_eui, TOTAL_MMBTU / 24500, 1e-12);
  });

  test.it('scales the sales index inversely with sales', () => {
    const half = M.indices(s, { sales: 12250000 });
    approx(half.sales_eui, idx.sales_eui * 2);
  });

  test.it('puts all energy cost over floor area for the ECI', () => {
    approx(idx.eci, s.totalCost / 120000);
    approx(idx.eci, 449900 / 120000, 1e-12);
  });

  test.it('is null, not Infinity, for a missing or zero denominator', () => {
    const partial = M.indices(s, { floorArea: 120000 });
    assert.equal(partial.worker_eui, null);
    assert.equal(partial.sales_eui, null);
    assert.ok(partial.area_eui > 0);

    const zero = M.indices(s, { floorArea: 0, employees: 0, sales: 0 });
    M.INDEX_KEYS.forEach(function (k) { assert.equal(zero[k], null); });
  });

  test.it('is null for a negative, blank or unparseable denominator', () => {
    [-100, '', null, undefined, 'abc'].forEach(function (bad) {
      assert.equal(M.indices(s, { floorArea: bad }).area_eui, null, 'floorArea=' + bad);
    });
  });

  test.it('is null across the board with no denominators at all', () => {
    const none = M.indices(s, {});
    M.INDEX_KEYS.forEach(function (k) { assert.equal(none[k], null); });
    assert.deepEqual(M.indices(s, undefined), none);
  });

  test.it('scales linearly with energy', () => {
    const doubled = M.summarize(BILLS.map(function (b) {
      return Object.assign({}, b, { quantity: b.quantity * 2 });
    }));
    approx(M.indices(doubled, DENOM).area_eui, idx.area_eui * 2);
  });

  test.it('is zero energy but still a real cost index for a bill with no quantities', () => {
    const costOnly = M.summarize([{ fuelKey: 'electricity', energyCost: 1200 }]);
    const c = M.indices(costOnly, DENOM);
    assert.equal(c.area_eui, 0);
    approx(c.eci, 1200 / 120000);
  });
});

// --- position in the peer distribution ------------------------------------

test.describe('percentile', () => {
  const b = band();

  test.it('anchors on the five published points', () => {
    assert.equal(M.percentile(25, b), 0);
    assert.equal(M.percentile(50, b), 25);
    assert.equal(M.percentile(85, b), 50);
    assert.equal(M.percentile(130, b), 75);
    assert.equal(M.percentile(260, b), 100);
  });

  test.it('interpolates linearly between them', () => {
    approx(M.percentile(107.5, b), 62.5);
  });

  test.it('clamps outside the range instead of extrapolating', () => {
    assert.equal(M.percentile(1, b), 0);
    assert.equal(M.percentile(100000, b), 100);
  });

  test.it('works with only low/median/high', () => {
    const sparse = band({ p25: null, p75: null });
    assert.equal(M.percentile(85, sparse), 50);
    approx(M.percentile(55, sparse), 25);
  });

  test.it('is monotonic across the range', () => {
    let prev = -1;
    for (let v = 25; v <= 260; v += 5) {
      const p = M.percentile(v, b);
      assert.ok(p >= prev, 'percentile went backwards at ' + v);
      prev = p;
    }
  });
});

test.describe('rating', () => {
  const b = band();

  test.it('calls at-or-below median good — lower is better', () => {
    assert.equal(M.rating(40, b), 'good');
    assert.equal(M.rating(85, b), 'good');
  });

  test.it('calls above the third quartile poor', () => {
    assert.equal(M.rating(131, b), 'poor');
    assert.equal(M.rating(1000, b), 'poor');
  });

  test.it('calls the middle band mid, including exactly p75', () => {
    assert.equal(M.rating(86, b), 'mid');
    assert.equal(M.rating(130, b), 'mid');
  });
});

// --- savings --------------------------------------------------------------

test.describe('savingsToTarget', () => {
  test.it('converts an area EUI gap from kBtu to MMBtu', () => {
    const s = M.savingsToTarget('area_eui', 191.09, 85, DENOM);
    approx(s.amount, (191.09 - 85) * 120000 / 1000, 1e-9);
    assert.equal(s.unit, 'MMBtu/yr');
    assert.equal(s.kind, 'energy');
  });

  test.it('multiplies the worker gap by headcount', () => {
    approx(M.savingsToTarget('worker_eui', 270, 220, DENOM).amount, 50 * 85);
  });

  test.it('multiplies the sales gap by thousands of dollars, not dollars', () => {
    // 0.6 MMBtu/$1000 x ($24.5M / 1000) = 14,700 MMBtu
    approx(M.savingsToTarget('sales_eui', 2.0, 1.4, DENOM).amount, 0.6 * 24500);
    assert.equal(M.savingsToTarget('sales_eui', 2.0, 1.4, DENOM).unit, 'MMBtu/yr');
  });

  test.it('returns dollars for the cost index', () => {
    const s = M.savingsToTarget('eci', 3.75, 2.27, DENOM);
    approx(s.amount, (3.75 - 2.27) * 120000, 1e-12);
    assert.equal(s.kind, 'cost');
  });

  test.it('returns null when the facility already beats the target', () => {
    assert.equal(M.savingsToTarget('area_eui', 60, 85, DENOM), null);
    assert.equal(M.savingsToTarget('area_eui', 85, 85, DENOM), null, 'equal is not a saving');
  });

  test.it('returns null when the denominator is unknown', () => {
    assert.equal(M.savingsToTarget('worker_eui', 270, 220, { floorArea: 120000 }), null);
    assert.equal(M.savingsToTarget('sales_eui', 2, 1.4, {}), null);
    assert.equal(M.savingsToTarget('area_eui', 191, 85, {}), null);
  });

  test.it('returns null for an unknown metric', () => {
    assert.equal(M.savingsToTarget('vibes', 10, 5, DENOM), null);
  });

  test.it('agrees across the three energy indices — one gap, three views', () => {
    // A facility 20% above peer median on all three normalisations must yield
    // the same MMBtu, because it is the same physical energy.
    const total = TOTAL_MMBTU;
    const target = total * 0.8;
    const area = M.savingsToTarget('area_eui', total * 1000 / 120000, target * 1000 / 120000, DENOM);
    const worker = M.savingsToTarget('worker_eui', total / 85, target / 85, DENOM);
    const sales = M.savingsToTarget('sales_eui', total / 24500, target / 24500, DENOM);
    approx(area.amount, total * 0.2, 1e-9);
    approx(worker.amount, total * 0.2, 1e-9);
    approx(sales.amount, total * 0.2, 1e-9);
  });
});

// --- benchmark data handling ----------------------------------------------

test.describe('parseCSV', () => {
  test.it('reads a header row into keyed objects and coerces the numerics', () => {
    const rows = M.parseCSV('naics,industry,metric,unit,low,median,high\n332,Fab,area_eui,kBtu/ft2-yr,25,85,260\n');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].industry, 'Fab');
    assert.equal(rows[0].low, 25);
    assert.equal(typeof rows[0].median, 'number');
  });

  test.it('handles quoted fields containing commas and escaped quotes', () => {
    const rows = M.parseCSV('a,b\n"x, y","he said ""hi"""\n');
    assert.equal(rows[0].a, 'x, y');
    assert.equal(rows[0].b, 'he said "hi"');
  });

  test.it('handles CRLF line endings and a UTF-8 BOM', () => {
    const rows = M.parseCSV('﻿a,b\r\n1,2\r\n');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].a, '1');
  });

  test.it('skips blank lines and returns [] for empty input', () => {
    assert.equal(M.parseCSV('a,b\n1,2\n\n\n').length, 1);
    assert.deepEqual(M.parseCSV(''), []);
  });

  test.it('leaves an empty numeric cell null rather than 0', () => {
    const rows = M.parseCSV('metric,low,p25,median,high\narea_eui,25,,85,260\n');
    assert.equal(rows[0].p25, null);
    assert.notEqual(rows[0].p25, 0);
  });
});

test.describe('validateBenchmarks', () => {
  test.it('accepts a well-formed row', () => {
    const r = M.validateBenchmarks([band()]);
    assert.equal(r.rows.length, 1);
    assert.deepEqual(r.problems, []);
  });

  test.it('rejects a range whose points are out of order', () => {
    const r = M.validateBenchmarks([band({ median: 10 })]);
    assert.equal(r.rows.length, 0);
    assert.match(r.problems[0], /out of order/);
  });

  test.it('rejects a metric that is no longer in the set', () => {
    ['production_eui', 'eci_with_taxes', 'vibes_eui'].forEach(function (gone) {
      const r = M.validateBenchmarks([band({ metric: gone })]);
      assert.equal(r.rows.length, 0, gone + ' should be rejected');
      assert.match(r.problems[0], /unknown metric/);
    });
  });

  test.it('accepts every current metric key', () => {
    M.INDEX_KEYS.forEach(function (k) {
      assert.equal(M.validateBenchmarks([band({ metric: k })]).rows.length, 1, k);
    });
  });

  test.it('rejects a row with no median — that is the benchmark value', () => {
    assert.equal(M.validateBenchmarks([band({ median: null })]).rows.length, 0);
    assert.match(M.validateBenchmarks([band({ median: null })]).problems[0], /median/);
  });

  test.it('accepts a benchmark-only row: median with no range at all', () => {
    // This is the shape ITAC publishes — one value per industry per index.
    const r = M.validateBenchmarks([band({ low: null, p25: null, p75: null, high: null })]);
    assert.equal(r.rows.length, 1);
    assert.deepEqual(r.problems, []);
  });

  test.it('rejects a half-specified range', () => {
    assert.match(M.validateBenchmarks([band({ high: null })]).problems[0], /both low and high/);
    assert.match(M.validateBenchmarks([band({ low: null })]).problems[0], /both low and high/);
  });

  test.it('accepts a sparse row with no quartiles', () => {
    assert.equal(M.validateBenchmarks([band({ p25: null, p75: null })]).rows.length, 1);
  });

  test.it('keeps the good rows when only some are bad', () => {
    const r = M.validateBenchmarks([band(), band({ metric: 'nope' }), band({ metric: 'eci' })]);
    assert.equal(r.rows.length, 2);
    assert.equal(r.problems.length, 1);
  });
});

test.describe('hasRange', () => {
  test.it('is true only when both ends are published', () => {
    assert.equal(M.hasRange(band()), true);
    assert.equal(M.hasRange(band({ low: null, high: null })), false);
    assert.equal(M.hasRange(band({ high: null })), false);
  });
});

test.describe('relativeToBenchmark', () => {
  test.it('is a signed fraction: positive is above the benchmark', () => {
    approx(M.relativeToBenchmark(120, band({ median: 100 })), 0.2);
    approx(M.relativeToBenchmark(80, band({ median: 100 })), -0.2);
    assert.equal(M.relativeToBenchmark(100, band({ median: 100 })), 0);
  });

  test.it('is null when there is nothing to compare against', () => {
    assert.equal(M.relativeToBenchmark(120, band({ median: null })), null);
    assert.equal(M.relativeToBenchmark(120, band({ median: 0 })), null);
    assert.equal(M.relativeToBenchmark(null, band()), null);
  });
});

test.describe('percentile on a benchmark-only row', () => {
  test.it('returns null — one point is not a distribution', () => {
    const only = band({ low: null, p25: null, p75: null, high: null });
    assert.equal(M.percentile(50, only), null);
    assert.equal(M.percentile(500, only), null);
  });

  test.it('still rates above/below the benchmark', () => {
    const only = band({ low: null, p25: null, p75: null, high: null, median: 241 });
    assert.equal(M.rating(191, only), 'good');
    assert.equal(M.rating(300, only), 'mid');
  });
});

test.describe('unitWarnings', () => {
  test.it('is silent when the units match what the calculator produces', () => {
    assert.deepEqual(M.unitWarnings([
      band({ metric: 'area_eui', unit: 'kBtu/ft2-yr' }),
      band({ metric: 'worker_eui', unit: 'MMBtu/employee-yr' }),
      band({ metric: 'sales_eui', unit: 'kBtu/$' }),
      band({ metric: 'sales_eui', unit: 'MMBtu/$1000 sales' }),
      band({ metric: 'eci', unit: '$/ft2-yr' })
    ]), []);
  });

  test.it('catches an area EUI published in MMBtu — a silent 1000x error', () => {
    const w = M.unitWarnings([band({ metric: 'area_eui', unit: 'MMBtu/ft2-yr' })]);
    assert.equal(w.length, 1);
    assert.match(w[0], /kBtu/);
  });

  test.it('catches a cost index that is not in dollars', () => {
    assert.equal(M.unitWarnings([band({ metric: 'eci', unit: 'cents/ft2-yr' })]).length, 1);
  });

  test.it('reports each distinct bad unit once, not once per industry', () => {
    const w = M.unitWarnings([
      band({ industry: 'A', metric: 'area_eui', unit: 'MMBtu/ft2-yr' }),
      band({ industry: 'B', metric: 'area_eui', unit: 'MMBtu/ft2-yr' })
    ]);
    assert.equal(w.length, 1);
  });

  test.it('ignores rows with no unit rather than inventing a complaint', () => {
    assert.deepEqual(M.unitWarnings([band({ unit: '' })]), []);
  });
});

test.describe('industries and lookup', () => {
  const rows = [
    band({ industry: 'Alpha', naics: '332', metric: 'area_eui' }),
    band({ industry: 'Alpha', naics: '332', metric: 'eci' }),
    band({ industry: 'Beta', naics: '333', metric: 'area_eui' })
  ];

  test.it('lists each industry once, in first-seen order', () => {
    assert.deepEqual(M.industries(rows).map(function (i) { return i.industry; }), ['Alpha', 'Beta']);
    assert.equal(M.industries(rows)[0].naics, '332');
  });

  test.it('finds the row for an industry and metric', () => {
    assert.equal(M.lookup(rows, 'Alpha', 'eci').metric, 'eci');
    assert.equal(M.lookup(rows, 'Beta', 'eci'), null);
    assert.equal(M.lookup(rows, 'Nope', 'area_eui'), null);
  });
});
