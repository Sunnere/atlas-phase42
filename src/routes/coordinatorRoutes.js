const crypto = require("crypto");
const coordinator = require("../agents/coordinator");

function sameKey(got, want) {
  const a = Buffer.from(String(got || ""));
  const b = Buffer.from(String(want || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

// Krever x-atlas-key = ATLAS_DASH_KEY. Er nøkkelen ikke satt på serveren, slippes alt gjennom (som før).
function requireKey(req, res, next) {
  const want = process.env.ATLAS_DASH_KEY;
  if (!want) return next();
  if (sameKey(req.get("x-atlas-key"), want)) return next();
  res.status(401).json({ success: false, error: "Krever nøkkel" });
}

// POST: krever nøkkel bare hvis ATLAS_POST_KEY er satt, så planlagte oppgaver ikke slutter å virke uten varsel.
function requirePostKey(req, res, next) {
  const post = process.env.ATLAS_POST_KEY;
  if (!post) return next();
  const got = req.get("x-atlas-key");
  if (sameKey(got, post) || sameKey(got, process.env.ATLAS_DASH_KEY)) return next();
  res.status(401).json({ success: false, error: "Krever nøkkel" });
}

function setupCoordinatorRoutes(app) {
  app.get("/api/coordinator/agents", (req, res) => {
    res.json({ success: true, data: coordinator.agentTypes() });
  });

  // Siste ferdige resultat per agent, også etter restart. Brukes til "oppdater meg"-oversikten.
  app.get("/api/coordinator/summary", requireKey, (req, res) => {
    res.json({ success: true, data: coordinator.latest() });
  });

  // "Oppdater meg": samlet morgenoppdatering (gjøremål, e-post, kalender, gull, Make-plassholder).
  app.get("/api/coordinator/briefing", requireKey, (req, res) => {
    const { buildBriefing } = require("../agents/briefing");
    res.json({ success: true, data: buildBriefing(coordinator.latest()) });
  });

  app.get("/api/coordinator/tasks", requireKey, (req, res) => {
    res.json({ success: true, data: coordinator.list() });
  });

  app.get("/api/coordinator/tasks/:id", requireKey, (req, res) => {
    const task = coordinator.get(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: "Ikke funnet" });
    res.json({ success: true, data: task });
  });

  // Saksliste fra ATLAS Rapport. Siden er offentlig, så denne krever nøkkel i headeren x-atlas-key.
  app.get("/api/rapport/saker", async (req, res) => {
    const want = process.env.ATLAS_DASH_KEY;
    if (!want) return res.status(503).json({ success: false, error: "ATLAS_DASH_KEY er ikke satt på serveren" });
    if (!sameKey(req.get("x-atlas-key"), want)) return res.status(401).json({ success: false, error: "Feil nøkkel" });
    try {
      res.set("Cache-Control", "no-store");
      res.json({ success: true, data: await require("../agents/handlers/rapportAgent").getCases() });
    } catch (err) {
      res.status(502).json({ success: false, error: err.message });
    }
  });

  // ATLAS Rapport sender ferdige saker hit (ATLAS_WEBHOOK_URL + ATLAS_WEBHOOK_KEY i Rapport).
  // Uten ATLAS_POST_KEY på serveren er dette stengt, siden sakene kan inneholde navn og adresser.
  app.post("/api/rapport/innkommende", (req, res, next) => {
    if (!process.env.ATLAS_POST_KEY) return res.status(503).json({ success: false, error: "ATLAS_POST_KEY er ikke satt" });
    next();
  }, requirePostKey, (req, res) => {
    try {
      const sak = require("../agents/rapportKobling").receive(req.body);
      res.status(202).json({ success: true, data: { id: sak.id, objektId: sak.objektId || null } });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // Objekter (eiendom/hytte) med kontakter per rolle. Bare med dashboard-nøkkel.
  const dashOnly = (req, res, next) => {
    if (!process.env.ATLAS_DASH_KEY) return res.status(503).json({ success: false, error: "ATLAS_DASH_KEY er ikke satt" });
    requireKey(req, res, next);
  };
  app.get("/api/objekter", dashOnly, (req, res) => {
    const rk = require("../agents/rapportKobling");
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: { objekter: rk.objekter(), saker: rk.inbox().slice(0, 50).map(({ summary, ...s }) => s), roller: rk.ROLES } });
  });
  app.post("/api/objekter", dashOnly, (req, res) => {
    try { res.json({ success: true, data: require("../agents/rapportKobling").saveObjekt(req.body) }); }
    catch (err) { res.status(400).json({ success: false, error: err.message }); }
  });
  app.post("/api/objekter/:id/inspeksjon", dashOnly, async (req, res) => {
    try { res.status(201).json({ success: true, data: await require("../agents/rapportKobling").lagInspeksjon(req.params.id) }); }
    catch (err) { res.status(/ukjent/.test(err.message) ? 404 : 502).json({ success: false, error: err.message }); }
  });

  // Medhjelpernes oppdrag: lages fra siste agentdata hver gang, status (godkjent/avvist/ferdig) lagres.
  app.get("/api/oppdrag", requireKey, (req, res) => {
    const oppdrag = require("../agents/oppdrag");
    const items = oppdrag.list(coordinator.latest());
    res.json({ success: true, data: { items, counts: oppdrag.counts(items) } });
  });

  // Planlagt jobb: hent godkjente oppdrag og meld tilbake at utkast er klart (samme nøkkelregel som andre POST fra jobber).
  app.get("/api/oppdrag/godkjente", requirePostKey, (req, res) => {
    res.json({ success: true, data: require("../agents/oppdrag").approved(coordinator.latest()) });
  });

  app.post("/api/oppdrag/utkast", requirePostKey, (req, res) => {
    const { id } = req.body || {};
    try {
      res.json({ success: true, data: require("../agents/oppdrag").markPrepared(coordinator.latest(), String(id || "")) });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  app.post("/api/oppdrag/status", requireKey, (req, res) => {
    const { id, status } = req.body || {};
    try {
      res.json({ success: true, data: require("../agents/oppdrag").setStatus(coordinator.latest(), String(id || ""), String(status || "")) });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  app.post("/api/coordinator/tasks", requirePostKey, (req, res) => {
    const { type, payload } = req.body || {};
    if (!type || !payload || typeof payload !== "object") {
      return res.status(400).json({ success: false, error: "Krever type og payload (objekt)" });
    }
    if (!coordinator.agentTypes().includes(type)) {
      return res.status(400).json({ success: false, error: `Ukjent agenttype: ${type}` });
    }
    const task = coordinator.submit(type, payload);
    res.status(202).json({ success: true, data: task });
  });
}

// Eldre POST-endepunkter (risk, webhooks, optimize, patterns, orchestrate) får samme nøkkelregel.
const LEGACY_POST = ["/api/optimize", "/api/patterns/record", "/api/orchestrate", "/api/risk/assess", "/api/webhooks/"];
function lockLegacyPosts(req, res, next) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  if (!LEGACY_POST.some((p) => (p.endsWith("/") ? req.path.startsWith(p) : req.path === p))) return next();
  return requirePostKey(req, res, next);
}

module.exports = { setupCoordinatorRoutes, requirePostKey, lockLegacyPosts };
