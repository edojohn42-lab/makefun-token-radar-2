// Farm plans: what a reader should actually do about one protocol before it launches a token.
//
// A plan is six steps. The first sets up a wallet funded for the protocol's main chain, the middle
// steps are the category's real activity (provide liquidity, supply and borrow, stake, bridge, buy
// cover), the fourth fixes a weekly cadence, the fifth holds the position across a window sized from
// the protocol's age, and the last reads the protocol's own seven-day TVL move for timing before it
// talks about claiming anything. Every step carries its cost and its time as separate fields, and
// every figure in them comes from the protocol's own record: the chain names the fee, the TVL names
// the sensible capital, the age names the hold, the seven-day change names the caution. No protocol
// is named in this file; the same generator writes every plan, and the category decides its shape.

import type { ProtocolRecord } from './model.ts';

/** One farm step: the action, what it costs, how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as the board's flat string: the action, then its budget and its horizon in brackets. */
export function renderFarmStep(step: FarmStep): string {
  return `${step.text} [budget: ${step.cost}; horizon: ${step.time}]`;
}

/** Estimated fee for one ordinary transaction on a chain, in dollars; the chains the snapshot names most, priced once. */
const CHAIN_FEE_USD: Record<string, number> = {
  Ethereum: 6.5,
  Bitcoin: 1.8,
  Tron: 1.1,
  Binance: 0.3,
  Avalanche: 0.3,
  Arbitrum: 0.25,
  Optimism: 0.2,
  Cardano: 0.2,
  Scroll: 0.15,
  Linea: 0.12,
  'zkSync Era': 0.12,
  Base: 0.07,
  Mantle: 0.06,
  Berachain: 0.05,
  TON: 0.05,
  Unichain: 0.05,
  'Hyperliquid L1': 0.02,
  Monad: 0.02,
  Plasma: 0.02,
  Solana: 0.02,
  Polygon: 0.02,
  Litecoin: 0.02,
  Sonic: 0.01,
  Sui: 0.01,
  Aptos: 0.01,
  Near: 0.01,
  Sei: 0.01,
  Ripple: 0.01,
  Stellar: 0.01,
};

/** The fee assumption for a chain the table does not price. */
const DEFAULT_FEE_USD = 0.85;

/** A dollar figure with cents where cents matter and separators where thousands do. */
function usd(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  const whole = Math.floor(rounded);
  const cents = Math.round((rounded - whole) * 100);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return cents > 0 ? `$${grouped}.${String(cents).padStart(2, '0')}` : `$${grouped}`;
}

/** The chain most of a protocol's activity sits on: the first it names, priced by the fee table. */
function mainChain(p: ProtocolRecord): { name: string; fee: number } {
  const name = p.chains.length > 0 ? p.chains[0]! : 'its main network';
  return { name, fee: CHAIN_FEE_USD[name] ?? DEFAULT_FEE_USD };
}

/** The capital a farm position in this protocol sensibly carries, read off its TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 1000;
  if (tvl >= 250_000_000) return 500;
  if (tvl >= 50_000_000) return 250;
  if (tvl >= 10_000_000) return 150;
  return 100;
}

/** How long a position must be held to count: younger protocols get the longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age >= 1095) return 30;
  if (age >= 540) return 45;
  if (age >= 180) return 60;
  return 90;
}

/** The activity family a category farms through. */
type Family =
  | 'dex' | 'derivatives' | 'lending' | 'cdp' | 'staking' | 'restaking' | 'bridge'
  | 'yield' | 'allocator' | 'basis' | 'prediction' | 'insurance' | 'payments'
  | 'chain' | 'asset' | 'generic';

const FAMILY_BY_CATEGORY: Record<string, Family> = {
  Dexs: 'dex',
  Derivatives: 'derivatives',
  Options: 'derivatives',
  'Options Vault': 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  Lending: 'lending',
  'Uncollateralized Lending': 'lending',
  CDP: 'cdp',
  'CDP Manager': 'cdp',
  'Liquid Staking': 'staking',
  'Staking Pool': 'staking',
  'Liquid Restaking': 'restaking',
  Restaking: 'restaking',
  'Restaked BTC': 'restaking',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  Farm: 'yield',
  'Leveraged Farming': 'yield',
  'Liquidity Manager': 'yield',
  RWA: 'allocator',
  Indexes: 'allocator',
  'Onchain Capital Allocator': 'allocator',
  'Risk Curators': 'allocator',
  'Collateral Management': 'allocator',
  'Collateral Markets': 'allocator',
  'Basis Trading': 'basis',
  'Prediction Market': 'prediction',
  Insurance: 'insurance',
  Payments: 'payments',
  'Crypto Card Issuer': 'payments',
  Chain: 'chain',
  'Dual-Token Stablecoin': 'asset',
  'Stablecoin Wrapper': 'asset',
  'Anchor BTC': 'asset',
  'Decentralized BTC': 'asset',
};

