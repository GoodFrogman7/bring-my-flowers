import { BusinessDb } from './db';
import logger from '../utils/logger';

/**
 * The flower-assignment engine: the decision the owner makes by hand for each
 * delivery-sheet row every morning. Rules, in priority order:
 *
 *   1. Restrictions are absolute (allergies) and never relaxed.
 *   2. Deliveries alternate seasonal and premium weeks (the pack card's rule).
 *      The week's class comes from the customer's last logged delivery.
 *   3. Never repeat a flower from the customer's last 5 deliveries, relaxed to
 *      the last 2 if that leaves no candidate.
 *   4. Among valid candidates pick the cheapest per stem. Gerbera sells at rose
 *      value but costs less, so it wins.
 *
 * Packs without a recipe (Corporate, Customized, and Delight/Bloom/… until the
 * owner supplies counts) stay manual and are reported, never guessed.
 */

export interface FlowerRow {
  name: string;
  class: 'SEASONAL' | 'PREMIUM';
  sticks_per_bunch: number;
  cost_per_bunch: number;
  wastage: number;
}

export interface AssignedItem {
  flower: string;
  sticks: number;
}

export interface Assignment {
  items: AssignedItem[];
  weekClass: 'SEASONAL' | 'PREMIUM';
  /** Present when the row was left manual, with the reason. */
  manualReason?: string;
}

interface PremiumGroup {
  flowers: string[];
  stems: number;
}

interface PremiumSpec {
  mode: 'pick_one' | 'combine';
  groups: PremiumGroup[];
}

export interface PackRecipe {
  packageName: string;
  seasonalStems: number;
  premium: PremiumSpec;
}

/**
 * Free-text spellings of each flower, as they appear in logs and restriction
 * notes ("Car" for Carnation, "Rajni ( 14 Inch )" for Rajni). Matched as
 * substrings of a space-padded, lowercased string, so 'car ' doesn't hit "carnation".
 */
const ALIASES: Record<string, string[]> = {
  'Rajni': ['rajni', 'rajnigandha', 'tuberose'],
  'Rose': ['rose', 'roses'],
  'Carnation': ['carnation', 'car '],
  'Glad': ['glad', 'gladioli', 'gladiolus'],
  'Guldawari': ['guldawari', 'guldavari', 'chrysanthemum'],
  'Gerbera': ['gerbera', 'jerbera'],
  'Alstroemeria': ['alstroemeria', 'alstro'],
  'B Daisy': ['b daisy', 'button daisy', 'b.daisy'],
  'Spray Daisy': ['spray daisy', 'spray daisies'],
  'Sunflower': ['sunflower', 'sunflowers'],
  'Orchid': ['orchid', 'orchids'],
  'Asiatic': ['asiatic'],
  'Oriental': ['oriental'],
  'BOP': ['bop', 'bird of paradise'],
  'Eustoma': ['eustoma'],
  'Anthurium': ['anthurium'],
  'Heliconia': ['heliconia'],
  'Lily': ['lily', 'lilies', 'lili']
};

/** Which canonical flowers does this free-text mention? */
export function matchFlowers(text: string): Set<string> {
  const lower = ` ${text.toLowerCase()} `;
  const matched = new Set<string>();
  for (const [canonical, aliases] of Object.entries(ALIASES)) {
    if (!aliases.some(alias => lower.includes(alias))) continue;
    matched.add(canonical);
    // "Lily" restrictions block both lily types.
    if (canonical === 'Lily') {
      matched.add('Asiatic');
      matched.add('Oriental');
    }
  }
  return matched;
}

export function loadRecipes(db: BusinessDb): Map<string, PackRecipe> {
  const rows = db.prepare(`SELECT package_name, seasonal_stems, premium_spec FROM pack_recipes`).all() as
    Array<{ package_name: string; seasonal_stems: number; premium_spec: string }>;
  const recipes = new Map<string, PackRecipe>();
  for (const row of rows) {
    let premium: PremiumSpec;
    try {
      premium = JSON.parse(row.premium_spec) as PremiumSpec;
    } catch (error) {
      logger.warn({ error, package: row.package_name }, 'Bad premium_spec JSON; recipe skipped');
      continue;
    }
    recipes.set(row.package_name, { packageName: row.package_name, seasonalStems: row.seasonal_stems, premium });
  }
  return recipes;
}

export function loadFlowers(db: BusinessDb): FlowerRow[] {
  return db.prepare(`SELECT name, class, sticks_per_bunch, cost_per_bunch, wastage FROM flowers`).all() as FlowerRow[];
}

/** Infinity when there is no stick count, so such a flower is never preferred. */
function costPerStem(flower: FlowerRow): number {
  return flower.sticks_per_bunch > 0 ? flower.cost_per_bunch / flower.sticks_per_bunch : Infinity;
}

/** The first flower with the lowest cost per stem; list order breaks ties. */
function cheapest(flowers: FlowerRow[]): FlowerRow {
  return flowers.reduce((best, flower) => (costPerStem(flower) < costPerStem(best) ? flower : best));
}

