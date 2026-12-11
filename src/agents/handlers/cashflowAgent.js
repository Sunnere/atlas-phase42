// Cashflow-agent: setter sammen siste tall fra Stripe, Provisjon, Kostnad, Regnskap og Økonomi
// til en enkel prognose for 30 og 90 dager. Ingen eksterne kall; leser bare koordinatorens lager.
// Prognosen er en fremskriving av dagens nivå, ikke en garanti.
const VAT_LIMIT = 50000;

function res(latest, type) {
  return latest && latest[type] && latest[type].result ? latest[type].result : null;
}

function assessCashflow(latest, now = new Date()) {
  latest = latest || {};
  const stripe = res(latest, "stripe");
  const provisjon = res(latest, "provisjon");
  const kostnad = res(latest, "kostnad");
  const okonomi = res(latest, "okonomi");
  const regnskap = res(latest, "regnskap");

  const missing = [];
  const sub = stripe && stripe.subscriptions && stripe.subscriptions.reported ? stripe.subscriptions : null;
  const mrrNok = sub && sub.mrr && Number.isFinite(sub.mrr.NOK) ? Math.round(sub.mrr.NOK / 100) : 0;
  if (!sub) missing.push("Stripe-abonnementer");
  const affiliateNok = provisjon && provisjon.totals ? Math.round(provisjon.totals.commissionNok) : 0;
  if (!provisjon) missing.push("Provisjon");
  const costNok = kostnad && kostnad.totals ? Math.round(kostnad.totals.monthlyNok) : 0;
  if (!kostnad) missing.push("Kostnader");

  const monthlyIn = mrrNok + affiliateNok;
  const monthlyNet = monthlyIn - costNok;
  const ytd = okonomi && Number.isFinite(okonomi.total) ? okonomi.total : null;
  if (ytd === null) missing.push("Økonomi (hittil i år)");

  let vatMonthsLeft = null;
  if (ytd !== null && monthlyIn > 0 && ytd < VAT_LIMIT) vatMonthsLeft = Math.round(((VAT_LIMIT - ytd) / monthlyIn) * 10) / 10;

  const flags = [];
  if (monthlyNet < 0) flags.push({ typ: "underskudd", tekst: `Faste kostnader (${costNok} kr/mnd) er høyere enn faste inntekter (${monthlyIn} kr/mnd)` });
  if (vatMonthsLeft !== null && vatMonthsLeft <= 3) flags.push({ typ: "moms", tekst: `Med dagens tempo nås momsgrensen om ca. ${vatMonthsLeft} måneder` });
  if (sub && sub.counts && sub.counts.pastDue > 0) flags.push({ typ: "forfalt", tekst: `${sub.counts.pastDue} abonnement har forfalt betaling` });
  if (missing.length) flags.push({ typ: "mangler", tekst: "Mangler tall fra: " + missing.join(", ") });

  return {
    asOf: now.toISOString(),
    monthly: { inNok: monthlyIn, mrrNok, affiliateNok, costNok, netNok: monthlyNet },
    forecast: { d30: monthlyNet, d90: monthlyNet * 3 },
    ytdNok: ytd,
    vat: { limit: VAT_LIMIT, monthsLeft: vatMonthsLeft, percent: okonomi ? okonomi.percent : null },
    lastBookkeeping: regnskap && regnskap.totals ? { ...regnskap.totals, period: regnskap.period || null } : null,
    sources: Object.fromEntries(["stripe", "provisjon", "kostnad", "okonomi", "regnskap"].map((t) => [t, latest[t] ? latest[t].finishedAt : null])),
    missing,
    flags,
    note: "Fremskriving av dagens nivå. Engangsinntekter er ikke med.",
  };
}

function checkCashflow(result) {
  if (!result || !result.monthly || !Number.isFinite(result.monthly.netNok)) return ["monthly mangler"];
  return [];
}

module.exports = { assessCashflow, checkCashflow, SOURCE_TYPES: ["stripe", "provisjon", "kostnad", "okonomi", "regnskap"] };
