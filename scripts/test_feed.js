// Feed via GitHub: nye filer sendes én gang, feil type avvises, uten token gjøres ingenting.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "feed-"));
process.env.COORDINATOR_STORE = path.join(tmp, "latest.json");
const { pollOnce } = require("../src/agents/feedPoller");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
let files = {
  "gmail.json": { sha: "a1", doc: { type: "gmail", payload: { messages: [{ from: "x@adtraction.com", subject: "Utbetaling" }] } } },
  "calendar.json": { sha: "b1", doc: { type: "calendar", payload: { events: [], now: "2026-12-12T15:18:00+01:00" } } },
  "stripe.json": { sha: "c1", doc: { type: "gmail", payload: {} } },
};
const calls = [];
const fakeFetch = async (url, opt) => {
  calls.push({ url, auth: opt.headers.Authorization });
  const u = new URL(url);
  assert.strictEqual(u.searchParams.get("ref"), "atlas-feed");
  const name = decodeURIComponent(u.pathname.split("/contents/feed")[1].replace(/^\//, ""));
  if (!name) return { ok: true, status: 200, json: async () => Object.entries(files).map(([n, f]) => ({ type: "file", name: n, path: "feed/" + n, sha: f.sha })) };
  return { ok: true, status: 200, json: async () => ({ content: b64(files[name].doc) }) };
};
(async () => {
  delete process.env.FEED_GITHUB_TOKEN;
  assert.ok((await pollOnce({ fetch: fakeFetch, submit: () => {} })).skipped);
  process.env.FEED_GITHUB_TOKEN = "tok";
  const got = [];
  const submit = (t, p) => got.push(t);
  const r1 = await pollOnce({ fetch: fakeFetch, submit, types: ["gmail", "calendar", "stripe"] });
  assert.deepStrictEqual(got.sort(), ["calendar", "gmail"]);
  assert.ok(r1.errors.some((e) => /stripe.json: type stemmer ikke/.test(e)));
  assert.ok(calls.every((c) => c.auth === "Bearer tok"));
  // Samme sha: ingenting nytt
  got.length = 0;
  await pollOnce({ fetch: fakeFetch, submit, types: ["gmail", "calendar", "stripe"] });
  assert.strictEqual(got.length, 0);
  // Ny sha på gmail: sendes igjen
  files["gmail.json"].sha = "a2";
  await pollOnce({ fetch: fakeFetch, submit, types: ["gmail", "calendar", "stripe"] });
  assert.deepStrictEqual(got, ["gmail"]);
  console.log("feed OK");
})().catch((e) => { console.error("FEIL:", e.message); process.exit(1); });
