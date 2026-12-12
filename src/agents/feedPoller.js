// Leveranse via GitHub: planlagte oppgaver i Claude legger data som filer i en privat gren
// (standard Sunnere/atlas-phase42, grenen atlas-feed, mappen feed/), og serveren henter dem her.
// Brukes fordi Claude-oppgavene ikke får lov å POSTe e-post- og Stripe-data direkte til en ekstern side.
// Hver fil: {"type":"gmail","payload":{...}}. En fil behandles én gang per innhold (git-sha).
// Krever FEED_GITHUB_TOKEN (fin-kornet token med kun lesetilgang til innhold i repoet).
const fs = require("fs");
const path = require("path");

const EVERY_MS = 5 * 60 * 1000;
const SEEN_FILE = process.env.FEED_SEEN_STORE || path.join(path.dirname(require("./store").FILE), "feed-sett.json");
const repo = () => process.env.FEED_REPO || "Sunnere/atlas-phase42";
const branch = () => process.env.FEED_BRANCH || "atlas-feed";

let seen = {};
try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")); } catch (_) { seen = {}; }
function saveSeen() {
  try { fs.mkdirSync(path.dirname(SEEN_FILE), { recursive: true }); fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 2)); }
  catch (err) { console.error("[feed] kunne ikke lagre:", err.message); }
}

async function gh(url, fetchFn) {
  const res = await fetchFn(url, { headers: { Authorization: "Bearer " + process.env.FEED_GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "atlas-feed" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("GitHub HTTP " + res.status);
  return res.json();
}

// Én runde: henter nye/endrede filer og sender dem til koordinatoren. Returnerer hva som ble sendt.
async function pollOnce({ fetch: fetchFn = fetch, submit, types } = {}) {
  if (!process.env.FEED_GITHUB_TOKEN) return { skipped: "FEED_GITHUB_TOKEN mangler" };
  const base = `https://api.github.com/repos/${repo()}/contents/feed`;
  const list = await gh(`${base}?ref=${encodeURIComponent(branch())}`, fetchFn);
  if (!Array.isArray(list)) return { sent: [], note: "ingen feed-mappe ennå" };
  const sent = [], errors = [];
  for (const f of list.filter((x) => x.type === "file" && /^[a-z]+\.json$/.test(x.name))) {
    if (seen[f.path] === f.sha) continue;
    try {
      const file = await gh(`${base}/${encodeURIComponent(f.name)}?ref=${encodeURIComponent(branch())}`, fetchFn);
      const doc = JSON.parse(Buffer.from(file.content || "", "base64").toString("utf8"));
      const type = String(doc.type || "");
      if (type !== f.name.replace(/\.json$/, "")) throw new Error("type stemmer ikke med filnavnet");
      if (types && !types.includes(type)) throw new Error("ukjent agenttype " + type);
      if (!doc.payload || typeof doc.payload !== "object") throw new Error("payload mangler");
      submit(type, doc.payload);
      sent.push(type);
    } catch (err) {
      errors.push(f.name + ": " + err.message);
    }
    seen[f.path] = f.sha; // også ved feil, så en ødelagt fil ikke prøves hvert 5. minutt
  }
  if (sent.length || errors.length) saveSeen();
  if (errors.length) console.error("[feed]", errors.join("; "));
  return { sent, errors };
}

function startFeedPoller(coordinator, { everyMs = EVERY_MS } = {}) {
  if (!process.env.FEED_GITHUB_TOKEN) return null;
  const run = () => pollOnce({ submit: coordinator.submit, types: coordinator.agentTypes() }).catch((e) => console.error("[feed]", e.message));
  setTimeout(run, 30000).unref?.();
  const t = setInterval(run, everyMs);
  t.unref?.();
  return t;
}

module.exports = { pollOnce, startFeedPoller, SEEN_FILE };
