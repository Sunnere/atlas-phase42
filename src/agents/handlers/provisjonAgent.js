// Provisjon-agent (BonusShop): henter provisjon, klikk og salg per merke fra Adtraction.
// Serveren henter selv med ADTRACTION_TOKEN (partner-token). Kun lesing.
// Payload kan også ha programs: [{ name, network, commission, clicks, sales, currency }] fra andre nettverk (f.eks. Awin),
// som legges til tallene fra Adtraction. Beløp i hele kroner.
const ENDPOINT = "https://api.adtraction.net/v2/partner/statistics/programs/";
const MIN_CLICKS_NO_SALE = 50; // så mange klikk uten salg flagges
const DROP_ALERT = 0.3; // fall i provisjon over 30 % mot forrige periode flagges

function isoDay(d) {
  return d.toISOString().slice(0, 10);
}

async function fetchPrograms(from, to, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const token = deps.token || process.env.ADTRACTION_TOKEN;
  if (!token) throw new Error("ADTRACTION_TOKEN mangler i miljøet");
  const res = await fetchFn(ENDPOINT, {
    method: "POST",
    headers: { "X-Token": token, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ fromDate: from, toDate: to, currency: "NOK", market: "NO", transactionStatus: 3 }),
  });
  let j = null;
  try { j = await res.json(); } catch (_) { j = null; }
  if (!res.ok) throw new Error(`Adtraction HTTP ${res.status}` + (j && j.message ? `: ${j.message}` : ""));
  if (!Array.isArray(j)) throw new Error("Adtraction svarte ikke med en liste");
  return j.map((r) => ({
    name: String(r.programName || r.programId || "Ukjent"),
    network: "Adtraction",
    commission: Number(r.commission || 0),
    clicks: Number(r.clicksUnique || r.clicks || 0),
    sales: Number(r.sales || 0) + Number(r.leads || 0),
    orderValue: Number(r.orderValue || 0),
    currency: String(r.currency || "NOK").toUpperCase(),
  }));
}

function normalise(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && p.name)
    .map((p) => ({
      name: String(p.name).slice(0, 80),
      network: String(p.network || "Annet").slice(0, 30),
      commission: Number(p.commission || 0),
      clicks: Number(p.clicks || 0),
      sales: Number(p.sales || 0),
      orderValue: Number(p.orderValue || 0),
      currency: String(p.currency || "NOK").toUpperCase(),
    }))
    .filter((p) => Number.isFinite(p.commission) && Number.isFinite(p.clicks));
}

function total(list) {
  return Math.round(list.filter((p) => p.currency === "NOK").reduce((a, p) => a + p.commission, 0) * 100) / 100;
}

async function assessProvisjon(p, deps = {}) {
  p = p || {};
  const now = deps.now ? new Date(deps.now) : new Date();
  const day = 24 * 3600 * 1000;
  const to = isoDay(now);
  const from = isoDay(new Date(now.getTime() - 29 * day));
  const prevTo = isoDay(new Date(now.getTime() - 30 * day));
  const prevFrom = isoDay(new Date(now.getTime() - 59 * day));

  const errors = [];
  let current = [];
  let previous = [];
  if (p.skipAdtraction !== true) {
    try {
      current = await fetchPrograms(from, to, deps);
      previous = await fetchPrograms(prevFrom, prevTo, deps);
    } catch (err) {
      errors.push({ network: "Adtraction", error: err.message });
    }
  }
  const extra = normalise(p.programs);
  current = current.concat(extra);
  if (!current.length && errors.length) throw new Error(errors.map((e) => `${e.network}: ${e.error}`).join(" | "));

  const programs = current.sort((a, b) => b.commission - a.commission).map((x) => ({
    ...x,
    epc: x.clicks > 0 ? Math.round((x.commission / x.clicks) * 100) / 100 : 0,
  }));
  const sum = total(programs);
  const prevSum = total(previous);
  const flags = [];
  const noSale = programs.filter((x) => x.clicks >= MIN_CLICKS_NO_SALE && x.sales === 0);
  for (const x of noSale.slice(0, 5)) flags.push({ typ: "ingen_salg", merke: x.name, tekst: `${x.name}: ${x.clicks} klikk uten salg siste 30 dager` });
  if (prevSum > 0 && sum < prevSum * (1 - DROP_ALERT)) {
    flags.push({ typ: "fall", tekst: `Provisjon falt fra ${Math.round(prevSum)} til ${Math.round(sum)} kr mot forrige 30 dager` });
  }
  for (const e of errors) flags.push({ typ: "feil", tekst: `${e.network}: ${e.error}` });

  return {
    period: { from, to },
    previousPeriod: { from: prevFrom, to: prevTo },
    totals: {
      commissionNok: sum,
      previousNok: prevSum,
      clicks: programs.reduce((a, x) => a + x.clicks, 0),
      sales: programs.reduce((a, x) => a + x.sales, 0),
      programs: programs.length,
      earning: programs.filter((x) => x.commission > 0).length,
    },
    top: programs.filter((x) => x.commission > 0).slice(0, 5),
    programs: programs.slice(0, 50),
    flags,
    errors,
    note: "Godkjent + ventende provisjon. Kun lesing fra nettverkene.",
  };
}

function checkProvisjon(result) {
  if (!result || !result.totals || !Number.isFinite(result.totals.commissionNok)) return ["totals mangler"];
  if (!Array.isArray(result.programs)) return ["programs mangler"];
  return [];
}

module.exports = { assessProvisjon, checkProvisjon, fetchPrograms, ENDPOINT };
