#!/usr/bin/env bash
# Medhjelpere: tre nye noder (Salg, Innhold, Drift) som lager prioriterte oppdrag ut fra data fra agentene.
# «Oppdater» henter listen på nytt og viser den. Du velger Godkjenn / Avvis / Ferdig per oppdrag.
# Medhjelperne forbereder bare. De sender aldri e-post eller poster noe selv.
# Status lagres i samme mappe som koordinatorens lager (se COORDINATOR_STORE), så den følger volumet når det er opprettet.
# Kjør fra roten av atlas-phase42:  bash scripts/30_medhjelpere.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f public/dashboard/jarvis.html ] && [ -f src/routes/coordinatorRoutes.js ] || { echo "Feil: kjør fra roten av atlas-phase42"; exit 1; }

cat > src/agents/oppdrag.js <<'JS_EOF'
// Medhjelperne Salg, Innhold og Drift. Regelbasert: leser siste resultat per agent og lager oppdrag.
// Ingen eksterne kall og ingenting sendes herfra. Hvert oppdrag har en stabil id, så status (godkjent/avvist/ferdig)
// overlever at listen lages på nytt. Endres grunnlaget (f.eks. ny e-post sendt), får oppdraget ny id og kommer tilbake.
const fs = require("fs");
const path = require("path");

const HELPERS = ["Salg", "Innhold", "Drift"];
const STATUSES = ["apen", "godkjent", "avvist", "ferdig"];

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

function counts(items) {
  const c = {};
  for (const h of HELPERS) c[h] = items.filter((o) => o.helper === h && o.status === "apen").length;
  return c;
}

module.exports = { generate, list, setStatus, counts, HELPERS, STATUSES, FILE };
JS_EOF

python3 - <<'PY'
import pathlib
# --- ruter ---
p = pathlib.Path('src/routes/coordinatorRoutes.js'); s = p.read_text()
if '/api/oppdrag' in s:
    print('ruter: allerede oppdatert')
else:
    old = '  app.post("/api/coordinator/tasks", requirePostKey'
    new = '''  // Medhjelpernes oppdrag: lages fra siste agentdata hver gang, status (godkjent/avvist/ferdig) lagres.
  app.get("/api/oppdrag", requireKey, (req, res) => {
    const oppdrag = require("../agents/oppdrag");
    const items = oppdrag.list(coordinator.latest());
    res.json({ success: true, data: { items, counts: oppdrag.counts(items) } });
  });

  app.post("/api/oppdrag/status", requireKey, (req, res) => {
    const { id, status } = req.body || {};
    try {
      res.json({ success: true, data: require("../agents/oppdrag").setStatus(coordinator.latest(), String(id || ""), String(status || "")) });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

''' + old
    assert s.count(old) == 1
    p.write_text(s.replace(old, new)); print('ruter: oppdatert')

# --- jarvis.html ---
p = pathlib.Path('public/dashboard/jarvis.html'); s = p.read_text()
if 'function openOppdrag' in s:
    print('jarvis.html: allerede oppdatert')
