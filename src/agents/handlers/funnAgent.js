// Felles mal for agenter som får «funn» fra planlagte jobber (research, leads, partnere, eiendom, reise, vekst).
// Ingen eksterne kall. Payload:
//   checkedAt: ISO-tid
//   summary: kort tekst (maks 600 tegn), valgfri
//   metrics: { navn: tall }, valgfri (f.eks. følgere per kanal, snittpris)
//   items: [{ title, kind, score (0-100), url?, valueNok?, action, deadline? (YYYY-MM-DD), helper? ("Salg"|"Innhold"|"Drift"), note? }]
// Funn med helper og score >= 70 blir oppdrag hos medhjelperen. Ingenting sendes eller bestilles herfra.
const HELPERS = ["Salg", "Innhold", "Drift"];
const OPPDRAG_MIN_SCORE = 70;

function clean(s, n) {
  return s === undefined || s === null ? "" : String(s).replace(/\s+/g, " ").trim().slice(0, n);
}

function makeFunnAgent(type, { maxItems = 50 } = {}) {
  function assess(p, now = new Date()) {
    if (!p || typeof p !== "object") throw new Error("payload mangler");
    if (!Array.isArray(p.items)) throw new Error("items må være en liste");
    const rejected = [];
    const items = [];
    p.items.slice(0, 200).forEach((it, i) => {
      const title = clean(it && it.title, 120);
      if (!title) return rejected.push({ index: i, error: "title mangler" });
      const score = Number(it.score);
      if (!Number.isFinite(score) || score < 0 || score > 100) return rejected.push({ index: i, error: `${title}: score må være 0-100` });
      const url = clean(it.url, 300);
      if (url && !/^https:\/\//.test(url)) return rejected.push({ index: i, error: `${title}: url må starte med https://` });
      const deadline = clean(it.deadline, 10);
      items.push({
        title,
        kind: clean(it.kind, 40) || "annet",
        score: Math.round(score),
        url: url || null,
        valueNok: Number.isFinite(Number(it.valueNok)) && it.valueNok !== null && it.valueNok !== "" ? Math.round(Number(it.valueNok)) : null,
        action: clean(it.action, 200),
        deadline: /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? deadline : null,
        helper: HELPERS.includes(it.helper) ? it.helper : null,
        note: clean(it.note, 300),
      });
    });
    if (!items.length && p.items.length) throw new Error("ingen gyldige funn: " + rejected.slice(0, 3).map((r) => r.error).join(" | "));
    items.sort((a, b) => b.score - a.score);

    const metrics = {};
    if (p.metrics && typeof p.metrics === "object") {
      for (const [k, v] of Object.entries(p.metrics).slice(0, 30)) if (Number.isFinite(Number(v))) metrics[clean(k, 60)] = Number(v);
    }
    const byKind = {};
    for (const it of items) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
    const today = now.toISOString().slice(0, 10);
    const in7 = new Date(now.getTime() + 7 * 864e5).toISOString().slice(0, 10);
    const flags = items
      .filter((it) => it.deadline && it.deadline >= today && it.deadline <= in7)
      .slice(0, 5)
      .map((it) => ({ typ: "frist", tekst: `${it.title}: frist ${it.deadline}` }));

    return {
      type,
      checkedAt: p.checkedAt || now.toISOString(),
      summary: clean(p.summary, 600),
      metrics,
      counts: { items: items.length, rejected: rejected.length, byKind, high: items.filter((i) => i.score >= OPPDRAG_MIN_SCORE).length },
      top: items.slice(0, 10),
      items: items.slice(0, maxItems),
      flags,
      rejected: rejected.slice(0, 10),
    };
  }

  function check(result) {
    if (!result || !result.counts || !Number.isFinite(result.counts.items) || !Array.isArray(result.items)) return ["counts eller items mangler"];
    return [];
  }

  // Oppdrag til medhjelperne fra funn med helper og høy score.
  function oppdrag(result) {
    if (!result || !Array.isArray(result.items)) return [];
    return result.items
      .filter((it) => it.helper && it.score >= OPPDRAG_MIN_SCORE && it.action)
      .slice(0, 5)
      .map((it) => ({ helper: it.helper, key: `${type}:${it.title}`, prio: it.score >= 85 ? 1 : 2, title: it.action.slice(0, 90), why: `${it.title} (score ${it.score})${it.note ? ": " + it.note : ""}`.slice(0, 240), url: it.url }));
  }

  return { assess, check, oppdrag };
}

// Agentene som bruker malen. Rekkefølgen her er rekkefølgen i Jarvis.
const FUNN_TYPES = {
  vekst: "Sosial vekst",
  leads: "Nye kunder",
  partner: "Partnere",
  eiendom: "Eiendom",
  reise: "Reise og bonus",
  bvvekst: "Bonusvarsel-vekst",
};
const agents = Object.fromEntries(Object.keys(FUNN_TYPES).map((t) => [t, makeFunnAgent(t)]));

module.exports = { makeFunnAgent, agents, FUNN_TYPES, OPPDRAG_MIN_SCORE };
