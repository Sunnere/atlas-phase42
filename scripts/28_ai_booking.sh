#!/usr/bin/env bash
# ATLAS Matrix: «AI-booking»-agent – salgsløpet mot salonger + at produktsidene er oppe.
#  - agent «booking»: produkter (nett oppe?), salonger kontaktet, svar, oppfølging som bør sendes
#  - jarvis.html: node «AI-booking» (klikk = tabell), plass til 14 noder
#  - briefing: ny seksjon, og «oppfølging» i dagens gjøremål
# Kjør fra roten av atlas-phase42:  bash scripts/28_ai_booking.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f src/agents/coordinator.js ] && [ -f src/agents/briefing.js ] && [ -f public/dashboard/jarvis.html ] || { echo "Feil: kjør fra roten av atlas-phase42"; exit 1; }

cat > src/agents/handlers/bookingAgent.js <<'JS_EOF'
// AI-booking-agent: salgsløpet mot salonger og om produktsidene er oppe.
// Ingen eksterne kall her. Dataene leveres av en planlagt jobb:
//   checkedAt: ISO-tid
//   products: [{ name, url, status (HTTP-kode, 0 = ikke nådd), ms }]
//   salons: [{ name, sent (antall e-poster sendt), lastSentAt (ISO), replied (bool), stage? }]
// Ingen e-post sendes herfra; agenten foreslår bare hvem som bør følges opp.
const FOLLOWUP_AFTER_DAYS = 7;
const MAX_SENDS = 2; // vi følger opp maks én gang

function assessBooking(p) {
  if (!p || typeof p !== "object") throw new Error("payload mangler");
  if (!Array.isArray(p.products) || p.products.length === 0) throw new Error("products må være en liste med minst ett produkt");
  if (!Array.isArray(p.salons)) throw new Error("salons må være en liste");
  const now = p.checkedAt ? new Date(p.checkedAt) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error("checkedAt er ugyldig");

  const products = p.products.map((x) => {
    if (!x || typeof x.name !== "string" || !x.name) throw new Error("hvert produkt trenger name");
    const status = Number(x.status || 0);
    return { name: x.name, url: String(x.url || ""), status, ms: Number.isFinite(Number(x.ms)) ? Math.round(Number(x.ms)) : null, ok: status >= 200 && status < 400 };
  });

  const salons = p.salons.map((s) => {
    if (!s || typeof s.name !== "string" || !s.name) throw new Error("hver salong trenger name");
    const sent = Number(s.sent || 0);
    const last = s.lastSentAt ? new Date(s.lastSentAt) : null;
    const days = last && !Number.isNaN(last.getTime()) ? Math.floor((now - last) / 86400000) : null;
    const replied = s.replied === true;
    let status = "ikke kontaktet";
    if (replied) status = "svart";
    else if (sent > 0) status = sent >= MAX_SENDS ? "ingen svar etter oppfølging" : "venter på svar";
    const followUp = !replied && sent > 0 && sent < MAX_SENDS && days !== null && days >= FOLLOWUP_AFTER_DAYS;
    return { name: s.name, sent, daysSince: days, replied, status, followUp, stage: s.stage ? String(s.stage).slice(0, 80) : "" };
  });

  const counts = {
    salons: salons.length,
    contacted: salons.filter((s) => s.sent > 0).length,
    replied: salons.filter((s) => s.replied).length,
    waiting: salons.filter((s) => !s.replied && s.sent > 0 && s.status === "venter på svar").length,
    exhausted: salons.filter((s) => s.status === "ingen svar etter oppfølging").length,
    followUp: salons.filter((s) => s.followUp).length,
  };
  const replyRate = counts.contacted ? Math.round((counts.replied / counts.contacted) * 1000) / 10 : 0;

  const flags = [];
  for (const x of products.filter((y) => !y.ok)) flags.push({ typ: "nede", tekst: `${x.name} svarer ikke riktig (${x.status || "ikke nådd"}): ${x.url}` });
  for (const s of salons.filter((y) => y.followUp)) flags.push({ typ: "oppfølging", tekst: `${s.name}: ${s.daysSince} dager siden første e-post, ingen svar. Tid for oppfølging.` });
  if (counts.contacted >= 5 && counts.replied === 0) flags.push({ typ: "svar", tekst: `${counts.contacted} salonger kontaktet, ingen har svart. Vurder å ringe i stedet for e-post, eller endre tilbudet.` });

  return { checkedAt: now.toISOString(), products, salons, counts, replyRate, flags, source: "Gmail + nettsjekk" };
}

