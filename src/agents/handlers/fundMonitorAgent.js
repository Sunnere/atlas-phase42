// Fond-monitor: nøkkeltall fra månedlige sluttkurser. Samme regler som scripts/fund_score.py.
// Kun kursavkastning, uten utbytte. Score er et sorteringsverktøy, ikke et kjøpsråd.

const MIN_MONTHS = 36;
const GREEN_MIN_ANN = 6.0;
const GREEN_MAX_DD = -30.0;
const GREEN_MAX_VOL = 20.0;

function rating(m) {
  if (m.months < MIN_MONTHS) return "GRÅ (for kort historikk)";
  if (m.ann < 0) return "RØD";
  if (m.ann >= GREEN_MIN_ANN && m.mdd > GREEN_MAX_DD && m.vol < GREEN_MAX_VOL) return "GRØNN";
  return "ORANSJE";
}

function analyseFund(p) {
  if (!p || typeof p.name !== "string" || !p.name) throw new Error("name mangler");
  if (!Array.isArray(p.closes) || p.closes.length < 2) throw new Error("closes må ha minst to månedlige sluttkurser");

  const rows = p.closes
    .map((r) => {
      if (!r || !/^\d{4}-\d{2}$/.test(r.date) || !(Number(r.close) > 0)) {
        throw new Error("ugyldig rad: " + JSON.stringify(r));
      }
      return [r.date, Number(r.close)];
    })
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const closes = rows.map((r) => r[1]);
  const months = closes.length - 1;
  const years = months / 12;
  const last = closes[closes.length - 1];
  const total = (last / closes[0] - 1) * 100;
  const ann = (Math.pow(last / closes[0], 1 / years) - 1) * 100;

  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  let vol = 0;
  if (rets.length > 1) {
    const variance = rets.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (rets.length - 1);
    vol = Math.sqrt(variance) * Math.sqrt(12) * 100;
  }

  let peak = closes[0];
  let mdd = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = (c / peak - 1) * 100;
    if (dd < mdd) mdd = dd;
  }

  const m = { months, ann, vol, mdd };
  return {
    name: p.name,
    rating: rating(m),
    start: rows[0][0],
    end: rows[rows.length - 1][0],
    months,
    total,
    ann,
    vol,
    mdd,
    note: "Kun kursavkastning, uten utbytte. Sorteringsverktøy, ikke kjøpsråd.",
  };
}

// Standardliste når serveren henter selv: verdensindeks, USA, teknologi, eiendom (REIT), gull.
const DEFAULT_SYMBOLS = ["URTH", "SPY", "QQQ", "VNQ", "GLD"];
const TS_ENDPOINT = "https://api.twelvedata.com/time_series";

function symbolsFromEnv() {
  const raw = process.env.FUND_SYMBOLS;
  if (!raw) return DEFAULT_SYMBOLS;
  const list = raw.split(",").map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z0-9.\/:-]{1,20}$/.test(x));
  return list.length ? list.slice(0, 8) : DEFAULT_SYMBOLS;
}

// Henter månedlige sluttkurser fra Twelve Data. deps gjør testing mulig uten nettverk.
async function fetchMonthly(symbol, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const apiKey = deps.apiKey || process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) throw new Error("TWELVE_DATA_API_KEY mangler i miljøet");
  const url = `${TS_ENDPOINT}?symbol=${encodeURIComponent(symbol)}&interval=1month&outputsize=120&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetchFn(url);
  const j = await res.json();
  if (!res.ok || j.status === "error" || !Array.isArray(j.values)) throw new Error(`Twelve Data ${symbol}: ` + (j.message || `HTTP ${res.status}`));
  return j.values
    .map((v) => ({ date: String(v.datetime || "").slice(0, 7), close: Number(v.close) }))
    .filter((r) => /^\d{4}-\d{2}$/.test(r.date) && r.close > 0);
}

function summary(results, errors) {
  const counts = {};
  for (const r of results) counts[r.rating] = (counts[r.rating] || 0) + 1;
  return {
    batch: true,
    funds: results.sort((a, b) => b.ann - a.ann),
    counts: { funds: results.length, errors: errors.length, byRating: counts },
    errors,
    note: "Kun kursavkastning, uten utbytte. Sorteringsverktøy, ikke kjøpsråd.",
  };
}

// Fond-agenten tar tre former:
//   { name, closes }            ett fond (som før)
//   { funds: [{name, closes}] } flere fond i én oppgave
//   {} eller { symbols: [...] } serveren henter selv månedskurser fra Twelve Data
async function assessFund(p, deps = {}) {
  p = p || {};
  if (typeof p.name === "string" && Array.isArray(p.closes)) return analyseFund(p);
  const results = [];
  const errors = [];
  if (Array.isArray(p.funds)) {
    for (const f of p.funds.slice(0, 30)) {
      try { results.push(analyseFund(f)); } catch (err) { errors.push({ name: f && f.name, error: err.message }); }
    }
  } else {
    const symbols = Array.isArray(p.symbols) && p.symbols.length ? p.symbols.slice(0, 8).map(String) : symbolsFromEnv();
    for (const sym of symbols) {
      try { results.push(analyseFund({ name: sym, closes: await fetchMonthly(sym, deps) })); } catch (err) { errors.push({ name: sym, error: err.message }); }
    }
  }
  if (!results.length) throw new Error("ingen fond kunne analyseres: " + errors.map((e) => `${e.name}: ${e.error}`).slice(0, 3).join(" | "));
  return summary(results, errors);
}

function checkFund(result) {
  const problems = [];
  if (!result || typeof result !== "object") return ["tomt svar"];
  const list = result.batch ? result.funds : [result];
  if (!Array.isArray(list) || !list.length) return ["ingen fond i svaret"];
  for (const f of list) {
    if (!RATINGS.includes(f.rating)) problems.push(`${f.name}: rating ugyldig`);
    if (!Number.isFinite(f.ann)) problems.push(`${f.name}: annualisert avkastning ugyldig`);
  }
  return problems;
}

const RATINGS = ["GRØNN", "ORANSJE", "RØD", "GRÅ (for kort historikk)"];

module.exports = { analyseFund, assessFund, checkFund, rating, fetchMonthly, DEFAULT_SYMBOLS };
