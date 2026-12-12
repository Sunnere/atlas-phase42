// Kobling mellom Atlas Matrix og ATLAS Rapport.
// 1) Innboks: ferdige saker som Rapport sender hit (POST /api/rapport/innkommende, med nøkkel).
// 2) Objekter: eiendommer/hytter med kontakter per rolle (kunde, selger, vaktmester ...). Bare bak nøkkel.
// 3) Inspeksjon: Atlas lager en inspeksjon i Rapport for et objekt og tar vare på selgerlenken.
// Ingenting sendes til andre mennesker herfra. Utsending skjer som Gmail-utkast som Roy sender selv.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = path.dirname(require("./store").FILE);
const INBOX_FILE = process.env.RAPPORT_INBOX_STORE || path.join(DIR, "rapport-innboks.json");
const OBJ_FILE = process.env.OBJEKT_STORE || path.join(DIR, "objekter.json");
const MAX_INBOX = 200;
const ROLES = ["kunde", "selger", "vaktmester", "eier", "advokat", "megler", "annet"];
const KINDS = ["meeting", "inspection", "documents", "defect"];

function load(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return fallback; }
}
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
const str = (v, max = 200) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const arr = (v) => (Array.isArray(v) ? v : []);

// ---------- Innboks ----------
function cleanSak(b) {
  if (!b || typeof b !== "object") throw new Error("tom sak");
  const id = str(b.id, 80);
  if (!/^[\w-]{3,80}$/.test(id)) throw new Error("ugyldig id");
  const kind = KINDS.includes(b.kind) ? b.kind : "meeting";
  const risks = [...arr(b.legal_risks), ...arr(b.red_flags)];
  return {
    id, kind,
    instance: str(b.instance, 40) || "Hoved",
    title: str(b.title, 120) || "Uten tittel",
    place: str(b.place, 120),
    urgency: str(b.urgency, 20),
    createdAt: str(b.createdAt, 30),
    recommendation: b.recommendation ? str(b.recommendation, 40) : null,
    fag: arr(b.fag).map((f) => str(f, 30)).filter(Boolean).slice(0, 3),
    highRisks: risks.filter((r) => r && r.severity === "HIGH").length,
    actions: arr(b.action_items).map((a) => str(a && (a.task_no || a.task || a), 160)).filter(Boolean).slice(0, 8),
    missingDocs: arr(b.documents_required).map((d) => str(d && (d.no || d.name || d), 100)).filter(Boolean).slice(0, 8),
    summary: str(b.summary_no, 3000),
    receivedAt: new Date().toISOString(),
  };
}

function receive(body) {
  const sak = cleanSak(body);
  const inbox = load(INBOX_FILE, []).filter((s) => !(s.id === sak.id && s.instance === sak.instance));
  // Kobles til objektet som eier saken (laget av Atlas), ellers på tittel/sted.
  const objs = load(OBJ_FILE, []);
  const o = objs.find((x) => arr(x.saker).some((r) => r.id === sak.id)) ||
    objs.find((x) => x.navn && (sak.title.toLowerCase().includes(x.navn.toLowerCase()) || sak.place.toLowerCase().includes(x.navn.toLowerCase())));
  if (o) sak.objektId = o.id;
  inbox.unshift(sak);
  write(INBOX_FILE, inbox.slice(0, MAX_INBOX));
  return sak;
}

function inbox() { return load(INBOX_FILE, []); }

// ---------- Objekter ----------
function cleanKontakt(k) {
  const rolle = ROLES.includes(k && k.rolle) ? k.rolle : null;
  const epost = str(k && k.epost, 120);
  if (!rolle) throw new Error("ukjent rolle (bruk " + ROLES.join(", ") + ")");
  if (epost && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(epost)) throw new Error("ugyldig e-post for " + rolle);
  return { rolle, navn: str(k.navn, 80), epost, sprak: k.sprak === "en" ? "en" : "no" };
}

