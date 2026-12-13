// The valuation engine of the token launch radar.
//
// One idea runs the whole model: a protocol that records no token is priced off the protocols in the
// same snapshot whose tokens already trade. For every category we take the market caps and TVLs of
// its trading members, form the ratio mcap / TVL for each, and read the category's median and its
// 25th-75th percentile band. A pre-token protocol is then valued as
//
//   implied = TVL x applied multiple x momentum x maturity x evidence
//
// where the applied multiple is the category median shrunk toward the global median (a thin category
// borrows strength from the whole market, and a category with too few trading members falls back to
// the global median outright), momentum reads the protocol's own seven-day TVL change through a
// saturating curve, maturity reads how long it has run with no token, and evidence discounts a row
// slightly for each signal the snapshot does not carry for it. Every figure in a row's breakdown is
// computed from the snapshot at run time: no protocol is named in this file, and no multiple is a
// constant. The low and high of a row reuse the category band's edges in place of the median, so the
// board states a range the snapshot's own dispersion supports, not a point dressed up as certainty.

import { farmPlan, renderFarmStep, type FarmStep } from './farm.ts';
import { launchOdds, type OddsValidation } from './odds.ts';

/** One protocol record, exactly as the sealed snapshot carries it. */
export interface ProtocolRecord {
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

/** The snapshot document the radar reads. */
export interface SnapshotData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The model's tuning constants, all stated here and mirrored into data.js for the dashboard. */
export const MODEL = {
  /** A category needs at least this many trading members before its own median is used at all. */
  min_comparables: 5,
  /** Pseudo-count of global-median observations blended into a category median (shrinkage). */
  prior_weight: 5,
  /** Momentum: multiplier = 1 + momentum_weight * tanh(change_7d / momentum_scale). */
  momentum_weight: 0.6,
  momentum_scale: 20,
  /** Maturity: multiplier = maturity_base + maturity_span * age / (age + maturity_half_days). */
  maturity_base: 0.55,
  maturity_span: 0.45,
  maturity_half_days: 540,
  /** The age a protocol of unknown listing date is scored at (its row still reports age as unknown). */
  unknown_age_days: 365,
  /** Each signal the snapshot lacks for a protocol multiplies its value by this factor. */
  evidence_factor: 0.97,
} as const;

/** The model's version label, carried into the rows and the dashboard's data. */
export const MODEL_VERSION = 'calibrated-2-odds';

/** Why a snapshot cannot be scored. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** Round to 4 decimal places, the precision every published multiplier carries. */
export function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** A whole-dollar figure with thousands separators, spelled the same on every machine. */
export function money(n: number): string {
  const digits = String(Math.max(0, Math.round(n)));
  return `$${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** Whole days from a protocol's listing date to the snapshot's own date; null when either is unusable. */
export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** A protocol records no token when all three token fields are null. */
export function recordsNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The snapshot out of a file's text, refused unless it carries the fields the model reads. */
export function parseSnapshot(text: string): SnapshotData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) throw new SnapshotError('snapshot.json has no usable as_of date');
  if (typeof doc.source !== 'string' || doc.source.length === 0) throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) throw new SnapshotError('snapshot.json has no usable floor_usd');
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || p.slug.length === 0) throw new SnapshotError(`protocol ${i} has no slug`);
    if (typeof p.name !== 'string' || p.name.length === 0) throw new SnapshotError(`protocol ${i} has no name`);
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) throw new SnapshotError(`protocol ${i} has no TVL`);
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: doc.as_of, source: doc.source, floor_usd: doc.floor_usd, protocols, watchlist: doc.watchlist as string[] };
}

// ---------------------------------------------------------------- calibration

/** The mcap/TVL distribution of one set of trading protocols. */
export interface RatioStats {
  comparables: number;
  median: number;
  p25: number;
  p75: number;
}

/** A percentile of an ascending array, linear interpolation between the bracketing values. */
function percentile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const at = (sortedAsc.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sortedAsc[lo]! + (sortedAsc[hi]! - sortedAsc[lo]!) * (at - lo);
}

function ratioStats(ratios: number[]): RatioStats {
  const sorted = [...ratios].sort((a, b) => a - b);
  return { comparables: sorted.length, median: percentile(sorted, 0.5), p25: percentile(sorted, 0.25), p75: percentile(sorted, 0.75) };
}

/** The whole calibration: the global ratio distribution and one per category that has a trading member. */
export interface Calibration {
  global: RatioStats;
  categories: Map<string, RatioStats>;
}

/**
 * Every protocol whose token trades and whose market cap is recorded becomes a comparable: its
 * mcap / TVL ratio feeds the global distribution and its category's. Protocols with no recorded
 * market cap calibrate nothing; they are the board's subjects, not its evidence.
 */
export function calibrate(snapshot: SnapshotData): Calibration {
  const all: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    if (p.category !== null) {
      const list = perCategory.get(p.category);
      if (list === undefined) perCategory.set(p.category, [ratio]);
      else list.push(ratio);
    }
  }
  const categories = new Map<string, RatioStats>();
  for (const [category, ratios] of perCategory) categories.set(category, ratioStats(ratios));
  return { global: ratioStats(all), categories };
}

/** The multiple a category prices at, and the band around it, after shrinkage toward the global median. */
export interface AppliedMultiple {
  basis: 'category' | 'global';
  multiple: number;
  band_low: number;
  band_high: number;
  /** The category's own raw stats when it has any comparables at all, else null. */
  category_stats: RatioStats | null;
}

/**
 * A category with at least `min_comparables` trading members prices off its own distribution, each
 * figure blended with the global one at `prior_weight` pseudo-observations so a small sample cannot
 * swing a board on a handful of ratios. Anything thinner prices off the global distribution, and the
 * row says so: basis is part of the published breakdown, never a silent substitution.
 */
export function appliedMultiple(calibration: Calibration, category: string | null): AppliedMultiple {
  const g = calibration.global;
  const own = category === null ? undefined : calibration.categories.get(category);
  if (own !== undefined && own.comparables >= MODEL.min_comparables) {
    const n = own.comparables;
    const k = MODEL.prior_weight;
    const blend = (ownFigure: number, globalFigure: number): number => (n * ownFigure + k * globalFigure) / (n + k);
    return {
      basis: 'category',
      multiple: blend(own.median, g.median),
      band_low: blend(own.p25, g.p25),
      band_high: blend(own.p75, g.p75),
      category_stats: own,
    };
  }
  return { basis: 'global', multiple: g.median, band_low: g.p25, band_high: g.p75, category_stats: own ?? null };
}

// ---------------------------------------------------------------- valuation

/** Every figure behind one protocol's implied value, published with the row so the model can be traced. */
export interface Valuation {
  multiple_basis: 'category' | 'global';
  comparables: number;
  category_median: number | null;
  category_p25: number | null;
  category_p75: number | null;
  global_median: number;
  applied_multiple: number;
  band_low_multiple: number;
  band_high_multiple: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  evidence_multiplier: number;
  /** How much trust the row's own inputs support: band tightness, comparable count and data completeness, 0..1. */
  confidence: number;
  age_days: number | null;
}

/** The momentum multiplier: a saturating read of the seven-day TVL change; unreported change is neutral. */
export function momentumMultiplier(change7d: number | null): number {
  if (change7d === null) return 1;
  return 1 + MODEL.momentum_weight * Math.tanh(change7d / MODEL.momentum_scale);
}

/** The maturity multiplier: rising with age and levelling off, so survival counts and antiquity does not compound. */
export function maturityMultiplier(ageDays: number): number {
  return MODEL.maturity_base + (MODEL.maturity_span * ageDays) / (ageDays + MODEL.maturity_half_days);
}

/** One protocol priced: its implied value, the snapshot-supported band around it, and the full breakdown. */
export function valueProtocol(
  p: ProtocolRecord,
  asOf: string,
  calibration: Calibration,
): { implied: number; low: number; high: number; valuation: Valuation } {
  const applied = appliedMultiple(calibration, p.category);
  const age = ageInDays(asOf, p.listed_at);
  const momentum = momentumMultiplier(p.change_7d);
  const maturity = maturityMultiplier(age ?? MODEL.unknown_age_days);
  let evidence = 1;
  if (p.change_7d === null) evidence *= MODEL.evidence_factor;
  if (p.listed_at === null) evidence *= MODEL.evidence_factor;
  const at = (multiple: number): number => Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * evidence));
  const implied = at(applied.multiple);
  const low = Math.min(implied, at(applied.band_low));
  const high = Math.max(implied, at(applied.band_high));
  const own = applied.category_stats;
  // Confidence, stated rather than implied: a row earns it from a tight category band (the applied
  // multiple against the width of its own p25-p75 spread), from the number of trading comparables
  // behind the multiple (a global fallback is capped below any category read), and from the
  // completeness of the protocol's own record, which the evidence multiplier already measures.
  const spread = Math.max(0, applied.band_high - applied.band_low);
  const tightness = applied.multiple / (applied.multiple + spread);
  const sample = applied.basis === 'category' ? own!.comparables / (own!.comparables + MODEL.prior_weight) : 0.6;
  const confidence = round4(tightness * sample * evidence);
  return {
    implied,
    low,
    high,
    valuation: {
      multiple_basis: applied.basis,
      comparables: applied.basis === 'category' ? own!.comparables : calibration.global.comparables,
      category_median: own === null ? null : round4(own.median),
      category_p25: own === null ? null : round4(own.p25),
      category_p75: own === null ? null : round4(own.p75),
      global_median: round4(calibration.global.median),
      applied_multiple: round4(applied.multiple),
      band_low_multiple: round4(applied.band_low),
      band_high_multiple: round4(applied.band_high),
      momentum_multiplier: round4(momentum),
      maturity_multiplier: round4(maturity),
      evidence_multiplier: round4(evidence),
      confidence,
      age_days: age,
    },
  };
}

// ---------------------------------------------------------------- board membership

/** A name ending in a version marker: a release of another protocol, not a launch of its own. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word marking a wrapped or staked product of an asset that already trades. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
/** Names that open with an exchange's name are that exchange's product, not an independent issuer. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
/** A bare asset ticker as a whole name (WBTC, USDT0): an asset that already trades, in wrapped form. */
const BARE_TICKER = /^[A-Z0-9]{2,6}$/;
/** Categories that are conduits or restakings of another asset rather than issuers in their own right. */
const CONDUIT_CATEGORIES = new Set(['CEX', 'Canonical Bridge', 'Restaked BTC']);

/** Why an off-watchlist protocol was set aside, or null when the board may rank it. */
export function setAsideReason(p: ProtocolRecord): string | null {
  if (VERSIONED_NAME.test(p.name)) return 'versioned_name';
  if (PRODUCT_WORD.test(p.name)) return 'wrapped_or_staked_product';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange_product';
  if (BARE_TICKER.test(p.name)) return 'bare_asset_ticker';
  if (p.category !== null && CONDUIT_CATEGORIES.has(p.category)) return 'conduit_category';
  return null;
}

/** Which shelf of the board a row sits on. */
export type BoardTier = 'watchlist' | 'above-floor' | 'early';

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  tier: BoardTier;
  /** Expected value: value if launched, times the fitted launch odds. The board ranks by this. */
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  /** Value if the token launches, before the odds discount. */
  value_if_launched_usd: number;
  /** Fitted launch odds, 0..1, from lib/odds.ts (held-out AUC/Brier ride in the payload). */
  launch_odds: number;
  /** The applied category multiple, the momentum multiplier and the confidence, mirrored out of the breakdown for direct reads. */
  category_multiple: number;
  momentum_multiplier: number;
  confidence: number;
  valuation: Valuation;
  /** The farm plan as structured steps (action, cost, time) for the dashboard's detail view. */
  farm_plan: FarmStep[];
  /** The same plan as flat strings: the form board.json's gate reads. */
  farm_steps: string[];
}

/** A trading protocol, kept apart from the board: the market's own value for it, and the ratio it calibrates. */
export interface LiveComparable {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number;
  change_7d: number | null;
}

/** Everything one run produces: the ranked board, the calibration it used, and the comparables view. */
export interface RadarResult {
  board: BoardRow[];
  calibration: Calibration;
  live: LiveComparable[];
  set_aside: Record<string, number>;
  pre_token_count: number;
  odds_validation: OddsValidation;
}

/**
 * The board: every watchlist slug first (the floor, taken as the house drew it), then every other
 * protocol that records no token and is not a wrapped, staked, versioned or exchange product of one
 * that trades. Rows are ordered by implied value, ties by TVL then slug, and ranked 1..N.
 */
export function buildBoard(snapshot: SnapshotData): RadarResult {
  const calibration = calibrate(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, { p: ProtocolRecord; tier: BoardTier }>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, { p, tier: 'watchlist' });
  }
  const setAside: Record<string, number> = {};
  let preToken = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) continue;
    preToken++;
    if (chosen.has(p.slug)) continue;
    const reason = setAsideReason(p);
    if (reason !== null) {
      setAside[reason] = (setAside[reason] ?? 0) + 1;
      continue;
    }
    chosen.set(p.slug, { p, tier: p.tvl_usd >= snapshot.floor_usd ? 'above-floor' : 'early' });
  }
  const odds = launchOdds(snapshot);
  const scored = [...chosen.values()].map(({ p, tier }) => {
    const { implied: ifLaunched, low, high, valuation } = valueProtocol(p, snapshot.as_of, calibration);
    const launchOddsFor = odds.bySlug.get(p.slug) ?? odds.validation.base_rate;
    // Rank by expected value: what the launch is worth if it happens, weighted by fitted odds
    // that it happens. The band scales by the same odds, so the range stays the snapshot's own.
    const implied = Math.max(1, Math.round(ifLaunched * launchOddsFor));
    return {
      p,
      tier,
      implied,
      low: Math.min(implied, Math.max(1, Math.round(low * launchOddsFor))),
      high: Math.max(implied, Math.round(high * launchOddsFor)),
      ifLaunched,
      launchOddsFor,
      valuation,
    };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board = scored.map((s, i) => {
    const plan = farmPlan(s.p, s.valuation.age_days);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.valuation.age_days,
      watchlist: watchlist.has(s.p.slug),
      tier: s.tier,
      implied_value_usd: s.implied,
      implied_low_usd: s.low,
      implied_high_usd: s.high,
      value_if_launched_usd: s.ifLaunched,
      launch_odds: s.launchOddsFor,
      category_multiple: s.valuation.applied_multiple,
      momentum_multiplier: s.valuation.momentum_multiplier,
      confidence: s.valuation.confidence,
      valuation: s.valuation,
      farm_plan: plan,
      farm_steps: plan.map(renderFarmStep),
    };
  });
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl: round4(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return { board, calibration, live, set_aside: setAside, pre_token_count: preToken, odds_validation: odds.validation };
}

/** Why a board is not one the gate will take, or null: the gate's own rows, checked before anything is written. */
export function boardIssue(board: BoardRow[], snapshot: SnapshotData): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set<string>();
  for (const row of board) {
    if (slugs.has(row.slug)) return `slug ${row.slug} appears twice`;
    slugs.add(row.slug);
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) if (!known.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${row.slug} carries rank ${row.rank} where ${i + 1} belongs`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${row.slug} has implied value ${row.implied_value_usd}`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${row.slug} outranks the row above it on implied value`;
    if (row.name.length === 0) return `row ${row.slug} has an empty name`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} has a farm step of ${len} characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  return null;
}

