// Validation for the shipped benchmark dataset (assets/data/eui-benchmarks.csv).
//
// The data file is edited by hand and by the Airtable sync, so it is the most
// likely thing in this tool to break. These checks fail the build on a typo
// rather than letting a chart render with a marker outside its own bar.
//
// Run with: npm test   (or: node --test)

const test = require('node:test');
const assert = require('node:assert/strict');
const { EUIMetrics: M, readBenchmarkCSV } = require('./helpers/load-eui.js');

const rows = M.parseCSV(readBenchmarkCSV());

test('the dataset parses and is not empty', () => {
  assert.ok(rows.length > 0, 'no rows parsed from eui-benchmarks.csv');
});

test('every row passes the engine validator', () => {
  const checked = M.validateBenchmarks(rows);
  assert.deepEqual(checked.problems, []);
  assert.equal(checked.rows.length, rows.length);
});

// ITAC publishes EUI, per-worker and per-shipment-dollar. It publishes no cost
// benchmark, so eci is computed by the tool but has nothing to chart against.
const PUBLISHED = ['area_eui', 'worker_eui', 'sales_eui'];

test('every industry carries the three published indices', () => {
  const byIndustry = {};
  rows.forEach(function (r) {
    (byIndustry[r.industry] = byIndustry[r.industry] || []).push(r.metric);
  });
  Object.keys(byIndustry).forEach(function (industry) {
    assert.deepEqual(byIndustry[industry].slice().sort(), PUBLISHED.slice().sort(),
      industry + ' does not have exactly the three published indices');
  });
});

test('carries no cost benchmark, because ITAC publishes none', () => {
  assert.equal(rows.filter(function (r) { return r.metric === 'eci'; }).length, 0);
});

test('is benchmark-only: a median, no invented range', () => {
  rows.forEach(function (r) {
    assert.ok(r.median != null, r.industry + ' / ' + r.metric + ' has no benchmark value');
    ['low', 'p25', 'p75', 'high'].forEach(function (k) {
      assert.equal(r[k], null,
        r.industry + ' / ' + r.metric + ' has a ' + k + ' — ITAC publishes no range');
    });
  });
});

test('covers the NAICS subsectors ITAC publishes', () => {
  const naics = rows.map(function (r) { return r.naics; });
  ['311','312','313','314','315','316','321','322','323','324','325','326',
   '327','331','332','333','334','335','336','337','339','31-33'].forEach(function (code) {
    assert.ok(naics.indexOf(code) !== -1, 'missing NAICS ' + code);
  });
});

test('matches the published ITAC values on spot checks', () => {
  const at = function (naics, metric) {
    return rows.filter(function (r) { return r.naics === naics && r.metric === metric; })[0];
  };
  assert.equal(at('332', 'area_eui').median, 241);
  assert.equal(at('332', 'worker_eui').median, 329.3);
  assert.equal(at('332', 'sales_eui').median, 1.0);
  assert.equal(at('322', 'area_eui').median, 2946);
  assert.equal(at('31-33', 'area_eui').median, 1271);
  assert.equal(at('324', 'area_eui').median, 26639);
});

test('an industry appears at most once per metric', () => {
  const seen = {};
  rows.forEach(function (r) {
    const key = r.industry + '|' + r.metric;
    assert.ok(!seen[key], 'duplicate row for ' + key);
    seen[key] = true;
  });
});

test('units agree across industries for a given index', () => {
  const units = {};
  rows.forEach(function (r) {
    units[r.metric] = units[r.metric] || {};
    units[r.metric][r.unit] = true;
  });
  Object.keys(units).forEach(function (metric) {
    const distinct = Object.keys(units[metric]);
    assert.equal(distinct.length, 1,
      metric + ' has mixed units: ' + distinct.join(', '));
  });
});

test('no energy index carries a dollar-prefixed unit', () => {
  rows.forEach(function (r) {
    assert.equal(/^\$/.test(r.unit), false,
      r.industry + ' / ' + r.metric + ' has the wrong kind of unit: ' + r.unit);
  });
});

test('no retired metric keys survive in the data', () => {
  rows.forEach(function (r) {
    ['production_eui', 'eci_with_taxes'].forEach(function (gone) {
      assert.notEqual(r.metric, gone, gone + ' is still in the dataset');
    });
  });
});

test('the sales index uses the published ITAC unit', () => {
  rows.filter(function (r) { return r.metric === 'sales_eui'; })
    .forEach(function (r) {
      assert.equal(r.unit, 'kBtu/$', r.industry + ' sales unit: ' + r.unit);
    });
});

test('no row is still tagged PLACEHOLDER', () => {
  rows.forEach(function (r) {
    assert.notEqual(String(r.source).toUpperCase(), 'PLACEHOLDER',
      r.industry + ' / ' + r.metric + ' is still placeholder data');
  });
});

test('units stay ASCII so Excel and Airtable round-trips are safe', () => {
  rows.forEach(function (r) {
    assert.ok(/^[\x20-\x7E]*$/.test(r.unit),
      'non-ASCII unit on ' + r.industry + ' / ' + r.metric + ': ' + r.unit);
  });
});

test('every row carries a NAICS code and a source', () => {
  rows.forEach(function (r) {
    assert.ok(String(r.naics || '').length > 0, r.industry + ' has no NAICS code');
    assert.ok(String(r.source || '').length > 0,
      r.industry + ' / ' + r.metric + ' has no source — provenance is required');
  });
});

test('ranges are strictly positive — a zero would break the log-free scale', () => {
  rows.forEach(function (r) {
    ['low', 'p25', 'median', 'p75', 'high'].forEach(function (k) {
      if (r[k] == null) return;
      assert.ok(r[k] > 0, r.industry + ' / ' + r.metric + ' has a non-positive ' + k);
    });
  });
});