function saveObjekt(b) {
  if (!b || !str(b.navn)) throw new Error("navn mangler");
  const objs = load(OBJ_FILE, []);
  const id = b.id ? str(b.id, 40) : "obj-" + crypto.randomBytes(4).toString("hex");
  const old = objs.find((x) => x.id === id);
  if (b.id && !old) throw new Error("ukjent objekt");
  const o = {
    ...(old || { saker: [], createdAt: new Date().toISOString() }),
    id,
    navn: str(b.navn, 80),
    adresse: str(b.adresse, 160),
    type: str(b.type, 40),
    pris: b.pris == null || b.pris === "" ? null : Number(b.pris) || null,
    url: /^https:\/\//.test(String(b.url || "")) ? str(b.url, 300) : "",
    instance: str(b.instance, 40) || (old && old.instance) || "",
    kontakter: b.kontakter ? arr(b.kontakter).map(cleanKontakt).slice(0, 10) : (old ? old.kontakter : []),
    updatedAt: new Date().toISOString(),
  };
  write(OBJ_FILE, [o, ...objs.filter((x) => x.id !== id)]);
  return o;
}

function objekter() { return load(OBJ_FILE, []); }
function objekt(id) { return objekter().find((x) => x.id === id) || null; }

// ---------- Inspeksjon i Rapport ----------
function rapportInstance(name) {
  const list = require("./handlers/rapportAgent").instances();
  return list.find((i) => i.name === name) || list[0] || null;
}

async function lagInspeksjon(id, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const o = objekt(id);
  if (!o) throw new Error("ukjent objekt");
  const inst = rapportInstance(o.instance);
  if (!inst) throw new Error("RAPPORT_INSTANCES mangler i miljøet");
  const selger = (o.kontakter || []).find((k) => k.rolle === "selger");
  const res = await fetchFn(String(inst.url).replace(/\/$/, "") + "/api/inspections", {
    method: "POST",
    headers: { Authorization: "Bearer " + inst.token, "content-type": "application/json" },
    body: JSON.stringify({
      title: o.navn, location: o.adresse, objectType: o.type, askingPrice: o.pris, region: "no", currency: "NOK",
      participants: selger ? selger.navn : "", context: ["Objekt fra Atlas Matrix", o.url].filter(Boolean).join(" · "),
    }),
  });
  if (!res.ok) throw new Error("Rapport svarte HTTP " + res.status);
  const m = await res.json();
  const sak = { id: str(m.id, 80), kind: "inspection", guestUrl: /^https?:\/\//.test(m.guestUrl || "") ? m.guestUrl : "", instance: inst.name, at: new Date().toISOString() };
  const objs = objekter().map((x) => (x.id === o.id ? { ...x, instance: inst.name, saker: [sak, ...arr(x.saker)].slice(0, 20) } : x));
  write(OBJ_FILE, objs);
  return sak;
}

// ---------- Utkast til mottakere ----------
// Hva hver rolle skal få av en ferdig sak. Bare utkast, Roy sender selv.
function utsendingFor(sak) {
  const o = sak.objektId ? objekt(sak.objektId) : null;
  const mott = (o ? o.kontakter : []).filter((k) => k.epost);
  const roller = sak.kind === "defect" ? ["vaktmester", "eier", "kunde"] : sak.kind === "inspection" ? ["selger", "kunde", "megler"] : sak.kind === "documents" ? ["advokat", "selger", "kunde"] : ["kunde", "selger", "vaktmester"];
  return mott.filter((k) => roller.includes(k.rolle)).map((k) => ({
    rolle: k.rolle, navn: k.navn, epost: k.epost, sprak: k.sprak,
    innhold: k.rolle === "vaktmester" ? "Hva som er feil, hvor, hvor raskt, fag og tiltak. Ingen priser." :
      k.rolle === "selger" || k.rolle === "megler" ? "Takk for visningen, spørsmål til selger, hva som ikke ble vist og dokumenter vi trenger. Ikke anbefalingen eller budtanker." :
      k.rolle === "advokat" ? "Funn i dokumentsjekken, avvik og spørsmål til advokaten." :
      "Kort sammendrag av rapporten, anbefaling og neste steg.",
  }));
}

module.exports = { receive, inbox, saveObjekt, objekter, objekt, lagInspeksjon, utsendingFor, cleanSak, ROLES, INBOX_FILE, OBJ_FILE };