function checkBooking(result) {
  const problems = [];
  if (!result || !result.counts || !Number.isFinite(result.counts.salons)) problems.push("counts mangler");
  if (!result || !Array.isArray(result.products)) problems.push("products mangler");
  return problems;
}

module.exports = { assessBooking, checkBooking };
JS_EOF
echo "bookingAgent.js skrevet"

python3 - <<'PY'
import pathlib
def patch(path, pairs, marker):
    p = pathlib.Path(path); s = p.read_text()
    if marker in s:
        print(path + ': allerede oppdatert'); return
    for old, new in pairs:
        assert s.count(old) == 1, path + ' fant ikke: ' + old[:60]
        s = s.replace(old, new)
    p.write_text(s); print(path + ': oppdatert')

patch('src/agents/coordinator.js', [
  ('const { assessTrading, checkTrading } = require("./handlers/tradingAgent");', 'const { assessTrading, checkTrading } = require("./handlers/tradingAgent");\nconst { assessBooking, checkBooking } = require("./handlers/bookingAgent");'),
  ('  trading: (payload) => assessTrading(payload),\n', '  trading: (payload) => assessTrading(payload),\n  booking: (payload) => assessBooking(payload),\n'),
  ('  } else if (type === "trading") {', '  } else if (type === "booking") {\n    problems.push(...checkBooking(result));\n  } else if (type === "trading") {'),
], 'assessBooking')

patch('src/agents/briefing.js', [
  ('  const trading = latest.trading && latest.trading.result ? latest.trading.result : null;\n', '  const trading = latest.trading && latest.trading.result ? latest.trading.result : null;\n  const booking = latest.booking && latest.booking.result ? latest.booking.result : null;\n'),
  ('    makeAnnonser: null,', '    booking: booking ? { counts: booking.counts, replyRate: booking.replyRate, products: booking.products.map((x) => ({ name: x.name, ok: x.ok })), flags: booking.flags, sistOppdatert: latest.booking.finishedAt } : null,\n    makeAnnonser: null,'),
  ('"okonomi", "trading"].filter', '"okonomi", "trading", "booking"].filter'),
  ('  if (trading) {\n    for (const f of trading.flags', '  if (booking) {\n    for (const f of booking.flags.filter((x) => x.typ === "nede" || x.typ === "oppfølging")) todo.push({ typ: "booking", tekst: f.tekst });\n  }\n  if (trading) {\n    for (const f of trading.flags'),
  ('  lines.push("📈 Trading (papirkonto)");', '''  lines.push("✂️ AI-booking (salgsløp)");
  if (!s.booking) lines.push("  Ingen data ennå.");
  else {
    const c = s.booking.counts;
    lines.push(`  ${c.contacted} av ${c.salons} salonger kontaktet, ${c.replied} har svart (${s.booking.replyRate} %), ${c.followUp} bør følges opp`);
    lines.push("  Sider: " + s.booking.products.map((x) => `${x.name} ${x.ok ? "oppe" : "NEDE"}`).join(", "));
    for (const f of s.booking.flags) lines.push(`  ⚠️ ${f.tekst}`);
  }
  lines.push("");

  lines.push("📈 Trading (papirkonto)");'''),
], 'booking')

patch('public/dashboard/jarvis.html', [
  ('const SLOTS = 12;', 'const SLOTS = 14;'),
  ('trading: "Trading"};', 'trading: "Trading", booking: "AI-booking"};'),
  ('  if(t.type === "trading" && t.result && t.result.totals', '''  if(t.type === "booking" && t.result && t.result.counts && t.status !== "failed"){
    return t.result.counts.contacted + " kontaktet · " + t.result.counts.replied + " svar";
  }
  if(t.type === "trading" && t.result && t.result.totals'''),
  ('    if(a.type === "trading"){', '    if(a.type === "booking"){ el.style.cursor = "pointer"; el.title = "Vis AI-booking"; el.addEventListener("click", openBooking); }\n    if(a.type === "trading"){'),
  ('// Trading: aksjeroboten (papirkonto)', '''// AI-booking: salgsløpet mot salonger og om produktsidene er oppe.
function openBooking(){
  const box = document.getElementById("rp"), body = document.getElementById("rpbody");
  document.querySelector("#rp h2").textContent = "AI-booking";
  box.hidden = false;
  const t = LAST_TASKS.find(x => x.type === "booking" && x.result && x.result.counts);
  if(!t){ body.textContent = "Ingen data ennå. Jobben kjører hver mandag morgen."; return; }
  const r = t.result, c = r.counts;
  const prod = r.products.map(x => `<tr><td>${esc(x.name)}</td><td class="${x.ok ? "st-ok" : "st-error"}">${x.ok ? "oppe" : "NEDE"}</td><td>${x.ms === null ? "" : x.ms + " ms"}</td></tr>`).join("");
  const sal = r.salons.map(s => `<tr><td>${esc(s.name)}</td><td>${s.sent}</td><td>${s.daysSince === null ? "" : s.daysSince + " d"}</td><td class="${s.replied ? "st-ok" : (s.followUp ? "st-warn" : "")}">${esc(s.status)}${s.followUp ? " – følg opp" : ""}</td></tr>`).join("");
  const flags = r.flags.map(f => `<p class="st-warn">⚠ ${esc(f.tekst)}</p>`).join("");
  body.innerHTML = `<p>${c.contacted} av ${c.salons} salonger kontaktet · ${c.replied} svar (${r.replyRate} %) · ${c.followUp} bør følges opp</p>
  <h3>Sider</h3><table><tr><th>Produkt</th><th>Status</th><th>Svartid</th></tr>${prod}</table>
  <h3>Salonger</h3><table><tr><th>Salong</th><th>E-poster</th><th>Siden sist</th><th>Status</th></tr>${sal || "<tr><td colspan=4>Ingen</td></tr>"}</table>${flags}`;
}

// Trading: aksjeroboten (papirkonto)'''),
], 'openBooking')
PY

