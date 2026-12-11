// Token Radar model v2 ("peer-multiple radar"): one sealed snapshot in, one ranked board out.
//
// The board ranks pre-token protocols only. It covers every watchlist slug (the floor, never the
// ceiling) plus every other rankable pre-token protocol below the watchlist floor, so the early
// rows the radar exists to find are all on the board, not a sample of them. Protocols whose token
// already trades are never ranked here: they are the peer set the value model is calibrated on,
// and the dashboard shows them apart with the market's own numbers.
//
// Implied value is derived from the snapshot's own figures, in four factors:
//
//   peerMultiple  the median market-cap / TVL of live-token protocols in the same category
//                 (TVL >= $20M, ratio winsorised to [0.001, 5]), shrunk toward the global
//                 live-token median by sample size, w = n / (n + 6) in log space, then clamped
//                 to [0.03, 0.45]. A category with no live peers uses the global median.
//   growthMult    exp(0.30 * tanh(change_7d / 20)): seven-day TVL momentum, damped so one
//                 violent week cannot dominate a year of record. Range about [0.74, 1.35].
//   maturityMult  0.72 + 0.28 * (1 - exp(-age_days / 540)): how long the protocol has run with
//                 no token on record, saturating; an unknown age counts as 365 days.
//   breadthMult   1 + 0.03 * log2(1 + chain count), capped at 1.12: distribution surface.
//
//   implied_value_usd = round(tvl_usd * peerMultiple * growthMult * maturityMult * breadthMult)
//
// No protocol name is ever special-cased: the same function scores every row, and the dashboard
// recomputes each row from these inputs and checks it against board.json.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'peer-radar-2';

export const MODEL = {
  peer_min_tvl_usd: 20_000_000,
  peer_shrink_k: 6,
  multiple_floor: 0.03,
  multiple_cap: 0.45,
  growth_weight: 0.3,
  growth_scale_pct: 20,
  maturity_floor: 0.72,
  maturity_range: 0.28,
  maturity_tau_days: 540,
  unknown_age_days: 365,
  breadth_weight: 0.03,
  breadth_cap: 1.12,
};

export interface FarmStep { text: string; cost: string; time: string }

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  tier: string;
  confidence: number;
  model: {
    peer_multiple: number;
    peer_median_raw: number | null;
    peer_count: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
  };
  farm_steps: string[];
}

export interface RadarRow extends Omit<BoardRow, 'farm_steps' | 'model'> {
  peer_multiple: number;
  peer_median_raw: number | null;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null; mcap_tvl: number | null;
}

export interface RadarData {
  as_of: string; source: string; floor_usd: number;
  model: typeof MODEL; model_version: string;
  watchlist_size: number; board_size: number; early_size: number; live_size: number;
  peer_count: number; global_peer_median: number;
  category_multiples: { category: string; peers: number; median: number; multiple: number }[];
  rows: RadarRow[]; live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) { super(message); this.name = 'SnapshotError'; }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const median = (xs: number[]): number => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length % 2 ? a[a.length >> 1]! : (a[a.length / 2 - 1]! + a[a.length / 2]!) / 2;
};

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Rankable: records no token, is not an exchange, and is not a versioned pool of another protocol. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** Peer calibration from the snapshot's live-token protocols: category medians shrunk to the global. */
export function peerMultiples(snapshot: Snapshot) {
  const peers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.peer_min_tvl_usd && p.category !== 'CEX',
  );
  const ratio = (p: SnapshotProtocol) => clamp(p.mcap_usd! / p.tvl_usd, 0.001, 5);
  const global = peers.length ? median(peers.map(ratio)) : 0.1;
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const c = p.category ?? 'Other';
    byCategory.set(c, [...(byCategory.get(c) ?? []), ratio(p)]);
  }
  const table = new Map<string, { peers: number; median: number; multiple: number }>();
  for (const [category, xs] of byCategory) {
    const med = median(xs);
    const w = xs.length / (xs.length + MODEL.peer_shrink_k);
    const multiple = clamp(Math.exp(w * Math.log(med) + (1 - w) * Math.log(global)), MODEL.multiple_floor, MODEL.multiple_cap);
    table.set(category, { peers: xs.length, median: med, multiple });
  }
  return { peerCount: peers.length, global, table };
}

