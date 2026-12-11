const crypto = require("crypto");
const { getRiskAgent } = require("./riskAgentInstance");
const { assessRegnskap } = require("./handlers/regnskapAgent");
const { assessFund, checkFund } = require("./handlers/fundMonitorAgent");
const { assessGmail } = require("./handlers/gmailAgent");
const { assessCalendar } = require("./handlers/calendarAgent");
const { analyseGold, checkGold } = require("./handlers/goldAgent");
const { analyseStripe, checkStripe } = require("./handlers/stripeAgent");
const { assessRapport, checkRapport } = require("./handlers/rapportAgent");
const { assessFronter, checkFronter } = require("./handlers/fronterAgent");
const { assessSosial, checkSosial } = require("./handlers/sosialAgent");
const { assessOkonomi, checkOkonomi } = require("./handlers/okonomiAgent");
const { assessTrading, checkTrading } = require("./handlers/tradingAgent");
const { assessBooking, checkBooking } = require("./handlers/bookingAgent");
const { assessProvisjon, checkProvisjon } = require("./handlers/provisjonAgent");
const { assessKostnad, checkKostnad } = require("./handlers/kostnadAgent");
const { assessCashflow, checkCashflow, SOURCE_TYPES: CASHFLOW_SOURCES } = require("./handlers/cashflowAgent");
const { agents: funnAgents } = require("./handlers/funnAgent");
const { assessInvestering, checkInvestering, SOURCE_TYPES: INVEST_SOURCES } = require("./handlers/investeringAgent");
const store = require("./store");

const tasks = new Map();

// Hver agenttype får en handler. Nye agenter registreres her.
const handlers = {
  risk: (payload) => getRiskAgent().assessTransaction(payload),
  regnskap: (payload) => assessRegnskap(payload),
  fund: (payload) => assessFund(payload),
  gmail: (payload) => assessGmail(payload),
  calendar: (payload) => assessCalendar(payload),
  gold: (payload) => analyseGold(payload),
  stripe: (payload) => analyseStripe(payload),
  rapport: (payload) => assessRapport(payload),
  fronter: (payload) => assessFronter(payload),
  sosial: (payload) => assessSosial(payload),
  okonomi: (payload) => assessOkonomi(payload),
  trading: (payload) => assessTrading(payload),
  booking: (payload) => assessBooking(payload),
  provisjon: (payload) => assessProvisjon(payload),
  kostnad: (payload) => assessKostnad(payload),
  // Cashflow leser koordinatorens lager; payload brukes ikke.
  cashflow: () => assessCashflow(store.getLatest()),
  investering: () => assessInvestering(store.getLatest()),
};
// Funn-agenter (vekst, leads, partner, eiendom, reise, bvvekst) bruker samme mal.
for (const [t, a] of Object.entries(funnAgents)) handlers[t] = (payload) => a.assess(payload);

const RATINGS = ["GRØNN", "ORANSJE", "RØD", "GRÅ (for kort historikk)"];

// Checker: verifiserer at agentens svar faktisk er brukbart.
function check(type, result) {
  const problems = [];
  if (!result || typeof result !== "object") {
    problems.push("tomt svar");
  } else if (type === "risk") {
    if (!Number.isFinite(result.riskScore) || result.riskScore < 0 || result.riskScore > 100) problems.push("riskScore mangler eller er ugyldig");
    if (!["low", "medium", "high"].includes(result.riskLevel)) problems.push("riskLevel ugyldig");
    if (typeof result.recommendation !== "string") problems.push("recommendation mangler");
  } else if (type === "regnskap" && result.batch) {
    if (!result.counts || !Number.isFinite(result.counts.postings)) problems.push("antall posteringer mangler");
    if (!result.totals || !Number.isFinite(result.totals.income) || !Number.isFinite(result.totals.expense)) problems.push("summer mangler");
  } else if (type === "regnskap") {
    if (!["income", "expense"].includes(result.type)) problems.push("type ugyldig");
    if (typeof result.category !== "string" || !result.category) problems.push("kategori mangler");
  } else if (type === "fund") {
    problems.push(...checkFund(result));
  } else if (type === "gmail") {
    if (!result.counts || !Number.isFinite(result.counts.total)) problems.push("counts mangler");
  } else if (type === "calendar") {
    if (!Array.isArray(result.upcoming)) problems.push("upcoming mangler");
  } else if (type === "stripe") {
    problems.push(...checkStripe(result));
  } else if (type === "rapport") {
    problems.push(...checkRapport(result));
  } else if (type === "booking") {
    problems.push(...checkBooking(result));
  } else if (type === "trading") {
    problems.push(...checkTrading(result));
  } else if (type === "okonomi") {
    problems.push(...checkOkonomi(result));
  } else if (type === "sosial") {
    problems.push(...checkSosial(result));
  } else if (type === "fronter") {
    problems.push(...checkFronter(result));
  } else if (type === "provisjon") {
    problems.push(...checkProvisjon(result));
  } else if (type === "kostnad") {
    problems.push(...checkKostnad(result));
  } else if (funnAgents[type]) {
    problems.push(...funnAgents[type].check(result));
  } else if (type === "investering") {
    problems.push(...checkInvestering(result));
  } else if (type === "cashflow") {
    problems.push(...checkCashflow(result));
  } else if (type === "gold") {
    problems.push(...checkGold(result));
  }
  return { ok: problems.length === 0, problems };
}

async function run(task) {
  task.status = "running";
  const handler = handlers[task.type];
  if (!handler) {
    task.status = "failed";
    task.error = `ukjent agenttype: ${task.type}`;
    return;
  }
  try {
    task.result = await handler(task.payload);
    task.check = check(task.type, task.result);
    task.status = task.check.ok ? "done" : "needs_review";
  } catch (err) {
    task.status = "failed";
    task.error = err.message;
  }
  task.finishedAt = new Date().toISOString();
  if (task.status === "done" || task.status === "needs_review") {
    store.record(task);
    // Nye tall fra en kilde gir ny cashflow-prognose.
    if (task.status === "done" && CASHFLOW_SOURCES.includes(task.type)) submit("cashflow", {});
    // Gull kjøres hvert 15. minutt; investering oppdateres bare når fond eller trading endres.
    if (task.status === "done" && INVEST_SOURCES.includes(task.type) && task.type !== "gold") submit("investering", {});
  }
}

function submit(type, payload) {
  const task = {
    id: crypto.randomUUID(),
    type,
    status: "queued",
    createdAt: new Date().toISOString(),
    payload,
    result: null,
    check: null,
    error: null,
  };
  tasks.set(task.id, task);
  run(task); // kjører i bakgrunnen
  return task;
}

function list() {
  return [...tasks.values()].slice(-100).reverse();
}

function get(id) {
  return tasks.get(id) || null;
}

module.exports = { submit, list, get, check, latest: () => store.getLatest(), agentTypes: () => Object.keys(handlers) };