cat > scripts/test_booking.js <<'JS_EOF'
const assert = require("assert");
const { assessBooking, checkBooking } = require("../src/agents/handlers/bookingAgent");
const { buildBriefing } = require("../src/agents/briefing");
const coordinator = require("../src/agents/coordinator");
const base = () => ({
  checkedAt: "2026-11-30T08:00:00Z",
  products: [
    { name: "AI Booking", url: "https://bonusvarsel-ai-booking.web.app", status: 200, ms: 540 },
    { name: "Luxe-demo", url: "https://bonusvarsel-ai-booking.web.app/luxe", status: 200, ms: 570 },
  ],
  salons: [
    { name: "Luxe Salong", sent: 2, lastSentAt: "2026-11-25T10:00:00Z", replied: false },
    { name: "Mamselle", sent: 1, lastSentAt: "2026-11-10T10:00:00Z", replied: false },
    { name: "NY Frisør", sent: 2, lastSentAt: "2026-11-01T10:00:00Z", replied: true },
    { name: "Ny salong", sent: 0, replied: false },
  ],
});
(async () => {
  const r = assessBooking(base());
  assert.strictEqual(r.counts.salons, 4);
  assert.strictEqual(r.counts.contacted, 3);
  assert.strictEqual(r.counts.replied, 1);
  assert.strictEqual(r.replyRate, 33.3);
  assert.strictEqual(r.counts.followUp, 1);
  const mam = r.salons.find((s) => s.name === "Mamselle");
  assert.ok(mam.followUp && mam.daysSince === 19);
  assert.strictEqual(r.salons.find((s) => s.name === "Luxe Salong").status, "ingen svar etter oppfølging");
  assert.strictEqual(r.salons.find((s) => s.name === "Ny salong").status, "ikke kontaktet");
  assert.ok(r.flags.some((f) => f.typ === "oppfølging" && f.tekst.includes("Mamselle")));
  assert.ok(!r.flags.some((f) => f.typ === "nede"));
  assert.deepStrictEqual(checkBooking(r), []);

  const d = base(); d.products[1].status = 0;
  assert.ok(assessBooking(d).flags.some((f) => f.typ === "nede" && f.tekst.includes("Luxe-demo")));
  const z = base(); z.salons = Array.from({ length: 6 }, (_, i) => ({ name: "S" + i, sent: 1, lastSentAt: "2026-11-29T10:00:00Z", replied: false }));
  assert.ok(assessBooking(z).flags.some((f) => f.typ === "svar"));
  assert.throws(() => assessBooking({}));
  assert.throws(() => assessBooking({ products: [], salons: [] }));
  assert.throws(() => assessBooking({ products: [{ name: "A" }], salons: [], checkedAt: "ikke-dato" }));

  assert.ok(coordinator.agentTypes().includes("booking"));
  const t = coordinator.submit("booking", base());
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(coordinator.get(t.id).status, "done");
  const b = buildBriefing({ booking: { result: r, finishedAt: new Date().toISOString() } });
  assert.ok(b.tekst.includes("AI-booking (salgsløp)") && b.dagensGjoremal.some((x) => x.typ === "booking"));
  console.log("booking OK"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
JS_EOF

for t in booking trading okonomi sosial fronter rapport laas; do node scripts/test_$t.js; done
node -e 'const h=require("fs").readFileSync("public/dashboard/jarvis.html","utf8");new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);console.log("jarvis.html kompilerer")'
echo "✅ Script 28 ferdig"
