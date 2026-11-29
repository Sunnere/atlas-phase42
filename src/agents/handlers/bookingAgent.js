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