export function score(p: SnapshotProtocol, asOf: string, peers: ReturnType<typeof peerMultiples>) {
  const age = ageDays(asOf, p.listed_at);
  const peer = peers.table.get(p.category ?? 'Other');
  const peerMultiple = peer ? peer.multiple : clamp(peers.global, MODEL.multiple_floor, MODEL.multiple_cap);
  const growthMult = Math.exp(MODEL.growth_weight * Math.tanh((p.change_7d ?? 0) / MODEL.growth_scale_pct));
  const maturityMult = MODEL.maturity_floor + MODEL.maturity_range * (1 - Math.exp(-(age ?? MODEL.unknown_age_days) / MODEL.maturity_tau_days));
  const breadthMult = Math.min(MODEL.breadth_cap, 1 + MODEL.breadth_weight * Math.log2(1 + p.chains.length));
  const implied = Math.max(1, Math.round(p.tvl_usd * peerMultiple * growthMult * maturityMult * breadthMult));
  // Evidence confidence: how much of the record the model could actually see, 0..100.
  const confidence =
    (age !== null ? 25 : 0) + (p.change_7d !== null ? 25 : 0) + (p.category !== null ? 20 : 0) +
    (p.chains.length >= 3 ? 15 : p.chains.length >= 1 ? 8 : 0) +
    (p.tvl_usd >= 50_000_000 ? 15 : p.tvl_usd >= 10_000_000 ? 8 : 4);
  return { age, peer, peerMultiple, growthMult, maturityMult, breadthMult, implied, confidence };
}

const tierFor = (rank: number) => (rank <= 10 ? 'S' : rank <= 40 ? 'A' : rank <= 110 ? 'B' : 'C');

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const peers = peerMultiples(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p) chosen.set(slug, p); // the watchlist is the floor: coverage is never gambled
  }
  // The early radar: every rankable pre-token protocol below the floor, not a TVL sample.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot.as_of, peers) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug, name: p.name, category: p.category, chains: p.chains,
    tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
    token_status: 'pre-token' as const,
    watchlist: watch.has(p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    tier: tierFor(i + 1),
    confidence: s.confidence,
    model: {
      peer_multiple: s.peerMultiple,
      peer_median_raw: s.peer ? s.peer.median : null,
      peer_count: s.peer ? s.peer.peers : 0,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      breadth_multiplier: s.breadthMult,
    },
    farm_steps: farmSteps(p, s.age).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  const s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  return s.length > 600 ? `${s.slice(0, 596)}...` : s;
}

// --- Farm plans: derived from category, chains, TVL, age and momentum; no name is special-cased. ---

/** Gas class by chain: what one transaction roughly costs there, for budgeting a plan. */
const LOW_GAS = new Set(['Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Binance', 'Avalanche', 'Berachain', 'Unichain', 'Monad', 'Hyperliquid L1', 'Plasma', 'Sonic', 'Sei', 'Tron', 'Stellar', 'Flare', 'Ink', 'Robinhood Chain', 'Pharos', 'Bittensor']);
const HIGH_GAS = new Set(['Ethereum', 'Bitcoin']);
function gasOf(chain: string): { label: string; perTx: number } {
  if (LOW_GAS.has(chain)) return { label: 'under $1 a transaction', perTx: 1 };
  if (HIGH_GAS.has(chain)) return { label: '$8-25 a transaction at typical gas', perTx: 15 };
  return { label: '$1-5 a transaction', perTx: 3 };
}
/** Farm on the cheapest chain the protocol already runs on, not blindly its first. */
function farmChain(p: SnapshotProtocol): string {
  if (!p.chains.length) return 'its main chain';
  return [...p.chains].sort((a, b) => gasOf(a).perTx - gasOf(b).perTx)[0]!;
}
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1e9) return 250;
  if (p.tvl_usd >= 250e6) return 150;
  if (p.tvl_usd >= 50e6) return 100;
  if (p.tvl_usd >= 10e6) return 60;
  return 40;
}
function holdDaysFor(p: SnapshotProtocol, age: number | null): number {
  let hold = age === null ? 45 : age < 180 ? 75 : age < 365 ? 60 : 45;
  if ((p.change_7d ?? 0) > 10) hold += 30; // momentum: stay through more snapshot windows
  return hold;
}