else:
    def rep(old, new):
        global s
        assert s.count(old) == 1, 'fant ikke: ' + old[:60]
        s = s.replace(old, new)
    rep('const SLOTS = 14;', 'const SLOTS = 16;')
    rep('let LAST_TASKS = [];', 'let LAST_TASKS = [];\nlet LAST_OPPDRAG = null;\nconst HELPERS = ["Salg", "Innhold", "Drift"];')
    rep('  for(const name of PLANNED){', '''  for(const h of HELPERS){
    const n = LAST_OPPDRAG ? (LAST_OPPDRAG.counts[h] || 0) : null;
    nodes.push({name: h, helper: h, status: n ? "waiting" : (n === 0 ? "ok" : ""), task: n === null ? "Venter på data" : (n ? n + " oppdrag" : "Ingen oppdrag"), planned: false});
  }
  for(const name of PLANNED){''')
    rep('    if(a.type === "booking"){ el.style.cursor', '    if(a.helper){ el.style.cursor = "pointer"; el.title = "Vis oppdrag"; el.addEventListener("click", () => openOppdrag(a.helper)); }\n    if(a.type === "booking"){ el.style.cursor')
    rep('  LAST_TASKS = tasks;\n', '  LAST_TASKS = tasks;\n  if(live && !locked){ try{ LAST_OPPDRAG = await getJson("/api/oppdrag"); }catch(_){} }\n')
    rep('// Oppdater: kjør gull + rapport på nytt', '''// Medhjelpere: oppdrag fra Salg, Innhold og Drift. De forbereder bare, ingenting sendes uten at du sier ja.
const OPP_STATUS = {apen: "åpen", godkjent: "godkjent", avvist: "avvist", ferdig: "ferdig"};
function oppdragHtml(helper){
  const all = (LAST_OPPDRAG && LAST_OPPDRAG.items) || [];
  const items = all.filter(o => !helper || o.helper === helper);
  if(!items.length) return "<p>Ingen oppdrag akkurat nå.</p>";
  const rows = items.map(o => `<tr><td><b>${esc(o.title)}</b><br><span style="opacity:.75">${esc(o.why)}</span><br><span style="opacity:.6">Effekt: ${esc(o.effect)}</span><br><span style="opacity:.6">Forbereder: ${esc(o.prepare)}</span></td><td>${esc(o.helper)}</td><td class="${o.status === "apen" ? "st-warn" : (o.status === "avvist" ? "st-paused" : "st-ok")}">${OPP_STATUS[o.status]}</td><td>${o.status === "apen" ? `<button class="go opp" data-id="${esc(o.id)}" data-s="godkjent">Godkjenn</button> <button class="go opp" data-id="${esc(o.id)}" data-s="avvist">Avvis</button>` : (o.status === "godkjent" ? `<button class="go opp" data-id="${esc(o.id)}" data-s="ferdig">Ferdig</button>` : "")}</td></tr>`).join("");
  return `<table><tr><th>Oppdrag</th><th>Hjelper</th><th>Status</th><th></th></tr>${rows}</table>`;
}
function bindOppdrag(helper){
  const body = document.getElementById("rpbody");
  body.querySelectorAll("button.opp").forEach(b => b.onclick = async () => {
    b.disabled = true;
    const k = lsGet(), h = {"content-type": "application/json"}; if(k) h["x-atlas-key"] = k;
    try{ await fetch(BASE + "/api/oppdrag/status", {method: "POST", headers: h, body: JSON.stringify({id: b.dataset.id, status: b.dataset.s})}); }catch(_){}
    try{ LAST_OPPDRAG = await getJson("/api/oppdrag"); }catch(_){}
    body.innerHTML = oppdragHtml(helper); bindOppdrag(helper);
    render(buildNodes(await getJson("/api/coordinator/agents").catch(() => []), LAST_TASKS));
  });
}
function openOppdrag(helper){
  const box = document.getElementById("rp"), body = document.getElementById("rpbody");
  document.querySelector("#rp h2").textContent = helper ? "Oppdrag · " + helper : "Oppdrag";
  box.hidden = false;
  if(!LAST_OPPDRAG){ body.textContent = "Ingen oppdrag ennå. Skriv inn koden og trykk Oppdater."; return; }
  body.innerHTML = oppdragHtml(helper); bindOppdrag(helper);
}

// Oppdater: kjør gull + rapport på nytt''')
    # Oppdater viser oppdrag i tillegg til morgenoppdateringen
    rep('    else { const j = await r.json(); body.innerHTML = `<pre>${esc(j.data.tekst)}</pre>`; }',
        '    else { const j = await r.json(); try{ LAST_OPPDRAG = await getJson("/api/oppdrag"); }catch(_){} const open = LAST_OPPDRAG ? LAST_OPPDRAG.items.filter(o => o.status === "apen") : []; body.innerHTML = `<pre>${esc(j.data.tekst)}</pre>` + (LAST_OPPDRAG ? `<h3>Nye oppdrag til medhjelperne (${open.length})</h3>` + oppdragHtml("") : ""); bindOppdrag(""); }')
    p.write_text(s); print('jarvis.html: oppdatert')
PY

