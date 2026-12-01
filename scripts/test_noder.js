const assert = require("assert");
const fs = require("fs");
const html = fs.readFileSync(__dirname + "/../public/dashboard/jarvis.html", "utf8");
const m = html.match(/function mergeLatest\(tasks, latest\)\{[\s\S]*?\n\}\n/);
assert.ok(m, "fant mergeLatest");
const mergeLatest = new Function(m[0] + "; return mergeLatest;")();
const tasks = [{ id: "a", type: "gold", status: "done" }, { id: "b", type: "rapport", status: "done" }];
const latest = {
  gold: { taskId: "x", status: "done", finishedAt: "2026-12-01T00:00:00Z", result: {} },
  trading: { taskId: "t1", status: "done", finishedAt: "2026-11-29T16:00:00Z", result: { totals: { costUsd: 1 }, roboPct: -3 } },
  booking: { taskId: "b1", status: "needs_review", finishedAt: "2026-11-29T23:10:00Z", result: { counts: { contacted: 13, replied: 0 } } },
};
const r = mergeLatest(tasks, latest);
assert.strictEqual(r.length, 4);
assert.strictEqual(r.find((t) => t.type === "gold").id, "a", "eksisterende oppgave skal beholdes");
assert.strictEqual(r.find((t) => t.type === "trading").result.roboPct, -3);
assert.strictEqual(r.find((t) => t.type === "booking").status, "needs_review");
assert.strictEqual(tasks.length, 2, "skal ikke endre original");
assert.strictEqual(mergeLatest(tasks, null).length, 2);
assert.strictEqual(mergeLatest(tasks, { x: null }).length, 2);
console.log("noder OK");
