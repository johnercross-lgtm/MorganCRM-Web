import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the module keeps its database: env, else the KINGSTON project folder when mounted, else Application Support. */
export function dataDirectory(env = process.env) {
  if (env.MORGANCRM_AZEROTH_DATA) return env.MORGANCRM_AZEROTH_DATA;
  return join(homedir(), 'Library', 'Application Support', 'MorganCRM', 'AzerothCapital');
}

export const CHARACTER = Object.freeze({
  name: 'Morven', race: 'Undead', class: 'Warlock', spec: 'Affliction',
  market: 'EU Roleplay Horde',
});

export const PROFESSIONS = Object.freeze([
  { id: 'skinning', title: 'Снятие шкур', kind: 'gathering' },
  { id: 'tailoring', title: 'Портняжное дело', kind: 'crafting' },
  { id: 'fishing', title: 'Рыбная ловля', kind: 'gathering' },
  { id: 'cooking', title: 'Кулинария', kind: 'crafting' },
]);

/**
 * Settings the user can change. Everything here is a rule, never a market number.
 * `house` is the PRELIMINARY auction house id of EU Roleplay Horde (120): see stage 1 report, section 3.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  region: 'eu',
  house: 120,
  houseVerified: false,
  ttlDays: 30,                 // conservative retention of ALL market data, derived aggregates included
  staleAfterMinutes: 150,      // older than this: live signals are switched off
  agingAfterMinutes: 90,
  ahFeeBps: 500,               // 5 % auction cut (faction house); community research, to be confirmed in game
  depositBps: 6000,            // 60 % of vendor price per 24 h posting, refunded on sale; community research, unconfirmed
  minSold24: 20,               // units sold in 24 h (estimate) below which an item is "illiquid"
  minListed: 10,
  highLiquiditySold24: 200,
  maxVolumeShareBps: 1000,     // never plan to sell more than 10 % of the estimated daily volume
  horizonDays: 1,
  lowOutlierBps: 5000,         // ask below 50 % of the median: a lone cheap lot, not a price
  highOutlierBps: 20000,       // ask above 200 % of the median
  historyDays: 14,
  minHistoryDays: 5,
  undervaluedBps: 2000,        // at least 20 % below the historical median
  resaleBps: 1500,             // at least 15 % below the current median
  minCheapUnits: 3,            // fewer cheap units in the order book than this is not an opportunity
  maxCandidates: 40,
  sources: { tkgg: true, umbral: true, foreverAh: true },
});

export const TKGG = 'https://auctionhouse.tk.gg';
export const UMBRAL = 'https://umbralmarket.com/api/forever/v1';
export const FOREVER_AH = 'https://forever-ah.com';
export const USER_AGENT = 'MorganCRM-AzerothCapital/0.1 (personal, local, read-only)';

export function tkggKey(settings) {
  return `${settings.region}-2-${settings.house}`;
}

export const hasDirectory = (path) => existsSync(path);
