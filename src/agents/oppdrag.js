// Medhjelperne Salg, Innhold og Drift. Regelbasert: leser siste resultat per agent og lager oppdrag.
// Ingen eksterne kall og ingenting sendes herfra. Hvert oppdrag har en stabil id, så status (godkjent/avvist/ferdig)
// overlever at listen lages på nytt. Endres grunnlaget (f.eks. ny e-post sendt), får oppdraget ny id og kommer tilbake.
const fs = require("fs");
const path = require("path");

const HELPERS = ["Salg", "Innhold", "Drift"];
const STATUSES = ["apen", "godkjent", "forberedt", "avvist", "ferdig"];

function res(latest, type) {
  return latest && latest[type] && latest[type].result ? latest[type].result : null;
}
function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9æøå]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
}

function generate(latest) {
  const out = [];
  const add = (helper, key, prio, title, why, effect, prepare) => out.push({ id: `${helper.toLowerCase()}:${key}`, helper, prio, title, why, effect, prepare });

  const booking = res(latest, "booking");
  if (booking) {
    for (const s of booking.salons.filter((x) => x.followUp)) {
      add("Salg", `oppfolging:${slug(s.name)}:${s.sent}`, 1, `Følg opp ${s.name}`,
        `${s.daysSince} dager siden første e-post, ingen svar.`,
        "Oppfølging er den billigste måten å få et svar på.",
        "Utkast til kort oppfølgings-e-post i Gmail (ikke sendt).");
    }
    for (const s of booking.salons.filter((x) => x.sent === 0)) {
      add("Salg", `kontakt:${slug(s.name)}`, 2, `Kontakt ${s.name}`, "Ikke kontaktet ennå.", "Flere salonger i løpet gir flere sjanser til første kunde.", "Utkast til første e-post i Gmail (ikke sendt).");
    }
    if (booking.counts.contacted >= 5 && booking.counts.replied === 0) {
      add("Salg", `ring:${booking.counts.contacted}`, 1, "Ring salongene i stedet for å sende e-post",
        `${booking.counts.contacted} kontaktet, ingen svar.`, "En telefon er ofte raskere enn en e-post som ikke åpnes.", "Ringeliste med salongnavn og kort manus.");
    }
    for (const p of booking.products.filter((x) => !x.ok)) {
      add("Drift", `nede:${slug(p.name)}`, 1, `${p.name} er nede`, `Svarer ${p.status || "ikke"}: ${p.url}`, "Salgsløpet peker på denne siden, så en død side koster kunder.", "Feilsøking og forslag til rettelse.");
    }
  }

  const sosial = res(latest, "sosial");
  if (sosial) {
    for (const f of sosial.flags) {
      if (f.typ === "gjentakelse") add("Innhold", `gjentakelse:${slug(f.tekst)}`, 2, "Skriv nye poster", f.tekst, "Varierte poster gir bedre rekkevidde enn samme tekst på nytt.", "Fem nye posttekster klare til godkjenning i Buffer (ikke publisert).");
      if (f.typ === "rekkevidde") add("Innhold", `rekkevidde:${slug(f.tekst)}`, 2, "Ny vinkel for lav rekkevidde", f.tekst, "Bedre åpningslinje og tidspunkt kan løfte visninger per post.", "Tre alternative åpningslinjer og forslag til tidspunkt.");
    }
    if (sosial.recommendation) add("Innhold", `anbefaling:${slug(sosial.recommendation).slice(0, 30)}`, 3, "Følg ukens anbefaling", sosial.recommendation.slice(0, 200), "Anbefalingen kommer fra siste ukes tall.", "Utkast til poster ut fra anbefalingen.");
  }

  const fronter = res(latest, "fronter");
  if (fronter) {
    for (const i of fronter.attention || []) {
      add("Drift", `front:${slug(i.front)}:${slug(i.name)}:${i.status}`, i.status === "error" ? 1 : 2, `${i.status === "error" ? "Fiks" : "Se på"} ${i.name} (${i.front})`, i.detail || (i.status === "error" ? "Feil" : "Obs"), "En stoppet automasjon betyr tapt omsetning eller varsler som uteblir.", "Feilsøking i Make/Railway og forslag til rettelse.");
    }
  }

  const okonomi = res(latest, "okonomi");
  if (okonomi) {
    for (const f of okonomi.flags) {
      if (f.typ === "moms") add("Drift", `moms:${Math.floor(okonomi.percent / 10)}`, 1, "Sjekk momsregistrering", f.tekst, "Å passere grensen uten å registrere seg gir tilleggsavgift.", "Oppsummering av omsetning per kilde og hva som må gjøres.");
      if (f.typ === "mangler") add("Drift", `mangler:${slug(f.tekst)}`, 3, "Fyll inn manglende inntektsdata", f.tekst, "Uten alle kilder er momstallet for lavt.", "Liste over hvilke kilder som mangler og hvordan de hentes.");
    }
  }

  const trading = res(latest, "trading");
  if (trading) {
    for (const f of trading.flags) {
      if (f.typ === "drift" || f.typ === "kurs") add("Drift", `trading:${f.typ}:${slug(f.tekst)}`, f.typ === "drift" ? 1 : 3, f.typ === "drift" ? "Sjekk aksjeroboten" : "Mangler kurs", f.tekst, "Roboten gir ikke gyldige signaler hvis driften står.", "Feilsøking i loggene på Mac-en.");
      if (f.typ === "tap") add("Drift", `trading:tap:${slug(f.tekst)}`, 3, "Se over posisjon med stort tap", f.tekst, "Papirkonto, så dette er læring og ikke penger. Ingen handelsråd herfra.", "Kort oversikt over hvorfor roboten kjøpte.");
    }
  }

  const stripe = res(latest, "stripe");
  if (stripe) {
    for (const f of stripe.flags) add("Drift", `stripe:${slug(f.tekst)}`, 1, "Stripe krever oppmerksomhet", f.tekst, "Disputes har svarfrist, feilede betalinger er tapt salg.", "Oversikt over saken og forslag til svar.");
  }

  const gmail = res(latest, "gmail");
  if (gmail && gmail.counts && gmail.counts.haster > 0) {
    add("Drift", `haster:${gmail.counts.haster}`, 1, `${gmail.counts.haster} haster-e-post venter`, "Markert som haster i innboksen.", "Rask respons på det som haster.", "Sammendrag og svarutkast (ikke sendt).");
  }

  const provisjon = res(latest, "provisjon");
  if (provisjon) {
    for (const t of (provisjon.top || []).slice(0, 2)) {
      add("Innhold", `promoter:${slug(t.name)}:${provisjon.period ? provisjon.period.to.slice(0, 7) : ""}`, 2, `Promoter ${t.name} i BonusShop`,
        `${t.name} ga ${Math.round(t.commission)} kr i provisjon siste 30 dager (${t.clicks} klikk).`,
        "Merket som allerede tjener penger gir mest igjen for ny trafikk.", "3 til 5 posttekster om merket som ideer i Buffer (ikke publisert).");
    }
    for (const f of provisjon.flags.filter((x) => x.typ === "ingen_salg").slice(0, 3)) {
      add("Drift", `ingensalg:${slug(f.merke)}`, 3, `Sjekk lenken til ${f.merke}`, f.tekst, "Mange klikk uten salg kan bety død lenke, feil sporing eller dårlig tilbud.", "Sjekk av sporingslenke og landingsside.");
    }
  }

  const kostnad = res(latest, "kostnad");
  if (kostnad) {
    for (const f of kostnad.flags.filter((x) => x.typ === "kutt").slice(0, 5)) {
      add("Drift", `kutt:${slug(f.navn)}`, 2, `Vurder å kutte ${f.navn}`, f.tekst, "Hver krone spart i faste kostnader går rett på bunnlinjen.", "Hva som bruker tjenesten og hvordan den stoppes trygt.");
    }
  }

  // Funn fra research-agentene (leads, partnere, vekst osv.) med medhjelper og høy score.
  const { agents: funnAgents } = require("./handlers/funnAgent");
  for (const [t, a] of Object.entries(funnAgents)) {
    for (const o of a.oppdrag(res(latest, t))) {
      add(o.helper, `${t}:${slug(o.key)}`, o.prio, o.title, o.why, "Funnet av agenten med høy score.", o.helper === "Salg" ? "Utkast til e-post i Gmail (ikke sendt)." : o.helper === "Innhold" ? "3 til 5 posttekster som ideer i Buffer (ikke publisert)." : "Kort plan for hva som må gjøres.");
    }
  }

  const cashflow = res(latest, "cashflow");
  if (cashflow) {
    for (const f of cashflow.flags.filter((x) => x.typ === "underskudd" || x.typ === "moms")) {
      add("Drift", `cashflow:${f.typ}`, 1, f.typ === "moms" ? "Momsgrensen nærmer seg" : "Faste kostnader over faste inntekter", f.tekst, "Gir tid til å handle før det blir et problem.", "Oversikt over inntekter og kostnader med forslag.");
    }
  }

  // Ferdige saker fra ATLAS Rapport (siste 30 dager). Utkast til mottakere lages bare når objektet har kontakter.
  const rk = require("./rapportKobling");
  const grense = Date.now() - 30 * 86400000;
  for (const sak of rk.inbox().filter((x) => Date.parse(x.receivedAt) > grense)) {
    const mott = rk.utsendingFor(sak);
    const til = mott.length ? `Gmail-utkast til ${[...new Set(mott.map((m) => m.rolle))].join(", ")} (ikke sendt).` : "Ingen kontakter på objektet ennå: legg inn kunde, selger eller vaktmester for å få utkast.";
    const key = `rapport:${slug(sak.instance)}:${sak.id}`;
    const rec = String(sak.recommendation || "");
    if (sak.kind === "defect") {
      add("Drift", key, sak.urgency === "akutt" ? 1 : 2, `Feilmelding: ${sak.title}`, [sak.fag.length ? "Fag: " + sak.fag.join(", ") : "", sak.place, sak.actions[0] || ""].filter(Boolean).join(" · "), "Rask utbedring hindrer større skade og misfornøyde gjester.", til);
    } else if (sak.kind === "inspection" || sak.kind === "documents") {
      const alvor = /UNNG|STOPP|AVOID/i.test(rec) || sak.highRisks > 0;
      add("Drift", key, alvor ? 1 : 2, `${sak.kind === "inspection" ? "Inspeksjon" : "Dokumentsjekk"}: ${sak.title}${rec ? " – " + rec : ""}`, [sak.highRisks ? sak.highRisks + " høy risiko" : "", sak.missingDocs.length ? sak.missingDocs.length + " dokumenter mangler" : "", sak.place].filter(Boolean).join(" · ") || "Rapport klar.", "Rapporten avgjør om du bør gå videre, forhandle eller la være.", til);
    } else if (mott.length) {
      add("Drift", key, 3, `Referat: ${sak.title}`, sak.actions.slice(0, 2).join(" · ") || "Referat klart.", "Alle parter får samme bilde av hva som ble avtalt.", til);
    }
    if (out.length && out[out.length - 1].id === `drift:${key}`) out[out.length - 1].rapport = { instance: sak.instance, id: sak.id };
  }

  out.sort((a, b) => a.prio - b.prio || a.helper.localeCompare(b.helper));
  return out;
}