function familyOf(category: string | null): Family {
  if (category === null) return 'generic';
  return FAMILY_BY_CATEGORY[category] ?? 'generic';
}

/** The two working steps of a plan: the position opened, then the position deepened. Family wording, protocol figures. */
function coreSteps(family: Family, name: string, chain: string, fee: number, capital: number): [FarmStep, FarmStep] {
  const pair = usd(capital / 2);
  const gas2 = usd(fee * 2);
  const gas3 = usd(fee * 3);
  switch (family) {
    case 'dex':
      return [
        { text: `Swap ${pair} of ETH or a stablecoin into the paired asset on ${name} and add both sides to its busiest pool on ${chain}.`, cost: `${usd(capital)} of pool capital plus about ${gas3} in network fees and swap fees`, time: '20 minutes to open' },
        { text: `Route one swap a day through ${name}'s own interface for the first week so the wallet shows as a trader, not only a liquidity provider.`, cost: `about ${usd(fee)} in fees per swap, on ${usd(25)} of volume`, time: '5 minutes a day for 7 days' },
      ];
    case 'derivatives':
      return [
        { text: `Deposit ${usd(capital)} of margin collateral into ${name} on ${chain} and open one small long and one small short so the position starts hedged.`, cost: `${usd(capital)} of margin plus about ${gas2} in network fees; funding settles hourly while positions are open`, time: '25 minutes to open both legs' },
        { text: `Trade a little size each week on ${name} — open, adjust and close one position — so the account reads as a user of the venue, not a deposit left idle.`, cost: `about ${usd(fee * 3)} in fees per weekly round trip`, time: '15 minutes a week' },
      ];
    case 'lending':
      return [
        { text: `Supply ${usd(capital)} of USDC or ETH to ${name} on ${chain} and leave it supplied; do not borrow against it in the first week.`, cost: `${usd(capital)} of supplied capital plus about ${usd(fee)} in network fees`, time: '10 minutes to supply' },
        { text: `From week two, borrow no more than 25% of the supplied value, hold the borrowed asset for a day, then repay in full so the wallet carries a clean borrow-and-repay record.`, cost: `interest on the borrow for one day, usually under ${usd(1)}, plus about ${gas2} in fees`, time: '10 minutes to borrow, 5 minutes to repay' },
      ];
    case 'cdp':
      return [
        { text: `Deposit ${usd(capital)} of collateral into a ${name} vault on ${chain} and mint its stablecoin at no more than a third of the vault's liquidation value.`, cost: `${usd(capital)} of collateral locked plus about ${gas2} in network fees`, time: '15 minutes to open the vault' },
        { text: `Hold the minted stablecoin or park it in ${name}'s own savings rate if it offers one; never let the collateral ratio drift near liquidation.`, cost: `the stability fee accrues on the minted amount, visible on the vault page`, time: '5 minutes a week to check the ratio' },
      ];
    case 'staking':
      return [
        { text: `Stake ${usd(capital)} of the chain's native asset through ${name} on ${chain} and keep the liquid receipt token in the same wallet.`, cost: `${usd(capital)} staked plus about ${usd(fee)} in network fees`, time: '10 minutes to stake' },
        { text: `Put the receipt token to light work — hold it, or lend half of it in a major money market — so the wallet shows both staking and receipt activity.`, cost: `about ${usd(fee)} in fees to move the receipt; the staked principal stays untouched`, time: '10 minutes, once' },
      ];
    case 'restaking':
      return [
        { text: `Stake or deposit ${usd(capital)} of a supported asset into ${name} on ${chain} and keep the restaked position's receipt in the farming wallet.`, cost: `${usd(capital)} deposited plus about ${gas2} in network fees`, time: '15 minutes to deposit' },
        { text: `Delegate or opt into one of ${name}'s services or strategies if it asks, and leave the delegation alone afterwards; churn reads as farming, tenure reads as use.`, cost: `about ${usd(fee)} in fees for the opt-in transaction`, time: '5 minutes, once' },
      ];
    case 'bridge':
      return [
        { text: `Bridge ${usd(capital)} of USDC or ETH from Ethereum to ${chain} through ${name}, then make one real transaction with the bridged funds on the far side.`, cost: `${usd(capital)} moved plus about ${usd(fee + 4)} in source and destination fees`, time: '15 to 40 minutes for the transfer to settle' },
        { text: `Bridge a smaller amount back the other way a week later, so the wallet has volume in both directions rather than a single one-way hop.`, cost: `about ${usd(fee + 4)} in fees on ${usd(Math.round(capital / 4))} moved back`, time: '15 to 40 minutes to settle' },
      ];
    case 'yield':
      return [
        { text: `Deposit ${usd(capital)} into ${name}'s main vault or strategy on ${chain} and keep the vault shares in the farming wallet.`, cost: `${usd(capital)} deposited plus about ${usd(fee)} in network fees`, time: '10 minutes to deposit' },
        { text: `Top the position up by a tenth of its size once a month instead of depositing once and vanishing; a growing balance is the pattern points programs reward.`, cost: `${usd(Math.round(capital / 10))} a month plus about ${usd(fee)} in fees each time`, time: '5 minutes a month' },
      ];
    case 'allocator':
      return [
        { text: `Allocate ${usd(capital)} into a ${name} vault or basket on ${chain} and keep the shares; read the vault's stated strategy before depositing, not after.`, cost: `${usd(capital)} allocated plus about ${usd(fee)} in network fees`, time: '15 minutes including the read' },
        { text: `Split a second, smaller deposit across a different ${name} vault so the wallet is exposed to more than one of its strategies.`, cost: `${usd(Math.round(capital / 2))} plus about ${usd(fee)} in network fees`, time: '10 minutes, once' },
      ];
    case 'basis':
      return [
        { text: `Deposit ${usd(capital)} of stablecoins into ${name} on ${chain}; the protocol runs the hedged basis position, your job is tenure and balance.`, cost: `${usd(capital)} deposited plus about ${usd(fee)} in network fees`, time: '10 minutes to deposit' },
        { text: `Leave the deposit untouched through at least one full funding cycle and check the reported yield monthly rather than compounding daily.`, cost: `no transaction cost while holding; the yield is the protocol's funding income`, time: '5 minutes a month to check' },
      ];
    case 'prediction':
      return [
        { text: `Fund ${usd(capital)} on ${name} and take one position in its most liquid market, sized small enough that being wrong is cheap tuition.`, cost: `${usd(capital)} funded; the position itself risks what you stake on it, from ${usd(10)}`, time: '15 minutes to fund and place' },
        { text: `Trade in and out of one more market each week so the account shows judgement across topics, not a single bet left to expire.`, cost: `the spread on each trade, roughly 1 to 2% of the amount traded`, time: '10 minutes a week' },
      ];
    case 'insurance':
      return [
        { text: `Buy ${usd(capital)} of cover from ${name} on ${chain} against a protocol you actually use, for the shortest term it sells.`, cost: `the cover premium, roughly 2 to 4% of ${usd(capital)} for a typical term, plus about ${usd(fee)} in fees`, time: '15 minutes to buy' },
        { text: `Underwrite a small amount on the other side of ${name} if it takes capital providers, so the wallet appears as both buyer and backer.`, cost: `${usd(Math.round(capital / 2))} supplied as cover capital, withdrawable after its lock`, time: '10 minutes, once' },
      ];
    case 'payments':
      return [
        { text: `Open a ${name} account or card, load ${usd(capital)}, and make it the wallet you pay with for one ordinary purchase a week.`, cost: `${usd(capital)} loaded; purchases are your own spending, not a protocol fee`, time: '20 minutes to set up' },
        { text: `Keep a balance on ${name} between purchases rather than emptying it after each one; balances held are what payment products count.`, cost: `no cost beyond the balance you choose to hold`, time: 'nothing weekly beyond the purchase itself' },
      ];
    case 'chain':
      return [
        { text: `Bridge ${usd(capital)} onto ${chain} and hold part of it in the chain's native asset, since ${name} is the chain itself and its users are the wallets that live there.`, cost: `${usd(capital)} moved plus about ${usd(fee + 4)} in bridge and network fees`, time: '20 minutes to bridge and swap' },
        { text: `Use two or three of the chain's own applications — a swap, a lend, a mint — so the wallet reads as a resident of ${chain}, not a tourist.`, cost: `about ${usd(fee * 3)} in network fees across the applications`, time: '30 minutes across the first week' },
      ];
    case 'asset':
      return [
        { text: `Mint or buy ${usd(capital)} of the asset ${name} issues, on ${chain}, through its own interface where it offers one.`, cost: `${usd(capital)} plus about ${usd(fee)} in network fees`, time: '10 minutes to acquire' },
        { text: `Use the asset once — lend it, pool it or pay with it — rather than only holding it, so the wallet shows circulation as well as balance.`, cost: `about ${usd(fee)} in fees for the use transaction`, time: '10 minutes, once' },
      ];
    default:
      return [
        { text: `Deposit ${usd(capital)} into ${name} on ${chain} through its main product page and keep the position open in the farming wallet.`, cost: `${usd(capital)} deposited plus about ${usd(fee)} in network fees`, time: '15 minutes to deposit' },
        { text: `Make one more genuine use of ${name} — a second deposit, a claim of its rewards, or its governance page if it has one — in the second week.`, cost: `about ${usd(fee)} in network fees`, time: '10 minutes, once' },
      ];
  }
}

