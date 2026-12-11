// Regnskapsagent: regelbasert kategorisering av én postering.
// Ingen eksterne kall. Ukjente poster flagges for gjennomgang i stedet for å gjettes.

const TYPES = ["income", "expense"];

function assessRegnskap(p) {
  if (p && Array.isArray(p.postings)) return assessBatch(p);
  return assessOne(p);
}

// Flere posteringer i én oppgave (fra planlagt jobb). Ugyldige rader tas ikke med,
// men telles og listes, så resten fortsatt blir kategorisert.
function assessBatch(p) {
  const items = [];
  const rejected = [];
  p.postings.slice(0, 500).forEach((row, i) => {
    try {
      items.push(assessOne(row));
    } catch (err) {
      rejected.push({ index: i, error: err.message });
    }
  });
  if (!items.length && p.postings.length) throw new Error("ingen gyldige posteringer: " + rejected.map((r) => r.error).slice(0, 3).join(" | "));
  const byCategory = {};
  const totals = { income: 0, expense: 0 };
  for (const it of items) {
    const key = it.category;
    byCategory[key] = byCategory[key] || { type: it.type, count: 0, amount: 0 };
    byCategory[key].count += 1;
    byCategory[key].amount = Math.round((byCategory[key].amount + it.amount) * 100) / 100;
    totals[it.type] = Math.round((totals[it.type] + it.amount) * 100) / 100;
  }
  const dates = items.map((i) => i.date).sort();
  return {
    batch: true,
    period: p.period || (dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null),
    counts: { postings: items.length, rejected: rejected.length, needsReview: items.filter((i) => i.needsReview).length },
    totals: { ...totals, net: Math.round((totals.income - totals.expense) * 100) / 100 },
    byCategory,
    needsReview: items.filter((i) => i.needsReview).slice(0, 20),
    rejected: rejected.slice(0, 20),
    note: "Forslag til kategori. Ingen bokføring er gjort.",
  };
}

function assessOne(p) {
  const problems = [];
  if (!p || typeof p !== "object") throw new Error("payload mangler");
  if (!TYPES.includes(p.type)) problems.push("type må være income eller expense");
  if (!Number.isFinite(p.amount) || p.amount <= 0) problems.push("beløp må være et positivt tall");
  if (typeof p.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) problems.push("dato må være YYYY-MM-DD");
  if (problems.length) throw new Error(problems.join("; "));

  const src = String(p.source || "").toLowerCase();
  const desc = String(p.description || "").toLowerCase();
  let category;
  if (p.type === "income") {
    if (src.includes("airbnb")) category = "Utleieinntekt (kortidsutleie)";
    else if (src.includes("stripe")) category = "Salgsinntekt (Stripe)";
    else if (src.includes("adtraction")) category = "Provisjonsinntekt (affiliate)";
    else category = "Annen inntekt";
  } else if (/railway|firebase|google cloud|vercel|github|anthropic|openai|claude|domene|domain|hosting/.test(src + " " + desc)) {
    category = "IT og programvare";
  } else if (/meta|facebook|google ads|tiktok|buffer|canva|make\.com|annonse/.test(src + " " + desc)) {
    category = "Markedsføring";
  } else if (/stripe fee|gebyr|fee/.test(src + " " + desc)) {
    category = "Bank- og betalingsgebyr";
  } else {
    category = "Driftsutgift (ukategorisert)";
  }

  const notes = [];
  if (p.type === "income") {
    notes.push("Momsgrensen (50 000 kr) gjelder akkumulert omsetning per år. Følges opp samlet, ikke per postering.");
  }

  return {
    type: p.type,
    amount: p.amount,
    date: p.date,
    source: p.source ? String(p.source).slice(0, 60) : undefined,
    category,
    needsReview: category.startsWith("Annen") || category.includes("ukategorisert"),
    notes,
  };
}

module.exports = { assessRegnskap };
