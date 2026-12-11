// Timer for koordinatoren. Kjører bare agenter som henter sine data selv (gull, rapport, fond).
// Gmail, Kalender, Regnskap og Fond får data fra planlagte oppgaver i Claude og sendes via POST /api/coordinator/tasks.

const GOLD_EVERY_MINUTES = 15;
const RAPPORT_EVERY_MINUTES = 5;
// Fond: månedskurser endrer seg lite, så én gang i døgnet holder (kl. 06:05 UTC).
const FUND_HOUR_UTC = 6;
const FUND_MINUTE = 5;
// Provisjon fra Adtraction: én gang i døgnet (kl. 06:15 UTC), bare når ADTRACTION_TOKEN er satt.
const PROVISJON_HOUR_UTC = 6;
const PROVISJON_MINUTE = 15;

function startScheduler(submit, { intervalMs = 60 * 1000 } = {}) {
  let lastSlot = null;
  let lastRapportSlot = null;
  let lastFundDay = null;
  const fundOn = process.env.FUND_SCHEDULER !== "off";
  let lastProvDay = null;
  const provOn = Boolean(process.env.ADTRACTION_TOKEN) && process.env.PROVISJON_SCHEDULER !== "off";

  function tick(now = new Date()) {
    const slot = Math.floor(now.getTime() / 60000);
    if (now.getUTCMinutes() % GOLD_EVERY_MINUTES === 0 && slot !== lastSlot) {
      lastSlot = slot;
      submit("gold", {});
    }
    if (process.env.RAPPORT_INSTANCES && now.getUTCMinutes() % RAPPORT_EVERY_MINUTES === 0 && slot !== lastRapportSlot) {
      lastRapportSlot = slot;
      submit("rapport", {});
    }
    const day = now.toISOString().slice(0, 10);
    if (fundOn && now.getUTCHours() === FUND_HOUR_UTC && now.getUTCMinutes() === FUND_MINUTE && day !== lastFundDay) {
      lastFundDay = day;
      submit("fund", {});
    }
    if (provOn && now.getUTCHours() === PROVISJON_HOUR_UTC && now.getUTCMinutes() === PROVISJON_MINUTE && day !== lastProvDay) {
      lastProvDay = day;
      submit("provisjon", {});
    }
  }

  submit("gold", {}); // kjør én gang ved oppstart
  if (process.env.RAPPORT_INSTANCES) submit("rapport", {});
  if (fundOn) setTimeout(() => submit("fund", {}), 20000).unref?.(); // litt etter gull, så Twelve Data ikke får alt samtidig
  if (provOn) setTimeout(() => submit("provisjon", {}), 40000).unref?.();
  const timer = setInterval(() => tick(), intervalMs);
  if (timer.unref) timer.unref();
  return { tick, stop: () => clearInterval(timer) };
}

module.exports = { startScheduler, GOLD_EVERY_MINUTES, RAPPORT_EVERY_MINUTES, FUND_HOUR_UTC, FUND_MINUTE, PROVISJON_HOUR_UTC, PROVISJON_MINUTE };
