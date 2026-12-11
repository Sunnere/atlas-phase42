// Investering-agent: samler fond, gull og aksjeroboten i én oversikt. Leser bare koordinatorens lager.
// Sorteringsverktøy, ikke kjøpsråd.
function res(latest, type) {
  return latest && latest[type] && latest[type].result ? latest[type].result : null;
}

function assessInvestering(latest, now = new Date()) {
  latest = latest || {};
  const fund = res(latest, "fund");
  const gold = res(latest, "gold");
  const trading = res(latest, "trading");
  const funds = fund ? (fund.batch ? fund.funds : [fund]) : [];
  const missing = [];
  if (!funds.length) missing.push("Fond");
  if (!gold) missing.push("Gull");
  if (!trading) missing.push("Trading");

  const green = funds.filter((f) => f.rating === "GRØNN").map((f) => f.name);
  const red = funds.filter((f) => f.rating === "RØD").map((f) => f.name);
  const best = funds.slice().sort((a, b) => b.ann - a.ann)[0] || null;
  const flags = [];
  if (red.length) flags.push({ typ: "rød", tekst: `Negativ avkastning over perioden: ${red.join(", ")}` });
  if (trading && Number.isFinite(trading.roboPct) && Number.isFinite(trading.spyPct) && trading.roboPct < trading.spyPct) {
    flags.push({ typ: "robot", tekst: `Aksjeroboten (${trading.roboPct} %) ligger bak S&P 500 (${trading.spyPct} %) på papirkontoen` });
  }
  if (missing.length) flags.push({ typ: "mangler", tekst: "Mangler tall fra: " + missing.join(", ") });

  return {
    asOf: now.toISOString(),
    funds: funds.map((f) => ({ name: f.name, rating: f.rating, ann: Math.round(f.ann * 10) / 10, mdd: Math.round(f.mdd * 10) / 10, vol: Math.round(f.vol * 10) / 10 })),
    green,
    best: best ? { name: best.name, ann: Math.round(best.ann * 10) / 10 } : null,
    gold: gold ? { price: gold.price, percentChange: gold.percentChange } : null,
    trading: trading ? { roboPct: trading.roboPct, spyPct: trading.spyPct, positions: Array.isArray(trading.positions) ? trading.positions.length : null } : null,
    missing,
    flags,
    note: "Sorteringsverktøy basert på historiske kurser. Ikke kjøpsråd.",
  };
}

function checkInvestering(result) {
  if (!result || !Array.isArray(result.funds) || !Array.isArray(result.missing)) return ["funds mangler"];
  return [];
}

module.exports = { assessInvestering, checkInvestering, SOURCE_TYPES: ["fund", "gold", "trading"] };