/** The weekly-cadence step, in the family's own activity. */
function cadenceStep(family: Family, name: string, fee: number): FarmStep {
  const weekly = usd(fee * 2);
  switch (family) {
    case 'dex':
      return { text: `Keep one swap or one small liquidity top-up going through ${name} every week; volume spread over weeks counts for more than the same volume in a day.`, cost: `about ${weekly} in network fees a week`, time: '10 minutes a week' };
    case 'lending':
      return { text: `Adjust the ${name} position once a week — supply a little more, or repay and re-borrow a small slice — so every weekly snapshot catches the wallet active.`, cost: `about ${weekly} in network fees a week`, time: '10 minutes a week' };
    case 'bridge':
      return { text: `Move a small amount through ${name} every second week, alternating direction, so the wallet's bridge history spans months instead of one afternoon.`, cost: `about ${usd(fee + 4)} in fees per crossing`, time: '20 minutes every second week' };
    case 'staking':
    case 'restaking':
      return { text: `Claim and restake whatever rewards ${name} has accrued once a week; the compounding transactions are cheap proof the position is tended.`, cost: `about ${usd(fee)} in network fees a week`, time: '5 minutes a week' };
    case 'prediction':
      return { text: `Settle or roll one ${name} position every week and take a view on something new; a settled history is the record that matters here.`, cost: `the spread on one trade a week, roughly 1 to 2% of its size`, time: '10 minutes a week' };
    default:
      return { text: `Touch the ${name} position once a week — a small top-up, a reward claim or a rebalance — so the wallet is active in every weekly snapshot the team might take.`, cost: `about ${weekly} in network fees a week`, time: '10 minutes a week' };
  }
}

