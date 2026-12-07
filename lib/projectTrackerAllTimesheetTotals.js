import { trackerChargeRole, trackerEntryInternalCost, trackerEntryKilometres, trackerEntryMileageChargeRate } from "./projectTrackerChargeRates";

function roundCurrency(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// Prefer trusted historical snapshots. Rows with no recorded rate use the
// confirmed current project role card, reported separately because it is not a
// historical snapshot. Invalid stamped records are not silently replaced.
// Company/individual defaults never price work. Mileage is chargeable only when
// a historical mileage snapshot was stamped. Pass database-read rows only.
export function summarizeTrackerFinancialEntries(entries = [], currentRatesByRole = new Map()) {
  entries = uniqueTrackerEntries(entries);
  let hours = 0, knownCharge = 0, internalCost = 0;
  let unpricedLabourCount = 0, unpricedLabourHours = 0, invalidMileageCount = 0;
  let currentRateFallbackCount = 0, currentRateFallbackHours = 0, currentRateFallbackLabourCharge = 0;
  for (const entry of entries) {
    const amount = typeof entry.hours === "number" || typeof entry.hours === "string" && entry.hours.trim() !== "" ? Number(entry.hours) : NaN;
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid tracker entry hours.");
    const metadata = entry.custom_data || {};
    const role = trackerChargeRole(entry.staff_user_id);
    const snapshot = metadata.charge_rate_snapshot;
    const trusted = metadata.charge_rate_stamped === true && metadata.charge_role === role &&
      typeof snapshot === "number" && Number.isFinite(snapshot) && snapshot > 0;
    hours += amount;
    internalCost += trackerEntryInternalCost(entry);
    if (trusted) knownCharge += amount * snapshot;
    else if (amount > 0) {
      const currentRate = currentRatesByRole.get(role);
      if (metadata.charge_rate_stamped !== true && typeof currentRate === "number" && Number.isFinite(currentRate) && currentRate > 0) {
        const fallbackCharge = amount * currentRate;
        knownCharge += fallbackCharge;
        currentRateFallbackCount += 1;
        currentRateFallbackHours += amount;
        currentRateFallbackLabourCharge += fallbackCharge;
      } else {
        unpricedLabourCount += 1;
        unpricedLabourHours += amount;
      }
    }
    const km = trackerEntryKilometres(entry);
    try {
      knownCharge += km * trackerEntryMileageChargeRate(entry);
    } catch (error) {
      // Bad stamped mileage is unknown, not zero; known labour still counts.
      if (km > 0) invalidMileageCount += 1;
    }
  }
  if (!Number.isFinite(hours) || !Number.isFinite(knownCharge) || !Number.isFinite(internalCost)) throw new Error("Invalid tracker entry totals.");
  const chargeOutSpendKnown = roundCurrency(knownCharge);
  const chargeOutSpendComplete = unpricedLabourCount === 0 && invalidMileageCount === 0;
  return {
    count: entries.length, hours, chargeOutSpend: chargeOutSpendComplete ? chargeOutSpendKnown : null,
    chargeOutSpendKnown, chargeOutSpendComplete, internalCost: roundCurrency(internalCost),
    unpricedLabourCount, unpricedLabourHours, invalidMileageCount,
    currentRateFallbackCount, currentRateFallbackHours, currentRateFallbackLabourCharge: roundCurrency(currentRateFallbackLabourCharge),
  };
}

// Avoid charging an identical database row twice if a paginated result overlaps.
// Rows without IDs are retained; normal project_tracker_entries always have IDs.
export function uniqueTrackerEntries(entries = []) {
  const seen = new Set();
  return entries.filter((entry) => {
    if (entry.id == null) return true;
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

function tableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache");
}

// Missing/invalid role, unconfirmed or ambiguous card means no fallback, so
// totals remain readable but incomplete. Bounded pages; no company defaults.
export async function loadCurrentTrackerRoleRates(admin, projectIds = []) {
  const result = new Map();
  const ambiguous = new Set();
  const ids = [...new Set(projectIds.filter(Boolean))];
  const columns = [["Senior Ecologist", "senior_ecologist_rate"], ["Ecologist", "ecologist_rate"], ["Project Manager", "project_manager_rate"]];
  for (let start = 0; start < ids.length; start += 500) {
    const batch = ids.slice(start, start + 500);
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await admin.from("project_charge_rates")
        .select("project_id, senior_ecologist_rate, ecologist_rate, project_manager_rate, confirmed_by, confirmed_at")
        .in("project_id", batch).order("project_id", { ascending: true }).range(offset, offset + 999);
      if (error) {
        if (tableUnavailable(error)) return new Map();
        throw new Error(`Unable to load project charge rates: ${error.message}`);
      }
      for (const card of data || []) {
        if (ambiguous.has(card.project_id)) continue;
        if (result.has(card.project_id)) {
          result.delete(card.project_id);
          ambiguous.add(card.project_id);
          continue;
        }
        const rates = new Map();
        if (card.confirmed_by && card.confirmed_at) {
          for (const [role, column] of columns) {
            const raw = card[column];
            const rate = typeof raw === "number" || typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
            if (Number.isFinite(rate) && rate > 0 && rate <= 1000000) rates.set(role, rate);
          }
        }
        // Keep even an unconfirmed card as an empty map so duplicates are caught.
        result.set(card.project_id, rates);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return result;
}