export interface AssignmentContext {
  packageName: string;
  restrictions: string;       // free text, "GULDAWARI n BOP"
  /** Last-5 flowers strings, oldest → newest (DelSheetRow.preFlowers). */
  preFlowers: string[];
}

export function assignFlowers(
  context: AssignmentContext,
  recipes: Map<string, PackRecipe>,
  flowers: FlowerRow[]
): Assignment {
  const packName = context.packageName.trim();
  const recipe = recipes.get(packName.toLowerCase());
  if (!recipe) {
    return { items: [], weekClass: 'SEASONAL', manualReason: `no recipe for "${packName || '?'}"` };
  }

  const restricted = matchFlowers(context.restrictions);
  const unclear = context.restrictions.split(/\s+n\s+|\/\/|,|&/i).some(part =>
    part.trim() && (!matchFlowers(part).size || /[()]/.test(part)));
  if (unclear) return { items: [], weekClass: 'SEASONAL', manualReason: 'owner must check the flower restriction' };
  const recentAll = context.preFlowers.map(matchFlowers);
  const lastDelivery = recentAll[recentAll.length - 1] ?? new Set<string>();
  const premiumNames = new Set(flowers.filter(flower => flower.class === 'PREMIUM').map(flower => flower.name));

  // Alternate weeks: a premium last delivery makes this week seasonal. No history defaults to seasonal.
  const lastWasPremium = [...lastDelivery].some(name => premiumNames.has(name));
  const weekClass = recentAll.length > 0 && !lastWasPremium ? 'PREMIUM' : 'SEASONAL';

  const recentUnion = new Set(recentAll.flatMap(set => [...set]));
  const recentLast2 = new Set(recentAll.slice(-2).flatMap(set => [...set]));

  const usable = (flower: FlowerRow, avoid: Set<string>) =>
    flower.cost_per_bunch > 0 && !restricted.has(flower.name) && !avoid.has(flower.name);

  // Avoid all of the last 5 first; relax to the last 2 before giving up.
  const pickCheapest = (candidates: FlowerRow[]): FlowerRow | undefined => {
    for (const avoid of [recentUnion, recentLast2]) {
      const valid = candidates.filter(flower => usable(flower, avoid));
      if (valid.length > 0) return cheapest(valid);
    }
    return undefined;
  };

  if (weekClass === 'SEASONAL') {
    const choice = pickCheapest(flowers.filter(flower => flower.class === 'SEASONAL'));
    if (!choice) return { items: [], weekClass, manualReason: 'no seasonal candidate clears restrictions/history' };
    return { items: [{ flower: choice.name, sticks: recipe.seasonalStems }], weekClass };
  }

  const groupChoices: Array<{ item: AssignedItem; stemCost: number }> = [];
  for (const group of recipe.premium.groups) {
    const candidates = flowers.filter(flower => flower.class === 'PREMIUM' && group.flowers.includes(flower.name));
    const choice = pickCheapest(candidates);
    if (choice) {
      groupChoices.push({
        item: { flower: choice.name, sticks: group.stems },
        stemCost: costPerStem(choice) * group.stems
      });
    } else if (recipe.premium.mode === 'combine') {
      return { items: [], weekClass, manualReason: `premium group [${group.flowers.join('/')}] has no valid candidate` };
    }
  }

  if (groupChoices.length === 0) {
    return { items: [], weekClass, manualReason: 'no premium candidate clears restrictions/history' };
  }

  if (recipe.premium.mode === 'pick_one') {
    // The card's "OR": one group only, so take the cheapest arrangement.
    const [cheapestChoice] = groupChoices.sort((a, b) => a.stemCost - b.stemCost);
    return { items: [cheapestChoice.item], weekClass };
  }

  // Combine uses every group, but the sheet only has three Flower columns.
  if (groupChoices.length > 3) {
    return { items: [], weekClass, manualReason: 'premium combo needs more than 3 flower lines' };
  }
  return { items: groupChoices.map(choice => choice.item), weekClass };
}

export interface ProcurementLine {
  flower: string;
  sticksNeeded: number;
  /** Sticks inflated by the wastage factor, rounded up to whole bunches. */
  bunchesToBuy: number;
  estimatedCost: number;
}

/** The owner's Sheet2 "TO BUY" math over the auto-assigned rows. */
export function buildProcurement(assignments: AssignedItem[][], flowers: FlowerRow[]): ProcurementLine[] {
  const byName = new Map(flowers.map(flower => [flower.name, flower]));
  const sticksByFlower = new Map<string, number>();
  for (const items of assignments) {
    for (const item of items) {
      sticksByFlower.set(item.flower, (sticksByFlower.get(item.flower) ?? 0) + item.sticks);
    }
  }
  return [...sticksByFlower]
    .map(([name, sticks]) => {
      const flower = byName.get(name);
      const perBunch = flower?.sticks_per_bunch || 10;
      const bunches = Math.ceil((sticks * (1 + (flower?.wastage ?? 0.1))) / perBunch);
      return {
        flower: name,
        sticksNeeded: sticks,
        bunchesToBuy: bunches,
        estimatedCost: Math.round(bunches * (flower?.cost_per_bunch ?? 0))
      };
    })
    .sort((a, b) => b.estimatedCost - a.estimatedCost);
}