/** The closing step: what the seven-day move says about timing, and the discipline for any eventual claim. */
function timingStep(name: string, change7d: number | null): FarmStep {
  if (change7d !== null && change7d <= -10) {
    return {
      text: `${name}'s TVL fell ${Math.abs(change7d).toFixed(1)}% in the seven days before the snapshot: open at half size, add the rest only if the next weeks stop sliding, and claim nothing from any page but the protocol's own.`,
      cost: 'half the planned capital at first; never pay a third party to claim',
      time: 'revisit after 14 days before adding',
    };
  }
  if (change7d !== null && change7d >= 10) {
    return {
      text: `${name}'s TVL rose ${change7d.toFixed(1)}% in the seven days before the snapshot, so the crowd is arriving: keep the position, expect any points terms to tighten, and claim only from the protocol's own published page.`,
      cost: 'no extra cost to hold; never pay a third party to claim',
      time: 'check the points or rewards page weekly, 5 minutes',
    };
  }
  return {
    text: `Before exiting ${name}, open its own points or rewards page and screenshot your balance; if a token or claim is ever announced, it will be announced there and nowhere else first.`,
    cost: 'no fee to check, and never pay a third party to claim',
    time: '10 minutes before you withdraw',
  };
}

/**
 * A protocol's farm plan: six steps built from its category, its main chain, its TVL and its age.
 * The plan is a function of the record alone, so the same record always writes the same plan.
 */
export function farmPlan(p: ProtocolRecord, ageDays: number | null): FarmStep[] {
  const { name: chain, fee } = mainChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(ageDays);
  const family = familyOf(p.category);
  const [open, deepen] = coreSteps(family, p.name, chain, fee, capital);
  return [
    {
      text: `Use a fresh wallet for ${p.name} and fund it on ${chain} with the position money plus a gas float, keeping the seed phrase offline and the wallet used for nothing else.`,
      cost: `about ${usd(fee * 12)} of gas float on ${chain}, on top of the position capital below`,
      time: '10 minutes to set up, once',
    },
    open,
    deepen,
    cadenceStep(family, p.name, fee),
    {
      text: `Hold the ${p.name} position for at least ${hold} days without withdrawing, so it is standing in several weekly snapshots rather than flashed in and out.`,
      cost: `the ${usd(capital)} stays deployed for the whole window; that is the real cost of the farm`,
      time: `${hold} days of holding`,
    },
    timingStep(p.name, p.change_7d),
  ];
}
