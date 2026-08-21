// Shared energy-index engine for the EUI / ECI benchmark calculator.
//
// Pure computation — no DOM, no Plotly — so it stays reusable and easy to test.
// Attaches a single global namespace, window.EUIMetrics. Loaded before the
// per-calculator script, the same way power-profile.js is.
//
// EVERYTHING HERE IS SITE ENERGY. Utility bills report delivered energy, that is
// what an onsite assessment measures, and it is the basis the benchmark ranges
// must be on. No site-to-source multipliers are applied anywhere.
(function () {

  // --- Fuel heat contents --------------------------------------------------
  //
  // MMBtu delivered per unit, higher heating value. Only the sources that
  // actually turn up on an assessment; "Other (MMBtu)" is the escape hatch for
  // anything unusual.
  //
  // The CCF (100 ft3) / MCF (1000 ft3) parentheticals are load-bearing:
  // Portfolio Manager reads M as million, utility bills read M as thousand.
  // Spelling out the volume is what stops that from biting someone.
  //
  // `heatContent` is editable in the UI — natural gas heat content varies by
  // utility and by month, and the real number is usually printed on the bill.
  const FUELS = [
    { key: 'electricity',       label: 'Electricity',          unit: 'kWh',            mmbtu: 0.003412, kind: 'electric',
      note: '1 kWh = 3,412 Btu (ITAC Training, Power and Energy). Site energy — no generation losses.' },
    { key: 'electricity_mwh',   label: 'Electricity',          unit: 'MWh',            mmbtu: 3.412,    kind: 'electric',
      note: '1,000 x the kWh factor.' },
    { key: 'natural_gas_therm', label: 'Natural gas',          unit: 'therm',          mmbtu: 0.1,      kind: 'fuel',
      note: '1 therm = 100,000 Btu by definition (ITAC Training, Utilities). Exact.' },
    { key: 'natural_gas_ccf',   label: 'Natural gas',          unit: 'CCF (100 ft3)',  mmbtu: 0.103,    kind: 'fuel',
      note: '1 CCF ~ 1.03 therms ~ 0.103 MMBtu (ITAC Training, Utilities). Check the bill.' },
    { key: 'natural_gas_mcf',   label: 'Natural gas',          unit: 'MCF (1000 ft3)', mmbtu: 1.03,     kind: 'fuel',
      note: '10 x the CCF factor. Check the bill.' },
    { key: 'natural_gas_dth',   label: 'Natural gas',          unit: 'dekatherm',      mmbtu: 1.0,      kind: 'fuel',
      note: '1 dekatherm = 10 therms = 1 MMBtu. Exact.' },
    { key: 'fuel_oil_2',        label: 'Fuel oil #2 / diesel', unit: 'gallon',         mmbtu: 0.1385,   kind: 'fuel',
      note: '~138,500 Btu/gal (ITAC Training, Utilities).' },
    { key: 'propane',           label: 'Propane / LPG',        unit: 'gallon',         mmbtu: 0.092,    kind: 'fuel',
      note: '~91,500 Btu/gal (ITAC Training, Utilities).' },
    { key: 'fuel_oil_6',        label: 'Fuel oil #6',          unit: 'gallon',         mmbtu: 0.150,    kind: 'fuel',
      note: '150,000 Btu/gal (ENERGY STAR Portfolio Manager). ITAC docs cover only #2 and propane.' },
    { key: 'mmbtu',             label: 'Other',                unit: 'MMBtu',          mmbtu: 1,        kind: 'fuel',
      note: 'Pass-through for any source already metered in MMBtu.' }
  ];

  const FUEL_BY_KEY = {};
  FUELS.forEach(function (f) { FUEL_BY_KEY[f.key] = f; });

  function fuel(key) { return FUEL_BY_KEY[key] || null; }

  function isElectric(key) {
    const f = fuel(key);
    return !!f && f.kind === 'electric';
  }

  // Convert a metered quantity to MMBtu. `heatContent` overrides the default
  // factor (same units: MMBtu per unit) when the utility publishes its own.
  function toMMBtu(quantity, fuelKey, heatContent) {
    const q = Number(quantity);
    if (!isFinite(q) || q === 0) return 0;
    const override = Number(heatContent);
    const factor = (heatContent != null && heatContent !== '' && isFinite(override) && override > 0)
      ? override
      : (fuel(fuelKey) ? fuel(fuelKey).mmbtu : null);
    if (factor == null) return 0;
    return q * factor;
  }

  // --- Annual energy and cost roll-up --------------------------------------
  //
  // An entry is one row of the utility summary:
  //   { fuelKey, quantity, heatContent, energyCost, demandCost, otherCost }
  //
  // otherCost (delivery, customer charges, riders, surcharges, taxes) is only
  // collected on electricity: ITAC stores one cost field per fuel, so the fee
  // stream is electric-only by definition and a value on the gas row would have
  // no peer analogue. The engine ignores it elsewhere rather than trusting the
  // caller to have hidden the input.
  function summarize(entries) {
    const out = {
      mmbtu: 0, electricMMBtu: 0, fuelMMBtu: 0, kWh: 0,
      energyCost: 0, demandCost: 0, otherCost: 0, totalCost: 0,
      byFuel: []
    };
    (entries || []).forEach(function (e) {
      const mmbtu = toMMBtu(e.quantity, e.fuelKey, e.heatContent);
      const energyCost = num(e.energyCost);
      const demandCost = num(e.demandCost);
      const otherCost = isElectric(e.fuelKey) ? num(e.otherCost) : 0;

      out.mmbtu += mmbtu;
      if (isElectric(e.fuelKey)) {
        out.electricMMBtu += mmbtu;
        out.kWh += mmbtu / FUEL_BY_KEY.electricity.mmbtu;  // so a blended $/kWh can be quoted
      } else {
        out.fuelMMBtu += mmbtu;
      }

      out.energyCost += energyCost;
      out.demandCost += demandCost;
      out.otherCost += otherCost;

      if (mmbtu > 0 || energyCost + demandCost + otherCost > 0) {
        const f = fuel(e.fuelKey);
        out.byFuel.push({
          fuelKey: e.fuelKey,
          label: f ? f.label : e.fuelKey,
          unit: f ? f.unit : '',
          quantity: num(e.quantity),
          mmbtu: mmbtu,
          cost: energyCost + demandCost + otherCost
        });
      }
    });
    out.totalCost = out.energyCost + out.demandCost + out.otherCost;
    out.byFuel.forEach(function (r) {
      r.share = out.mmbtu > 0 ? r.mmbtu / out.mmbtu : 0;
    });
    return out;
  }

  function num(v) {
    const n = parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  // A denominator has to be a real positive number; anything else yields a null
  // index rather than Infinity or NaN.
  function positive(v) {
    const n = parseFloat(v);
    return isFinite(n) && n > 0 ? n : null;
  }

  // Blended unit prices — what every downstream savings estimate is multiplied
  // by, so they are shown rather than buried.
  function blendedRates(s) {
    return {
      electricPerKWh: s.kWh > 0 ? (s.totalCost * electricShare(s)) / s.kWh : null,
      allPerMMBtu: s.mmbtu > 0 ? s.totalCost / s.mmbtu : null
    };
  }

  function electricShare(s) {
    if (s.mmbtu <= 0 || s.totalCost <= 0) return 0;
    if (s.electricMMBtu >= s.mmbtu) return 1;
    let electricCost = 0;
    s.byFuel.forEach(function (r) {
      if (isElectric(r.fuelKey)) electricCost += r.cost;
    });
    return electricCost / s.totalCost;
  }

  // --- The four indices ----------------------------------------------------
  //
  //   area_eui   1000 x total site MMBtu / ft2        kBtu/ft2-yr
  //   worker_eui total site MMBtu / employees         MMBtu/employee-yr
  //   sales_eui  total site MMBtu / (sales / 1000)    MMBtu/$1000 sales
  //   eci        all energy cost / ft2                $/ft2-yr
  //
  // The first three are three normalisations of ONE energy total. They are
  // alternative views and are never summed — nothing in this file adds them.
  //
  // Sales, not physical production: it is what the ITAC database stores
  // (ASSESS.sales) and the only denominator comparable across plants.
  function indices(summary, denominators) {
    const d = denominators || {};
    const area = positive(d.floorArea);
    const employees = positive(d.employees);
    const sales = positive(d.sales);

    return {
      area_eui:   area ? (summary.mmbtu * 1000) / area : null,
      worker_eui: employees ? summary.mmbtu / employees : null,
      sales_eui:  sales ? summary.mmbtu / (sales / 1000) : null,
      eci:        area ? summary.totalCost / area : null
    };
  }

  const INDEX_KEYS = ['area_eui', 'worker_eui', 'sales_eui', 'eci'];

  // --- Benchmark data ------------------------------------------------------

  function parseCSV(text) {
    if (!text) return [];
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let cell = '', row = [], quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; }
        } else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    if (!rows.length) return [];

    const headers = rows[0].map(function (h) { return h.trim(); });
    const numeric = ['low', 'p25', 'median', 'p75', 'high', 'n'];
    return rows.slice(1)
      .filter(function (r) { return r.length > 1 && r.some(function (v) { return v.trim() !== ''; }); })
      .map(function (r) {
        const o = {};
        headers.forEach(function (h, i) { o[h] = (r[i] == null ? '' : r[i]).trim(); });
        numeric.forEach(function (k) {
          o[k] = (o[k] === '' || o[k] == null) ? null : (isFinite(parseFloat(o[k])) ? parseFloat(o[k]) : null);
        });
        return o;
      });
  }

  // A benchmark row needs a median — that is the published ITAC value. low/high
  // and the quartiles are optional: ITAC publishes a single number per industry
  // per index, not a distribution, so most rows arrive with median alone and the
  // chart draws a benchmark comparison instead of a range.
  function hasRange(b) {
    return !!b && b.low != null && b.high != null;
  }

  function validateBenchmarks(rows) {
    const ok = [], problems = [];
    (rows || []).forEach(function (r, i) {
      const where = (r.industry || '?') + ' / ' + (r.metric || '?') + ' (row ' + (i + 2) + ')';
      if (!r.industry || !r.metric) { problems.push(where + ': missing industry or metric'); return; }
      if (INDEX_KEYS.indexOf(r.metric) === -1) { problems.push(where + ': unknown metric'); return; }
      if (r.median == null) { problems.push(where + ': needs a median (the benchmark value)'); return; }
      if ((r.low == null) !== (r.high == null)) {
        problems.push(where + ': give both low and high, or neither'); return;
      }
      const ladder = [r.low, r.p25, r.median, r.p75, r.high].filter(function (v) { return v != null; });
      for (let k = 1; k < ladder.length; k++) {
        if (ladder[k] < ladder[k - 1]) { problems.push(where + ': range is out of order'); return; }
      }
      ok.push(r);
    });
    return { rows: ok, problems: problems };
  }

  // The calculator always produces kBtu/ft2 for the area index, MMBtu for the
  // other two energy indices, and dollars for the cost index. A benchmark set on
  // a different unit would still draw — with a marker off by a factor of 1000
  // and no visible sign. Advisory, not fatal: the label may just be unusual.
  const EXPECTED_UNIT = {
    area_eui:   { test: /kbtu/i,  want: 'kBtu per ft2 (e.g. "kBtu/ft2-yr")' },
    worker_eui: { test: /mmbtu/i, want: 'MMBtu per employee (e.g. "MMBtu/employee-yr")' },
    // kBtu/$ is ITAC's published unit; MMBtu/$1000 is numerically identical and
    // is what the readout label says, so accept either.
    sales_eui:  { test: /kbtu|mmbtu/i, want: 'kBtu per $ of shipments (equivalently MMBtu/$1000)' },
    eci:        { test: /^\$/,    want: 'dollars per ft2 (e.g. "$/ft2-yr")' }
  };

  function unitWarnings(rows) {
    const out = [], seen = {};
    (rows || []).forEach(function (r) {
      const rule = EXPECTED_UNIT[r.metric];
      if (!rule || !r.unit || rule.test.test(r.unit)) return;
      const key = r.metric + '|' + r.unit;
      if (seen[key]) return;
      seen[key] = true;
      out.push(r.metric + ' is in "' + r.unit + '" but the calculator produces ' + rule.want +
        ' — check the benchmark set before trusting the marker position');
    });
    return out;
  }

  function industries(rows) {
    const seen = [], byName = {};
    (rows || []).forEach(function (r) {
      if (!byName[r.industry]) {
        byName[r.industry] = true;
        seen.push({ industry: r.industry, naics: r.naics || '' });
      }
    });
    return seen;
  }

  function lookup(rows, industry, metric) {
    let found = null;
    (rows || []).forEach(function (r) {
      if (!found && r.industry === industry && r.metric === metric) found = r;
    });
    return found;
  }

  // --- Position within the peer distribution -------------------------------

  // Piecewise-linear interpolation through whichever of low/p25/median/p75/high
  // are present. Returns 0-100, or null when the row is a single published
  // benchmark — one point is not a distribution and cannot yield a percentile.
  function percentile(value, b) {
    const pts = [];
    if (b.low != null)    pts.push([b.low, 0]);
    if (b.p25 != null)    pts.push([b.p25, 25]);
    if (b.median != null) pts.push([b.median, 50]);
    if (b.p75 != null)    pts.push([b.p75, 75]);
    if (b.high != null)   pts.push([b.high, 100]);
    pts.sort(function (a, c) { return a[0] - c[0]; });
    if (pts.length < 2) return null;
    if (value <= pts[0][0]) return 0;
    if (value >= pts[pts.length - 1][0]) return 100;
    for (let i = 0; i < pts.length - 1; i++) {
      const x0 = pts[i][0], y0 = pts[i][1], x1 = pts[i + 1][0], y1 = pts[i + 1][1];
      if (value >= x0 && value <= x1) {
        return x1 === x0 ? y1 : y0 + (value - x0) / (x1 - x0) * (y1 - y0);
      }
    }
    return null;
  }

  // Lower is better on every index: less energy and less money per unit of the
  // same output.
  //
  // Against a single published benchmark there are only two meaningful states,
  // at-or-below and above. "poor" is reserved for rows that actually carry
  // quartiles and land in the top one — calling a facility 2% over the
  // benchmark "poor" would read as a finding the data cannot support.
  function rating(value, b) {
    if (b.median != null && value <= b.median) return 'good';
    if (b.p75 != null && value > b.p75) return 'poor';
    return 'mid';
  }

  // Signed fraction by which the facility misses the benchmark: +0.15 is 15%
  // above (worse), -0.20 is 20% below (better).
  function relativeToBenchmark(value, b) {
    if (!b || b.median == null || !(b.median > 0) || value == null) return null;
    return (value - b.median) / b.median;
  }

  // Annual saving from moving this facility to `target` on one index, in that
  // index's own currency. Null when the denominator is unknown.
  //
  // NOT additive across the three energy indices — each is the same physical
  // energy gap viewed through a different denominator.
  function savingsToTarget(metric, value, target, denominators) {
    const d = denominators || {};
    if (value == null || target == null || value <= target) return null;
    const gap = value - target;
    let denom = null;
    switch (metric) {
      case 'area_eui':
        denom = positive(d.floorArea);
        // kBtu/ft2 x ft2 = kBtu -> MMBtu
        return denom ? { amount: gap * denom / 1000, unit: 'MMBtu/yr', kind: 'energy' } : null;
      case 'worker_eui':
        denom = positive(d.employees);
        return denom ? { amount: gap * denom, unit: 'MMBtu/yr', kind: 'energy' } : null;
      case 'sales_eui':
        denom = positive(d.sales);
        // MMBtu/$1000 x ($ / 1000) = MMBtu
        return denom ? { amount: gap * (denom / 1000), unit: 'MMBtu/yr', kind: 'energy' } : null;
      case 'eci':
        denom = positive(d.floorArea);
        return denom ? { amount: gap * denom, unit: '$/yr', kind: 'cost' } : null;
      default:
        return null;
    }
  }

  window.EUIMetrics = {
    FUELS: FUELS,
    INDEX_KEYS: INDEX_KEYS,
    fuel: fuel,
    isElectric: isElectric,
    toMMBtu: toMMBtu,
    summarize: summarize,
    blendedRates: blendedRates,
    indices: indices,
    parseCSV: parseCSV,
    validateBenchmarks: validateBenchmarks,
    hasRange: hasRange,
    relativeToBenchmark: relativeToBenchmark,
    unitWarnings: unitWarnings,
    industries: industries,
    lookup: lookup,
    percentile: percentile,
    rating: rating,
    savingsToTarget: savingsToTarget
  };
})();