/** One category's raw mcap/TVL distribution over every trading protocol in the snapshot that belongs to it. */
export interface CategorySummary {
  category: string;
  median: number;
  p25: number;
  p75: number;
  /** How many trading protocols the distribution is read from. */
  samples: number;
}

/** The dashboard's payload: the board, the calibration behind it, and the trading comparables. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: typeof MODEL;
  /** Every category's raw distribution, over all trading protocols in the snapshot (never a subset). */
  categories: CategorySummary[];
  /** The snapshot's watchlist slugs, all of which the board covers. */
  watchlist: string[];
  calibration: {
    global: RatioStats;
    categories: { category: string; comparables: number; median: number; p25: number; p75: number; applied_multiple: number; basis: 'category' | 'global' }[];
  };
  counts: {
    protocols: number;
    pre_token: number;
    board_rows: number;
    watchlist: number;
    live_comparables: number;
    set_aside: Record<string, number>;
  };
  /** Held-out record of the launch-odds model, printed beside the ranking it produced. */
  odds_validation: OddsValidation;
  /** Every snapshot protocol accounted for: ranked + with token + set aside = protocols. */
  accounting: { ranked: number; with_token: number; set_aside: number; protocols: number };
  rows: BoardRow[];
  live: LiveComparable[];
}

/** Assemble the dashboard payload from a built board, with every published figure rounded as the rows carry it. */
export function dashboardData(snapshot: SnapshotData, result: RadarResult): DashboardData {
  const { calibration } = result;
  const categories = [...calibration.categories.entries()]
    .map(([category, stats]) => {
      const applied = appliedMultiple(calibration, category);
      return {
        category,
        comparables: stats.comparables,
        median: round4(stats.median),
        p25: round4(stats.p25),
        p75: round4(stats.p75),
        applied_multiple: round4(applied.multiple),
        basis: applied.basis,
      };
    })
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const summaries: CategorySummary[] = [...calibration.categories.entries()]
    .map(([category, stats]) => ({
      category,
      median: round4(stats.median),
      p25: round4(stats.p25),
      p75: round4(stats.p75),
      samples: stats.comparables,
    }))
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    categories: summaries,
    watchlist: [...snapshot.watchlist],
    calibration: {
      global: {
        comparables: calibration.global.comparables,
        median: round4(calibration.global.median),
        p25: round4(calibration.global.p25),
        p75: round4(calibration.global.p75),
      },
      categories,
    },
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: result.pre_token_count,
      board_rows: result.board.length,
      watchlist: snapshot.watchlist.length,
      live_comparables: result.live.length,
      set_aside: result.set_aside,
    },
    odds_validation: result.odds_validation,
    accounting: {
      ranked: result.board.length,
      with_token: result.odds_validation.with_token,
      set_aside: Object.values(result.set_aside).reduce((a, b) => a + b, 0),
      protocols: snapshot.protocols.length,
    },
    rows: result.board,
    live: result.live,
  };
}