// Status per oppdrag, lagres ved siden av koordinatorens lager.
const FILE = process.env.OPPDRAG_STORE || path.join(path.dirname(require("./store").FILE), "oppdrag-status.json");
let state = {};
try { state = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (_) { state = {}; }

function save() {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(state, null, 2)); }
  catch (err) { console.error("[oppdrag] kunne ikke lagre status:", err.message); }
}

function list(latest) {
  return generate(latest).map((o) => ({ ...o, status: (state[o.id] && state[o.id].status) || "apen", changedAt: (state[o.id] && state[o.id].at) || null }));
}

function setStatus(latest, id, status) {
  if (!STATUSES.includes(status)) throw new Error("ugyldig status");
  if (!generate(latest).some((o) => o.id === id)) throw new Error("ukjent oppdrag");
  state[id] = { status, at: new Date().toISOString() };
  save();
  return state[id];
}

// Godkjente oppdrag som en jobb skal lage utkast til. Bare det jobben trenger.
function approved(latest) {
  const rk = require("./rapportKobling");
  return list(latest).filter((o) => o.status === "godkjent").map((o) => {
    const base = { id: o.id, helper: o.helper, title: o.title, why: o.why, prepare: o.prepare };
    if (!o.rapport) return base;
    const sak = rk.inbox().find((x) => x.id === o.rapport.id && x.instance === o.rapport.instance);
    if (!sak) return base;
    const mottakere = rk.utsendingFor(sak);
    if (!mottakere.length) return base;
    return { ...base, utsending: { sak: { kind: sak.kind, title: sak.title, place: sak.place, recommendation: sak.recommendation, fag: sak.fag, actions: sak.actions, missingDocs: sak.missingDocs, summary: sak.summary }, mottakere } };
  });
}

// Jobben melder at utkastet er klart. Bare godkjente oppdrag kan gå videre.
function markPrepared(latest, id) {
  const o = list(latest).find((x) => x.id === id);
  if (!o) throw new Error("ukjent oppdrag");
  if (o.status !== "godkjent") throw new Error("oppdraget er ikke godkjent");
  state[id] = { status: "forberedt", at: new Date().toISOString() };
  save();
  return state[id];
}

function counts(items) {
  const c = {};
  for (const h of HELPERS) c[h] = items.filter((o) => o.helper === h && o.status === "apen").length;
  return c;
}

module.exports = { generate, list, setStatus, approved, markPrepared, counts, HELPERS, STATUSES, FILE };
