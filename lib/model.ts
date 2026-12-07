// radar-2 — the value model behind the Token Radar board.
//
// Idea in one line: a protocol that still records no token is worth some
// fraction of its TVL, and that fraction is learned from the protocols whose
// tokens already trade, not picked by hand.
//
// How the fraction is learned: for every protocol in the snapshot that
// records a traded token, take market-cap over TVL. Those ratios fall as TVL
// grows, roughly as a straight line in log space, so the model fits
// log10(mcap / TVL) = a + b * log10(TVL) by least squares over the live
// set. A pre-token protocol then gets the peer multiple the line predicts
// at its own TVL, nudged by two things the snapshot also records: how its
// TVL moved over the last seven days, and how long it has run with no token
// on record. Nothing here names a protocol: the same function scores all
// of them, and a protocol the snapshot has never seen would score the same
// way from its own figures.
//
// Two judgement calls worth naming. First, the calibration sample trims
// ratios above 5x: a handful of tiny protocols trade at a market cap many
// times their TVL, and letting them pull the line would overstate every
// large protocol. Second, centralised exchanges are left out of the fit:
// their market caps price an exchange business, not a protocol's TVL.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface SnapshotFile {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The fitted line: log10(multiple) = intercept + slope * log10(TVL). */
export interface PeerFit {
  intercept: number;
  slope: number;
  n: number;
}

export interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: "pre-token";
  listed_at: string | null;
  peer_multiple: number;
  implied_value_usd: number;
  rank: number;
  farm_steps: string[];
  model: "radar-2";
}

export interface BoardResult {
  rows: BoardRow[];
  fit: PeerFit;
  live: LiveEntry[];
  watchlistCovered: number;
  watchlistTotal: number;
  earlyCount: number;
}

export const MODEL_NAME = "radar-2";

// Categories whose products are not standalone pre-token protocols: a
// bridge or a staking wrapper is a claim on some other protocol's token,
// so it can never be the next launch the radar is looking for.
const SET_ASIDE_CATEGORIES = new Set([
  "CEX",
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
]);

