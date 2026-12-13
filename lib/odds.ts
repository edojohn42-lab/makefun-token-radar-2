// Launch odds: how likely a pre-token protocol is to launch at all, fitted from the snapshot itself.
//
// The value model prices a protocol *if* it launches. This file prices the other half of the
// question — whether it launches — from the only labelled evidence the sealed snapshot carries:
// of its 758 protocols, some record a token and some do not. A logistic regression is fitted on
// that record (size, age without a token, chain count, the category's own token rate, recent TVL
// momentum), and its honesty is measured before it is believed: five deterministic folds, each
// protocol predicted by a model that never saw it, pooled into one held-out AUC and Brier score
// against the base rate. The board then ranks by expected value — value if launched, times these
// odds — and the dashboard prints the held-out figures next to the ranking they produced.
//
// Everything here is a pure function of the snapshot: fold assignment is a hash of the slug, the
// fit is fixed-iteration gradient descent from zero weights, and no clock or randomness is read.

import { ageInDays, recordsNoToken, round4, type ProtocolRecord, type SnapshotData } from './model.ts';

/** The odds model's shape, stated once and mirrored into the dashboard payload. */
export const ODDS = {
  folds: 5,
  iterations: 800,
  learning_rate: 0.5,
  l2: 0.01,
  /** Pseudo-count of global-rate observations blended into a category's token rate. */
  category_prior: 5,
} as const;

/** FNV-1a over the slug: the deterministic fold assignment every run agrees on. */
function foldOf(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % ODDS.folds;
}

/** A category's token rate, shrunk toward the global rate so a thin category cannot shout. */
interface CategoryRates {
  global: number;
  byCategory: Map<string, number>;
}

function categoryRates(protocols: ProtocolRecord[]): CategoryRates {
  let tokens = 0;
  const tally = new Map<string, { tokens: number; total: number }>();
  for (const p of protocols) {
    const has = recordsNoToken(p) ? 0 : 1;
    tokens += has;
    const key = p.category ?? '';
    const entry = tally.get(key) ?? { tokens: 0, total: 0 };
    entry.tokens += has;
    entry.total += 1;
    tally.set(key, entry);
  }
  const global = protocols.length === 0 ? 0 : tokens / protocols.length;
  const byCategory = new Map<string, number>();
  for (const [key, entry] of tally) {
    byCategory.set(key, (entry.tokens + ODDS.category_prior * global) / (entry.total + ODDS.category_prior));
  }
  return { global, byCategory };
}

/**
 * One protocol as the odds model reads it: intercept, log size, log age, age unknown, chain
 * count, its category's token rate against the global rate, recent momentum, momentum unknown.
 * Every figure is the protocol's own snapshot record; no protocol is named.
 */
function features(p: ProtocolRecord, asOf: string, rates: CategoryRates, categoryTvl: Map<string, number[]>): number[] {
  const age = ageInDays(asOf, p.listed_at);
  const peers = categoryTvl.get(p.category ?? '') ?? [];
  let below = 0;
  for (const tvl of peers) if (tvl < p.tvl_usd) below++;
  const sizeInCategory = peers.length === 0 ? 0.5 : below / peers.length;
  const change = p.change_7d === null ? 0 : Math.max(-30, Math.min(30, p.change_7d));
  return [
    1,
    Math.log10(Math.max(p.tvl_usd, 1)) - 8,
    Math.log10((age ?? 730) + 30) - 2.9,
    age === null ? 1 : 0,
    Math.min(p.chains.length, 8) / 4,
    (rates.byCategory.get(p.category ?? '') ?? rates.global) - rates.global,
    sizeInCategory - 0.5,
    change / 30,
    p.change_7d === null ? 1 : 0,
  ];
}

function categoryTvlOf(protocols: ProtocolRecord[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const p of protocols) {
    const key = p.category ?? '';
    const list = map.get(key);
    if (list === undefined) map.set(key, [p.tvl_usd]);
    else list.push(p.tvl_usd);
  }
  return map;
}

