// Test-only loader for the shipped energy-benchmark modules.
//
// assets/js/eui-metrics.js and eui-chart.js are browser IIFEs that assign
// window.EUIMetrics / window.EUIChart — no CommonJS or ESM exports. Rather than
// add a module shim to production code, wrap each file in a Function that
// receives a shared bare `window`, run them in order, and hand back the
// namespaces they attach. The shipped files stay untouched.
//
// Order matters: eui-chart.js captures window.EUIMetrics when it runs.
//
// This mirrors test/helpers/load.js and, for the same reason, runs the code in
// THIS realm rather than node:vm — the engines return plain arrays and objects,
// and a separate vm context would give them foreign prototypes that break
// assert.deepStrictEqual.

const fs = require('node:fs');
const path = require('node:path');

const ASSETS = path.join(__dirname, '../../assets');

function loadEUI() {
  const win = {};
  ['eui-metrics.js', 'eui-chart.js'].forEach(function (file) {
    const code = fs.readFileSync(path.join(ASSETS, 'js', file), 'utf8');
    new Function('window', code)(win);
  });
  return win;
}

function readBenchmarkCSV() {
  return fs.readFileSync(path.join(ASSETS, 'data/eui-benchmarks.csv'), 'utf8');
}

const win = loadEUI();

module.exports = {
  EUIMetrics: win.EUIMetrics,
  EUIChart: win.EUIChart,
  loadEUI: loadEUI,
  readBenchmarkCSV: readBenchmarkCSV,

  // A benchmark row with the full five-point ladder, for the position tests.
  band: function (over) {
    return Object.assign({
      naics: '332', industry: 'Test Industry', metric: 'area_eui', unit: 'kBtu/ft2-yr',
      low: 25, p25: 50, median: 85, p75: 130, high: 260, n: null,
      source: 'test', year: '2024', notes: ''
    }, over || {});
  }
};