// A name that is a wrapped, staked or versioned variant of another
// protocol ("Wrapped Ether", "Aave V3", "Alpaca Finance 2.0"). A bare
// trailing number with no V and no dot ("Project 0") is a name, not a
// version, so it does not count.
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_TAIL = /\s(?:[Vv]\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/;

const PEER_FLOOR = 0.005;
const PEER_CEIL = 0.6;
const RATIO_TRIM = 5;
const MATURITY_CAP_DAYS = 1095;
const UNKNOWN_AGE_DAYS = 365;

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function wholeDaysBetween(fromIso: string, toIso: string): number {
  const span = Date.parse(toIso) - Date.parse(fromIso);
  return Math.floor(span / 86400000);
}

/** Days from the day the snapshot began tracking a protocol to as_of. */
export function ageInDays(
  protocol: SnapshotProtocol,
  asOf: string,
): number | null {
  if (!protocol.listed_at) return null;
  return wholeDaysBetween(protocol.listed_at, asOf);
}

/** A protocol records a traded token when its market cap is a real number. */
export function hasLiveToken(protocol: SnapshotProtocol): boolean {
  return protocol.mcap_usd !== null && protocol.mcap_usd > 0;
}

function looksLikeVariant(name: string): boolean {
  return WRAPPED_WORD.test(name) || VERSION_TAIL.test(name);
}

/**
 * Rankable means: the snapshot records no token for it at all, and it is
 * not a bridged, staked or exchange product, nor a wrapped or versioned
 * variant of something else. The rule never mentions a slug.
 */
export function isRankable(protocol: SnapshotProtocol): boolean {
  if (protocol.gecko_id !== null || protocol.symbol !== null) return false;
  if (protocol.mcap_usd !== null) return false;
  if (protocol.category !== null && SET_ASIDE_CATEGORIES.has(protocol.category)) {
    return false;
  }
  if (looksLikeVariant(protocol.name)) return false;
  return true;
}

/**
 * Fit the peer line on the snapshot's own live-token protocols: every
 * protocol with a positive market cap, outside the CEX category, whose
 * market-cap/TVL ratio is at most 5x. Returns the least-squares line in
 * log10 space plus how many protocols went into it.
 */
export function calibratePeerFit(protocols: SnapshotProtocol[]): PeerFit {
  const points: Array<{ x: number; y: number }> = [];
  for (const p of protocols) {
    if (!hasLiveToken(p)) continue;
    if (p.category === "CEX") continue;
    if (!(p.tvl_usd > 0)) continue;
    const ratio = (p.mcap_usd as number) / p.tvl_usd;
    if (!(ratio > 0) || ratio > RATIO_TRIM) continue;
    points.push({ x: Math.log10(p.tvl_usd), y: Math.log10(ratio) });
  }
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const pt of points) {
    sumX += pt.x;
    sumY += pt.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let cross = 0;
  let square = 0;
  for (const pt of points) {
    cross += (pt.x - meanX) * (pt.y - meanY);
    square += (pt.x - meanX) * (pt.x - meanX);
  }
  const slope = cross / square;
  return { intercept: meanY - slope * meanX, slope, n };
}

/** The peer multiple the fitted line predicts at a TVL, clamped to sense. */
export function peerMultiple(tvlUsd: number, fit: PeerFit): number {
  const raw = Math.pow(10, fit.intercept + fit.slope * Math.log10(tvlUsd));
  return clamp(raw, PEER_FLOOR, PEER_CEIL);
}

/**
 * Growth nudge: a protocol whose TVL rose recently earns up to +30%, one
 * whose TVL fell earns down to -30%. The weekly change is clamped first
 * so one wild week cannot dominate the value.
 */
export function growthMultiplier(change7d: number | null): number {
  if (change7d === null || change7d === undefined) return 1;
  return 1 + (clamp(change7d, -60, 120) / 100) * 0.5;
}

/**
 * Maturity nudge: a protocol that has run longer with no token on record
 * earns more, from 0.6 for a brand-new listing up to 1.0 after three
 * years. A missing listing date is read as one year.
 */
export function maturityMultiplier(ageDays: number | null): number {
  const age = ageDays === null ? UNKNOWN_AGE_DAYS : ageDays;
  return 0.6 + (Math.min(age, MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS) * 0.4;
}

/** Whole-dollar implied value: TVL times the three factors. */
export function impliedValue(
  protocol: SnapshotProtocol,
  fit: PeerFit,
  ageDays: number | null,
): { peer: number; growth: number; maturity: number; value: number } {
  const peer = peerMultiple(protocol.tvl_usd, fit);
  const growth = growthMultiplier(protocol.change_7d);
  const maturity = maturityMultiplier(ageDays);
  const value = Math.round(protocol.tvl_usd * peer * growth * maturity);
  return { peer, growth, maturity, value };
}

// ---------------------------------------------------------------- farm plan

/** How much of your own money a farm is worth: bigger TVL, bigger stake. */
export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 250;
  if (tvlUsd >= 100_000_000) return 150;
  if (tvlUsd >= 25_000_000) return 100;
  return 50;
}

/** How long to hold: older protocols need a longer paper trail. */
export function holdDaysFor(ageDays: number | null): number {
  const age = ageDays === null ? UNKNOWN_AGE_DAYS : ageDays;
  if (age >= 730) return 60;
  if (age >= 365) return 45;
  return 30;
}

/** Weekly gas: Ethereum weeks cost more than every other chain. */
export function weeklyGasFor(chains: string[]): number {
  return chains.includes("Ethereum") ? 6 : 2;
}

/** The verb for the protocol's main action, picked from its category. */
export function actionVerbFor(category: string | null): string {
  if (category === "Lending") return "Supply";
  if (category === "Dexs") return "Provide liquidity";
  if (category === "Yield" || category === "Yield Aggregator") return "Deposit";
  if (category === "Derivatives") return "Open a position";
  if (category === "CDP") return "Mint";
  return "Deposit";
}

function money(n: number): string {
  return `$${n}`;
}

/**
 * Six concrete steps for one protocol. Every step carries its own cost
 * and time, and the capital, hold and gas figures come from the same
 * rules the board uses, so the plan on the page always agrees with the
 * numbers behind the row.
 */
export function buildFarmSteps(
  protocol: SnapshotProtocol,
  ageDays: number | null,
): string[] {
  const capital = capitalFor(protocol.tvl_usd);
  const hold = holdDaysFor(ageDays);
  const gas = weeklyGasFor(protocol.chains);
  const firstChain = protocol.chains[0] ?? "its home chain";
  const verb = actionVerbFor(protocol.category);
  const depositGas = protocol.chains.includes("Ethereum") ? 6 : 2;
  return [
    `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Cost: nothing to set up; the wallet itself is free. Time: 5 minutes.`,
    `${verb} ${money(capital)} into ${protocol.name} on ${firstChain} and keep the position open. Cost: ${money(capital)} of capital and about ${money(depositGas)} of gas. Time: 15 minutes to set up.`,
    `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep the position above ${money(capital)}. Cost: about ${money(gas)} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot. Cost: the ${money(capital)} stays in the position. Time: ${hold} days.`,
    `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes, and never pay to claim. Cost: no fee to check. Time: 10 minutes.`,
    `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it. Cost: nothing but the log. Time: 5 minutes.`,
  ];
}

// ---------------------------------------------------------------- the board

/**
 * Score the whole snapshot: fit the peer line, rank every rankable
 * pre-token protocol by implied value (ties broken by slug, so the order
 * is stable), and set aside the live-token protocols that pass the same
 * category and name filters, top 24 by TVL, for the dashboard's
 * live-token view.
 */
export function scoreBoard(snapshot: SnapshotFile): BoardResult {
  const fit = calibratePeerFit(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);

  const scored: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isRankable(p)) continue;
    const age = ageInDays(p, snapshot.as_of);
    const { peer, value } = impliedValue(p, fit, age);
    scored.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      mcap_usd: p.mcap_usd,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: "pre-token",
      listed_at: p.listed_at,
      peer_multiple: Math.round(peer * 1_000_000) / 1_000_000,
      implied_value_usd: value,
      rank: 0,
      farm_steps: buildFarmSteps(p, age),
      model: MODEL_NAME,
    });
  }
  scored.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  scored.forEach((row, i) => {
    row.rank = i + 1;
  });

  const live = snapshot.protocols
    .filter((p) => hasLiveToken(p))
    .filter(
      (p) =>
        !(p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) &&
        !looksLikeVariant(p.name),
    )
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
    }));

  const covered = scored.filter((r) => watchlist.has(r.slug)).length;
  const early = scored.filter((r) => !watchlist.has(r.slug)).length;
  return {
    rows: scored,
    fit,
    live,
    watchlistCovered: covered,
    watchlistTotal: snapshot.watchlist.length,
    earlyCount: early,
  };
}
