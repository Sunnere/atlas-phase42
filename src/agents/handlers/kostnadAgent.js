// Kostnad-agent: faste kostnader per måned og kandidater for kutt.
// Ingen eksterne kall. Data leveres av en planlagt jobb (Railway-regning, abonnementer fra e-post):
//   checkedAt: ISO-tid
//   fx: { USD: 10.9, EUR: 11.7 }   kroner per enhet, valgfri (uten kurs telles beløpet ikke i NOK-summen)
//   items: [{ name, category, amount, currency, interval: "month"|"year", source, usage: "aktiv"|"lite"|"ingen"|"ukjent", note? }]
// Ingenting stoppes eller sies opp herfra. Kutt er forslag som Roy avgjør.
const PER_MONTH = { month: 1, year: 1 / 12, week: 52 / 12, day: 365 / 12 };
const USAGES = ["aktiv", "lite", "ingen", "ukjent"];

function assessKostnad(p) {
  if (!p || typeof p !== "object") throw new Error("payload mangler");
  if (!Array.isArray(p.items)) throw new Error("items må være en liste");
  const fx = p.fx && typeof p.fx === "object" ? p.fx : {};
  const rejected = [];
  const items = [];
  p.items.slice(0, 200).forEach((it, i) => {
    if (!it || typeof it.name !== "string" || !it.name) return rejected.push({ index: i, error: "name mangler" });
    const amount = Number(it.amount);
    if (!Number.isFinite(amount) || amount < 0) return rejected.push({ index: i, error: `${it.name}: amount ugyldig` });
    const currency = String(it.currency || "NOK").toUpperCase();
    const factor = PER_MONTH[String(it.interval || "month").toLowerCase()] || 1;
    const monthly = amount * factor;
    const rate = currency === "NOK" ? 1 : Number(fx[currency]);
    const monthlyNok = Number.isFinite(rate) && rate > 0 ? Math.round(monthly * rate) : null;
    items.push({
      name: it.name.slice(0, 80),
      category: String(it.category || "Annet").slice(0, 40),
      source: String(it.source || "").slice(0, 40),
      currency,
      monthly: Math.round(monthly * 100) / 100,
      monthlyNok,
      usage: USAGES.includes(it.usage) ? it.usage : "ukjent",
      note: it.note ? String(it.note).slice(0, 200) : "",
    });
  });

  const monthlyNok = items.reduce((a, x) => a + (x.monthlyNok || 0), 0);
  const unconverted = items.filter((x) => x.monthlyNok === null);
  const byCategory = {};
  for (const x of items) byCategory[x.category] = (byCategory[x.category] || 0) + (x.monthlyNok || 0);
  const cut = items.filter((x) => x.usage === "ingen" || x.usage === "lite").sort((a, b) => (b.monthlyNok || 0) - (a.monthlyNok || 0));
  const savingNok = cut.filter((x) => x.usage === "ingen").reduce((a, x) => a + (x.monthlyNok || 0), 0);

  const flags = [];
  for (const x of cut.slice(0, 8)) {
    flags.push({ typ: "kutt", navn: x.name, tekst: `${x.name}: ${x.monthlyNok !== null ? x.monthlyNok + " kr" : x.monthly + " " + x.currency}/mnd, bruk: ${x.usage}${x.note ? " (" + x.note + ")" : ""}` });
  }
  if (unconverted.length) flags.push({ typ: "valuta", tekst: `${unconverted.length} kostnad(er) mangler valutakurs og er ikke med i summen` });

  return {
    checkedAt: p.checkedAt || null,
    totals: { monthlyNok, yearlyNok: monthlyNok * 12, items: items.length, cutCandidates: cut.length, possibleSavingNok: savingNok },
    byCategory,
    items: items.sort((a, b) => (b.monthlyNok || 0) - (a.monthlyNok || 0)),
    flags,
    rejected,
    note: "Forslag til kutt. Ingenting er stoppet eller sagt opp.",
  };
}

function checkKostnad(result) {
  if (!result || !result.totals || !Number.isFinite(result.totals.monthlyNok)) return ["totals mangler"];
  return [];
}

module.exports = { assessKostnad, checkKostnad };