/** The category's main qualifying action and its second, distinct action. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): [string, string] {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  const micro = Math.max(10, Math.round(capital / 5));
  if (c.includes('curator') || c.includes('allocator'))
    return [`Deposit $${capital} of USDC into ${n}'s largest vault on ${chain} and keep the vault shares in the wallet.`,
            `Add a second $${micro} deposit into a different ${n} vault or strategy so the wallet shows breadth, not one position.`];
  if (c.includes('lend') || c.includes('collateral'))
    return [`Supply $${capital} of USDC to ${n} on ${chain} and leave it earning; do not withdraw between snapshots.`,
            `Borrow about $${micro} against the supply for at least a week, then repay, so both sides of the market see the wallet.`];
  if (c.includes('cdp') || c.includes('stable'))
    return [`Open a position on ${n} on ${chain} with $${capital} of collateral and mint or hold its stable asset.`,
            `Swap $${micro} of the minted asset in ${n}'s own pools and hold the remainder instead of selling it all.`];
  if (c.includes('dex'))
    return [`Provide $${capital} of liquidity to ${n}'s deepest pool on ${chain}, split across the pair's two assets.`,
            `Make two $${micro} swaps through ${n} on different days so the wallet is a trader as well as an LP.`];
  if (c.includes('yield') || c.includes('basis') || c.includes('leveraged'))
    return [`Deposit $${capital} into ${n}'s main yield strategy on ${chain} and keep the receipt token.`,
            `Compound or re-deposit the first $${micro} of yield instead of claiming it out, deepening the position.`];
  if (c.includes('rwa'))
    return [`Mint or buy $${capital} of ${n}'s yield asset on ${chain} and hold it in the farming wallet.`,
            `Add $${micro} a week later; RWA allowlists and points usually reward holding duration over size.`];
  if (c.includes('perpetual') || c.includes('derivative'))
    return [`Deposit $${capital} of USDC as margin on ${n} and open one small, hedged position you can hold safely.`,
            `Trade about $${micro * 4} of notional volume across three separate days; volume, not one big trade, is what gets counted.`];
  if (c.includes('prediction'))
    return [`Fund the wallet with $${capital} and take positions in two different ${n} markets, sized to hold to resolution.`,
            `Add a $${micro} position in a third market a week later so activity spans more than one snapshot.`];
  if (c.includes('staking') || c.includes('restak'))
    return [`Stake $${capital} of the chain's staking asset through ${n} on ${chain} and keep the liquid receipt.`,
            `Use $${micro} of the receipt in one partner protocol ${n} lists, if it names any; composability is usually scored.`];
  if (c.includes('bridge'))
    return [`Bridge $${capital} of USDC through ${n} to ${chain} and use the bridged funds in an app there.`,
            `Bridge $${micro} back a week later; round trips on separate days read as real usage, not one hop.`];
  if (c.includes('insurance'))
    return [`Buy $${capital} of cover from ${n} on ${chain} for a position you actually hold, and keep the policy.`,
            `Renew or extend the policy once for about $${micro} so coverage spans two snapshot windows.`];
  if (c.includes('privacy'))
    return [`Shield $${capital} through ${n} on ${chain} and make one private transfer to a second wallet you control.`,
            `Unshield $${micro} a week later, leaving the rest shielded; duration inside the pool is the signal.`];
  if (c.includes('launchpad') || c.includes('indexes'))
    return [`Commit $${capital} through ${n} on ${chain} to its current offering or index product and hold the allocation.`,
            `Join the next $${micro} offering or rebalance when it opens, so the wallet appears in two rounds.`];
  return [`Deposit $${capital} of USDC into ${n} on ${chain} through its own app and keep the position open.`,
          `Make a second, different $${micro} action in the app a week later (swap, stake or vote, whichever it offers).`];
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = farmChain(p);
  const gas = gasOf(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(p, age);
  const weeks = Math.ceil(hold / 7);
  const [main, second] = actionsFor(p, capital, chain);
  const shrinking = (p.change_7d ?? 0) < -15;
  const weeklyGas = gas.perTx * weeks;
  return [
    { text: `Use a fresh wallet on ${chain} (the cheapest chain ${p.name} runs on, ${gas.label}); fund it with the $${capital} position plus a gas buffer, and verify every contract address from the protocol's official docs before signing.`,
      cost: `$${capital + gas.perTx * 4} funded, seed phrase kept offline`, time: '10 minutes' },
    { text: main, cost: `$${capital} of capital plus about $${gas.perTx} of gas`, time: '15 minutes to set up' },
    { text: second, cost: `about $${Math.max(10, Math.round(capital / 5))} more capital and $${gas.perTx} of gas`, time: '10 minutes, a few days after step 2' },
    { text: `Stay active for ${hold} days: one qualifying action a week for ${weeks} weeks (top up $10, swap, vote or compound), each on a different day, so the wallet survives any single-snapshot filter.`,
      cost: `about $${weeklyGas} of gas in total on ${chain}`, time: '10 minutes a week' },
    { text: `Check ${p.name}'s own site and docs for a points, rewards or eligibility page; register the wallet there if one exists, and screenshot balances monthly. Never pay a fee to claim anything.`,
      cost: 'nothing to check or register', time: '10 minutes, then 5 minutes a month' },
    { text: shrinking
        ? `TVL fell ${Math.abs(p.change_7d!).toFixed(1)}% in seven days, so review weekly: if it falls another 20% or withdrawals slow, exit to USDC and keep the gas reserve for the exit transaction.`
        : `Review monthly: if TVL falls more than 25% from here or withdrawals slow, exit to USDC; keep enough gas in the wallet for one exit transaction at all times.`,
      cost: `about $${gas.perTx} of gas if you exit`, time: '5 minutes a week' },
    { text: `Log the wallet, dates, amounts and transaction hashes; after ${hold} days keep one small transaction a month until any token announcement, then claim only from links the protocol itself publishes. Total budget about $${capital + Math.max(10, Math.round(capital / 5)) + weeklyGas + gas.perTx * 3}.`,
      cost: 'nothing but the log', time: '5 minutes, then 5 minutes a month' },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 40)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? p.mcap_usd / p.tvl_usd : null,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const peers = peerMultiples(snapshot);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model: MODEL, model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    peer_count: peers.peerCount,
    global_peer_median: peers.global,
    category_multiples: [...peers.table.entries()]
      .map(([category, v]) => ({ category, peers: v.peers, median: v.median, multiple: v.multiple }))
      .sort((a, b) => b.peers - a.peers),
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at,
      token_status: r.token_status, watchlist: r.watchlist, age_days: r.age_days,
      implied_value_usd: r.implied_value_usd, tier: r.tier, confidence: r.confidence,
      peer_multiple: r.model.peer_multiple, peer_median_raw: r.model.peer_median_raw,
      peer_count: r.model.peer_count, growth_multiplier: r.model.growth_multiplier,
      maturity_multiplier: r.model.maturity_multiplier, breadth_multiplier: r.model.breadth_multiplier,
    })),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share the same implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