/** Logistic fit by fixed-iteration gradient descent from zero weights: same bytes every run. */
function fitLogistic(rows: number[][], labels: number[]): number[] {
  const width = rows[0]?.length ?? 0;
  const weights = new Array<number>(width).fill(0);
  const n = Math.max(rows.length, 1);
  for (let step = 0; step < ODDS.iterations; step++) {
    const gradient = new Array<number>(width).fill(0);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      let z = 0;
      for (let j = 0; j < width; j++) z += weights[j]! * row[j]!;
      const predicted = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const error = predicted - labels[i]!;
      for (let j = 0; j < width; j++) gradient[j] = gradient[j]! + (error * row[j]!) / n;
    }
    for (let j = 0; j < width; j++) {
      weights[j] = weights[j]! - ODDS.learning_rate * (gradient[j]! + (j > 0 ? ODDS.l2 * weights[j]! : 0));
    }
  }
  return weights;
}

function predict(weights: number[], row: number[]): number {
  let z = 0;
  for (let j = 0; j < weights.length; j++) z += weights[j]! * row[j]!;
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** Held-out honesty figures for the odds model, pooled over every fold. */
export interface OddsValidation {
  protocols: number;
  with_token: number;
  base_rate: number;
  /** Out-of-fold AUC: how often a token protocol out-scores a pre-token one it was never fitted on. */
  auc: number;
  /** Out-of-fold Brier score, and the base-rate Brier it has to beat. */
  brier: number;
  brier_base: number;
  folds: number;
}

/** The fitted odds model: per-slug launch odds for the whole snapshot, plus its held-out record. */
export interface LaunchOdds {
  bySlug: Map<string, number>;
  validation: OddsValidation;
}

/**
 * Fit the odds model on the whole snapshot and validate it out-of-fold. The validation refits
 * five times, each time holding one fold of protocols back, so the printed AUC and Brier describe
 * protocols the predicting model never saw — the same discipline the board's ranking claims.
 */
export function launchOdds(snapshot: SnapshotData): LaunchOdds {
  const protocols = snapshot.protocols;
  const labels = protocols.map((p) => (recordsNoToken(p) ? 0 : 1));
  const baseRate = protocols.length === 0 ? 0 : labels.reduce((a, b) => a + b, 0) / protocols.length;

  const outOfFold = new Array<number>(protocols.length).fill(baseRate);
  for (let fold = 0; fold < ODDS.folds; fold++) {
    const train = protocols.filter((p) => foldOf(p.slug) !== fold);
    const rates = categoryRates(train);
    const tvls = categoryTvlOf(train);
    const weights = fitLogistic(
      train.map((p) => features(p, snapshot.as_of, rates, tvls)),
      train.map((p) => (recordsNoToken(p) ? 0 : 1)),
    );
    protocols.forEach((p, i) => {
      if (foldOf(p.slug) === fold) outOfFold[i] = predict(weights, features(p, snapshot.as_of, rates, tvls));
    });
  }
  let wins = 0;
  let pairs = 0;
  let brier = 0;
  let brierBase = 0;
  for (let i = 0; i < protocols.length; i++) {
    brier += (outOfFold[i]! - labels[i]!) ** 2;
    brierBase += (baseRate - labels[i]!) ** 2;
    if (labels[i] !== 1) continue;
    for (let j = 0; j < protocols.length; j++) {
      if (labels[j] !== 0) continue;
      pairs++;
      wins += outOfFold[i]! > outOfFold[j]! ? 1 : outOfFold[i]! === outOfFold[j]! ? 0.5 : 0;
    }
  }
  const validation: OddsValidation = {
    protocols: protocols.length,
    with_token: labels.reduce((a, b) => a + b, 0),
    base_rate: round4(baseRate),
    auc: round4(pairs === 0 ? 0.5 : wins / pairs),
    brier: round4(protocols.length === 0 ? 0 : brier / protocols.length),
    brier_base: round4(protocols.length === 0 ? 0 : brierBase / protocols.length),
    folds: ODDS.folds,
  };

  const rates = categoryRates(protocols);
  const tvls = categoryTvlOf(protocols);
  const weights = fitLogistic(
    protocols.map((p) => features(p, snapshot.as_of, rates, tvls)),
    labels,
  );
  const bySlug = new Map<string, number>();
  for (const p of protocols) bySlug.set(p.slug, round4(predict(weights, features(p, snapshot.as_of, rates, tvls))));
  return { bySlug, validation };
}