cat > scripts/test_oppdrag.js <<'JS_EOF'
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.COORDINATOR_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "opp-")), "latest.json");
const { assessBooking } = require("../src/agents/handlers/bookingAgent");
const { assessSosial } = require("../src/agents/handlers/sosialAgent");
const { assessFronter } = require("../src/agents/handlers/fronterAgent");
const { assessOkonomi } = require("../src/agents/handlers/okonomiAgent");
const oppdrag = require("../src/agents/oppdrag");

const wrap = (r) => ({ result: r });
const latest = {
  booking: wrap(assessBooking({
    checkedAt: "2026-12-01T08:00:00Z",
    products: [{ name: "AI Booking", url: "https://x", status: 200, ms: 100 }, { name: "BonusShop", url: "https://y", status: 0, ms: 0 }],
    salons: [
      { name: "Luxe Salong", sent: 1, lastSentAt: "2026-11-20T08:00:00Z", replied: false },
      { name: "Mamselle Frisør", sent: 1, lastSentAt: "2026-11-29T08:00:00Z", replied: false },
      { name: "Ny Salong", sent: 0, replied: false },
    ],
  })),
  sosial: wrap(assessSosial({ channels: [{ name: "Instagram", posts: 5, views: 10 }], repeatedTexts: 4 })),
  fronter: wrap(assessFronter({ items: [{ front: "Bonusvarsel", name: "Scenario A", kind: "make", status: "error", detail: "Feilet" }, { front: "BonusShop", name: "B", kind: "railway", status: "ok" }] })),
  okonomi: wrap(assessOkonomi({ year: 2026, sources: [{ name: "Stripe", amountNok: 40000, count: 3, status: "ok" }] })),
};

const items = oppdrag.list(latest);
const ids = items.map((o) => o.id);
assert.strictEqual(new Set(ids).size, ids.length, "id-ene må være unike");
assert.ok(items.some((o) => o.helper === "Salg" && /Luxe Salong/.test(o.title)), "oppfølging av Luxe");
assert.ok(!items.some((o) => /Mamselle/.test(o.title) && /Følg opp/.test(o.title)), "Mamselle er for fersk");
assert.ok(items.some((o) => o.helper === "Salg" && /Kontakt Ny Salong/.test(o.title)));
assert.ok(items.some((o) => o.helper === "Drift" && /BonusShop er nede/.test(o.title)));
assert.ok(items.some((o) => o.helper === "Innhold"), "innhold ved gjentakelse");
assert.ok(items.some((o) => o.helper === "Drift" && /Scenario A/.test(o.title)));
assert.ok(items.some((o) => /momsregistrering/.test(o.title)), "moms 80 %");
assert.strictEqual(items[0].prio, 1, "sortert på prioritet");
assert.ok(items.every((o) => o.status === "apen"));
assert.ok(items.every((o) => o.title && o.why && o.effect && o.prepare));

const luxe = items.find((o) => /Følg opp Luxe/.test(o.title));
oppdrag.setStatus(latest, luxe.id, "godkjent");
assert.strictEqual(oppdrag.list(latest).find((o) => o.id === luxe.id).status, "godkjent");
assert.throws(() => oppdrag.setStatus(latest, "finnes-ikke", "ferdig"), /ukjent/);
assert.throws(() => oppdrag.setStatus(latest, luxe.id, "slett"), /ugyldig/);
assert.ok(fs.existsSync(oppdrag.FILE), "status lagret på disk");

const c = oppdrag.counts(oppdrag.list(latest));
assert.strictEqual(c.Salg, oppdrag.list(latest).filter((o) => o.helper === "Salg" && o.status === "apen").length);
assert.deepStrictEqual(oppdrag.generate({}), [], "ingen data gir ingen oppdrag");
assert.deepStrictEqual(oppdrag.generate(null), []);
console.log("oppdrag OK (" + items.length + " oppdrag)");
JS_EOF

node scripts/test_oppdrag.js
node -e 'const h=require("fs").readFileSync("public/dashboard/jarvis.html","utf8");new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);console.log("jarvis.html kompilerer")'
node -e 'require("./src/routes/coordinatorRoutes");console.log("ruter laster")'
node scripts/test_noder.js
echo "✅ Script 30 ferdig"
