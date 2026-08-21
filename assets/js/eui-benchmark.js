// DOM glue for the energy benchmark calculator (eui-benchmark.html).
//
// All arithmetic lives in eui-metrics.js and all rendering in eui-chart.js; this
// file only reads the form, calls them, and writes the results back out.
(function () {
  const M = window.EUIMetrics;
  const C = window.EUIChart;

  const BENCHMARK_URL = 'assets/data/eui-benchmarks.csv';
  const DEFAULT_ROWS = ['electricity', 'natural_gas_therm'];

  let benchmarks = [];
  let benchmarkNote = '';
  let model = null;

  const $ = function (id) { return document.getElementById(id); };

  // Blank and unparseable both mean "not entered" — never 0, which would make a
  // division look valid.
  function num(v) {
    const n = parseFloat(v);
    return isFinite(n) ? n : null;
  }

  function toast(msg) {
    const t = $('euiToast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  function copy(text, what) {
    function done() { toast(what + ' copied'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); }
      catch (e) { toast('Copy blocked — select the text manually'); }
      ta.remove();
    }
  }

  function status(html, kind) {
    $('euiStatus').innerHTML = html ? '<div class="eui-note ' + (kind || '') + '">' + html + '</div>' : '';
  }

  // The chart follows the screen theme; every EXPORT uses the print palette,
  // because the figure ends up on a white page.
  function currentPalette() {
    const forced = document.documentElement.getAttribute('data-theme');
    if (forced) return forced === 'dark' ? 'dark' : 'light';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  // --- form construction ---------------------------------------------------

  function buildValueInputs() {
    $('euiValues').innerHTML = C.METRICS.map(function (m) {
      return '<div class="eui-f">' +
        '<label for="euiV_' + m.key + '">' + m.label + ' — <span id="euiU_' + m.key + '"></span></label>' +
        '<input type="number" step="any" id="euiV_' + m.key + '">' +
        '</div>';
    }).join('');
    C.METRICS.forEach(function (m) { $('euiV_' + m.key).addEventListener('input', render); });
  }

  function buildToggles() {
    $('euiToggles').innerHTML = C.METRICS.map(function (m) {
      return '<div class="eui-check"><input type="checkbox" id="euiT_' + m.key + '" checked>' +
        '<label for="euiT_' + m.key + '">' + m.label +
        ' <span class="eui-itac" id="euiTN_' + m.key + '"></span></label></div>';
    }).join('');
    C.METRICS.forEach(function (m) { $('euiT_' + m.key).addEventListener('change', render); });
  }

  // An index with no benchmark row still computes and still appears in the
  // readout — it just cannot be charted. Say which, rather than letting the
  // checkbox look broken.
  function markUnbenchmarked() {
    const industry = $('euiIndustry').value;
    C.METRICS.forEach(function (m) {
      const note = $('euiTN_' + m.key);
      if (!note) return;
      note.textContent = M.lookup(benchmarks, industry, m.key) ? '' : '(no ITAC benchmark)';
    });
  }

  function fuelOptions(selected) {
    return M.FUELS.map(function (f) {
      return '<option value="' + f.key + '"' + (f.key === selected ? ' selected' : '') + '>' +
        f.label + ' (' + f.unit + ')</option>';
    }).join('');
  }

  // Other $ only exists on electricity: ITAC's fee stream is electric-only by
  // definition, so a value on the gas row would have no peer analogue.
  function otherCell(fuelKey) {
    return M.isElectric(fuelKey)
      ? '<input type="number" step="any" class="eui-other" placeholder="0">'
      : '<span class="na" title="Electric only">—</span>';
  }

  function addBillRow(fuelKey) {
    const key = fuelKey || 'electricity';
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td><select class="eui-fuel">' + fuelOptions(key) + '</select></td>' +
      '<td><input type="number" step="any" class="eui-qty" placeholder="0"></td>' +
      '<td><input type="number" step="any" class="eui-energy" placeholder="0"></td>' +
      '<td><input type="number" step="any" class="eui-demand" placeholder="0"></td>' +
      '<td class="' + (M.isElectric(key) ? '' : 'na') + '">' + otherCell(key) + '</td>' +
      '<td><button type="button" class="eui-drop" title="Remove row">×</button></td>';
    $('euiBills').querySelector('tbody').appendChild(tr);

    tr.addEventListener('input', recalc);
    tr.querySelector('.eui-fuel').addEventListener('change', function () {
      const k = this.value;
      const cell = tr.children[4];
      cell.className = M.isElectric(k) ? '' : 'na';
      cell.innerHTML = otherCell(k);
      recalc();
      buildHeatContent();
    });
    tr.querySelector('.eui-drop').addEventListener('click', function () {
      tr.remove();
      recalc();
      buildHeatContent();
    });
  }

  // Only offer overrides for the fuels actually in play.
  function buildHeatContent() {
    const used = [];
    billRows().forEach(function (r) { if (used.indexOf(r.fuelKey) === -1) used.push(r.fuelKey); });
    if (!used.length) {
      $('euiHeatContent').innerHTML = '<div class="eui-hint">Add a source first.</div>';
      return;
    }
    const prior = {};
    $('euiHeatContent').querySelectorAll('input[data-fuel]').forEach(function (el) {
      if (el.value !== '') prior[el.getAttribute('data-fuel')] = el.value;
    });
    $('euiHeatContent').innerHTML = used.map(function (key) {
      const f = M.fuel(key);
      if (!f) return '';
      return '<div class="eui-f">' +
        '<label for="euiHC_' + key + '">' + f.label + ' — MMBtu per ' + f.unit + '</label>' +
        '<input type="number" step="any" id="euiHC_' + key + '" data-fuel="' + key + '" placeholder="' + f.mmbtu + '"' +
        (prior[key] ? ' value="' + prior[key] + '"' : '') + '>' +
        '<div class="eui-hint">' + f.note + '</div></div>';
    }).join('');
    $('euiHeatContent').querySelectorAll('input[data-fuel]').forEach(function (el) {
      el.addEventListener('input', recalc);
    });
  }

  function buildFactorTable() {
    $('euiFactors').querySelector('tbody').innerHTML = M.FUELS.map(function (f) {
      return '<tr><td>' + f.label + '</td><td><code>' + f.unit + '</code></td>' +
        '<td><code>' + f.mmbtu + '</code></td><td>' + f.note + '</td></tr>';
    }).join('');
  }

  // --- reading the form ----------------------------------------------------

  function billRows() {
    return [].slice.call($('euiBills').querySelectorAll('tbody tr')).map(function (tr) {
      const key = tr.querySelector('.eui-fuel').value;
      const hc = $('euiHC_' + key);
      const other = tr.querySelector('.eui-other');
      return {
        fuelKey: key,
        quantity: num(tr.querySelector('.eui-qty').value),
        heatContent: hc ? num(hc.value) : null,
        energyCost: num(tr.querySelector('.eui-energy').value),
        demandCost: num(tr.querySelector('.eui-demand').value),
        otherCost: other ? num(other.value) : null
      };
    });
  }

  function denominators() {
    return {
      floorArea: num($('euiArea').value),
      employees: num($('euiEmployees').value),
      sales: num($('euiSales').value)
    };
  }

  function selectedKeys() {
    return C.METRICS.filter(function (m) {
      const el = $('euiT_' + m.key);
      return el && el.checked;
    }).map(function (m) { return m.key; });
  }

  function facilityValues() {
    const out = {};
    C.METRICS.forEach(function (m) { out[m.key] = num($('euiV_' + m.key).value); });
    return out;
  }

  // --- bill calculator -----------------------------------------------------

  function recalc() {
    const summary = M.summarize(billRows());
    const rates = M.blendedRates(summary);
    const idx = M.indices(summary, denominators());
    recalc.indices = idx;

    const L = [];
    L.push('<span class="k">Total site energy</span> <b>' + C.fmtEnergy(summary.mmbtu) + ' MMBtu/yr</b>');
    if (summary.mmbtu > 0 && summary.electricMMBtu > 0 && summary.fuelMMBtu > 0) {
      L.push('<span class="k">Mix</span> <b>' + Math.round(summary.electricMMBtu / summary.mmbtu * 100) +
        '% electric · ' + Math.round(summary.fuelMMBtu / summary.mmbtu * 100) + '% fuel</b>');
    }
    L.push('<span class="k">Cost</span> <b>' + C.fmtMoney(summary.energyCost) + '</b> energy + <b>' +
      C.fmtMoney(summary.demandCost) + '</b> demand + <b>' + C.fmtMoney(summary.otherCost) +
      '</b> other = <b>' + C.fmtMoney(summary.totalCost) + '</b>');
    if (rates.allPerMMBtu != null) {
      L.push('<span class="k">Blended</span> <b>' + C.fmtRate(rates.allPerMMBtu, 'MMBtu') + '</b>' +
        (rates.electricPerKWh ? ' · <b>' + C.fmtRate(rates.electricPerKWh, 'kWh') + '</b> electric' : ''));
    }
    C.METRICS.forEach(function (m) {
      const b = M.lookup(benchmarks, $('euiIndustry').value, m.key);
      const unit = b ? b.unit : m.unit;   // no benchmark row still has a unit
      const v = idx[m.key];
      L.push('<span class="k">' + m.label + '</span> <b>' +
        (v == null ? '– needs ' + m.denomName : C.fmtIndex(v, unit)) + '</b>' +
        (v != null ? ' <span class="k">' + C.unitPhrase(unit) + '</span>' : ''));
    });
    $('euiReadout').innerHTML = L.join('<br>');
  }

  // Writes every index the denominators allow. One that cannot be computed is
  // cleared rather than left holding a stale number from a previous entry.
  function applyCalc() {
    recalc();
    const idx = recalc.indices || {};
    let filled = 0;
    C.METRICS.forEach(function (m) {
      const el = $('euiV_' + m.key);
      if (idx[m.key] == null) {
        el.value = '';
      } else {
        el.value = Number(idx[m.key].toFixed(4));
        filled++;
      }
    });
    render();
    const missing = C.METRICS.length - filled;
    toast(filled
      ? filled + ' of ' + C.METRICS.length + ' filled in' + (missing ? ' — ' + missing + ' missing a denominator' : '')
      : 'Nothing to fill — check the inputs');
  }

  // --- render --------------------------------------------------------------

  function render() {
    const industry = $('euiIndustry').value;

    C.METRICS.forEach(function (m) {
      const b = M.lookup(benchmarks, industry, m.key);
      const el = $('euiU_' + m.key);
      if (el) el.textContent = C.prettyUnit(b ? b.unit : m.unit);
    });
    markUnbenchmarked();

    model = C.buildModel({
      benchmarks: benchmarks,
      industry: industry,
      selected: selectedKeys(),
      values: facilityValues(),
      denominators: denominators(),
      title: $('euiTitle').value.trim(),
      showTitle: !$('euiNoTitle').checked,
      showIQR: $('euiIQR').checked,
      dataNote: benchmarkNote
    });

    // Facility identity goes above the figure, never inside it — the exported
    // PNG has to be free of client-identifying text.
    const who = $('euiName').value.trim();
    $('euiChartHead').innerHTML = who
      ? '<div class="who">' + escapeHTML(who) + '</div>' +
        '<div class="what">vs. ' + escapeHTML(industry) + ' benchmark · not included in the exported image</div>'
      : '';

    $('euiChartBox').innerHTML = C.renderSVG(model, { palette: currentPalette() });
    $('euiProse').textContent = C.writeUp(model);
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // --- exports -------------------------------------------------------------

  function slug() {
    const s = ($('euiName').value.trim() || 'facility').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return s || 'facility';
  }

  function pngName() { return 'eui-benchmark-' + slug() + '.png'; }

  function download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function savePNG() {
    if (!model || !model.rows.length) return toast('Nothing to export yet');
    const svg = C.renderSVG(model, { palette: 'light' });
    const dims = svg.match(/width="(\d+)" height="(\d+)"/);
    const w = dims ? +dims[1] : 980, h = dims ? +dims[2] : 400;
    const scale = 3;                        // ~300 dpi across a 9.8 in figure
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    img.onload = function () {
      const cv = document.createElement('canvas');
      cv.width = w * scale;
      cv.height = h * scale;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      cv.toBlob(function (b) { download(b, pngName()); }, 'image/png');
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      toast('PNG export failed');
    };
    img.src = url;
  }

  // --- benchmark loading ---------------------------------------------------

  function useBenchmarks(rows, note) {
    const checked = M.validateBenchmarks(rows);
    benchmarks = checked.rows;
    benchmarkNote = note || '';

    const sel = $('euiIndustry');
    const prev = sel.value;
    sel.innerHTML = M.industries(benchmarks).map(function (i) {
      return '<option value="' + i.industry + '">' + (i.naics ? i.naics + ' — ' : '') + i.industry + '</option>';
    }).join('');
    if (prev) {
      for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === prev) { sel.value = prev; break; }
      }
    }

    // Placeholder data deliberately does NOT raise a banner. The warning that
    // matters is the one that travels with the deliverable: the chart footer
    // flags it in the figure itself, and writeUp() appends a NOTE to the
    // paragraph. A box on screen only nags about a state the user already knows.
    const messages = [];
    if (checked.problems.length) {
      messages.push('<strong>' + checked.problems.length + ' row(s) skipped:</strong> ' +
        checked.problems.slice(0, 3).join('; ') + (checked.problems.length > 3 ? '; …' : ''));
    }
    const units = M.unitWarnings(benchmarks);
    if (units.length) messages.push('<strong>Unit mismatch:</strong> ' + units.join('; ') + '.');
    status(messages.join('<br><br>'));

    recalc();
    render();
  }

  function loadBenchmarks() {
    fetch(BENCHMARK_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function (text) { useBenchmarks(M.parseCSV(text), 'built-in set'); })
      .catch(function (err) {
        // Almost always file:// , where fetch is blocked. Say what to do.
        status('<strong>Could not load ' + BENCHMARK_URL + '</strong> (' + err.message + '). ' +
          'Serve the folder rather than opening this page from disk — ' +
          '<code>python3 -m http.server 8899</code>.', 'bad');
      });
  }

  // --- init ----------------------------------------------------------------

  function init() {
    if (!M || !C) return;

    buildValueInputs();
    buildToggles();
    buildFactorTable();
    DEFAULT_ROWS.forEach(function (k) { addBillRow(k); });
    buildHeatContent();

    ['euiName', 'euiArea', 'euiEmployees', 'euiSales'].forEach(function (id) {
      $(id).addEventListener('input', function () { recalc(); render(); });
    });
    $('euiIndustry').addEventListener('change', function () { recalc(); render(); });
    $('euiIQR').addEventListener('change', render);
    $('euiTitle').addEventListener('input', render);
    $('euiNoTitle').addEventListener('change', function () {
      // A title box you can still type into while it is switched off is a trap.
      $('euiTitle').disabled = this.checked;
      render();
    });

    $('euiAddRow').addEventListener('click', function () { addBillRow('electricity'); buildHeatContent(); });
    $('euiApply').addEventListener('click', applyCalc);

    $('euiPng').addEventListener('click', savePNG);
    $('euiLatex').addEventListener('click', function () { copy(C.toLatex(model, pngName()), 'LaTeX figure'); });
    $('euiCopyProse').addEventListener('click', function () { copy(C.writeUpTex(model), 'Write-up'); });

    $('euiCsv').addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        const rows = M.parseCSV(String(reader.result));
        if (!rows.length) return toast('No rows found in that CSV');
        useBenchmarks(rows, 'loaded from ' + file.name);
        toast(rows.length + ' benchmark rows loaded');
      };
      reader.readAsText(file);
    });

    new MutationObserver(function () { if (model) render(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    loadBenchmarks();
  }

  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);
})();
