import {
  CraftingRecipeDef,
  ItemDef,
  LocalizedText,
  RulesetBundle,
} from '../types/ruleset.types';
import {
  ActionErrorCode,
  InventoryDiffEntry,
  InventoryState,
  ResolutionTrace,
  RpgEvent,
} from '../runtime/events';

export interface CraftConsumptionItem {
  itemId: string;
  itemName: LocalizedText;
  quantity: number;
  units: number;
}

export interface CraftPreview {
  ok: boolean;
  errorCode?: ActionErrorCode;
  message?: string;
  messageLocalized?: LocalizedText;
  recipe?: CraftingRecipeDef;
  unitCost: number;
  availableUnits: number;
  goldFee: number;
  consumptions: CraftConsumptionItem[];
}

export interface CraftExecutionResult {
  ok: boolean;
  errorCode?: ActionErrorCode;
  message?: string;
  messageLocalized?: LocalizedText;
  preview: CraftPreview;
  nextInventory?: InventoryState;
  events: RpgEvent[];
  trace?: ResolutionTrace;
}

export function getCraftableCandidates(
  bundle: RulesetBundle,
  inventory: InventoryState,
  materialOrder?: string[]
): Array<{ item: ItemDef; ownedQty: number; maxPackets: number; consumesQty: number; givesUnits: number }> {
  const locked = new Set(inventory.lockedItemIds ?? []);
  const orderMap = new Map<string, number>();
  if (materialOrder) {
    materialOrder.forEach((id, idx) => orderMap.set(id, idx));
  }

  const candidates = bundle.items
    .filter((item) => item.craftUnitValue && item.craftUnitValue.consumesQty > 0 && item.craftUnitValue.givesUnits > 0)
    .filter((item) => !locked.has(item.id))
    .map((item) => {
      const ownedQty = Math.max(0, inventory.quantities[item.id] ?? 0);
      const { consumesQty, givesUnits } = item.craftUnitValue!;
      const maxPackets = Math.floor(ownedQty / consumesQty);
      return { item, ownedQty, maxPackets, consumesQty, givesUnits };
    })
    .filter((c) => c.maxPackets > 0);

  candidates.sort((a, b) => {
    const idxA = orderMap.has(a.item.id) ? orderMap.get(a.item.id)! : Number.MAX_SAFE_INTEGER;
    const idxB = orderMap.has(b.item.id) ? orderMap.get(b.item.id)! : Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) return idxA - idxB;
    return 0;
  });

  return candidates;
}

function findExactUnitPlan(
  candidates: ReturnType<typeof getCraftableCandidates>,
  targetUnits: number
): number[] | null {
  const counts = new Array<number>(candidates.length).fill(0);

  const dfs = (idx: number, remaining: number): boolean => {
    if (remaining === 0) return true;
    if (idx >= candidates.length || remaining < 0) return false;
    const cand = candidates[idx];
    const maxTake = Math.min(cand.maxPackets, Math.floor(remaining / cand.givesUnits));
    for (let take = maxTake; take >= 0; take--) {
      counts[idx] = take;
      if (dfs(idx + 1, remaining - take * cand.givesUnits)) {
        return true;
      }
    }
    counts[idx] = 0;
    return false;
  };

  return dfs(0, targetUnits) ? counts : null;
}

export function previewCraft(req: {
  bundle: RulesetBundle;
  inventory: InventoryState;
  recipeId: string;
  materialOrder?: string[];
  goldFeeOverride?: number;
}): CraftPreview {
  const recipe = (req.bundle.craftRecipes ?? []).find((r) => r.id === req.recipeId);
  if (!recipe) {
    return {
      ok: false,
      errorCode: 'CRAFT_RECIPE_NOT_FOUND',
      message: `Craft recipe "${req.recipeId}" not found.`,
      messageLocalized: {
        en: `Craft recipe "${req.recipeId}" not found.`,
        hu: `Ismeretlen craft recept: "${req.recipeId}".`,
      },
      unitCost: 0,
      availableUnits: 0,
      goldFee: 0,
      consumptions: [],
    };
  }

  const goldFee = req.goldFeeOverride ?? recipe.goldFee ?? 0;

  if (!req.inventory.workshopAvailable) {
    return {
      ok: false,
      errorCode: 'WORKSHOP_UNAVAILABLE',
      message: 'Crafting requires an available workshop.',
      messageLocalized: {
        en: 'Crafting requires an available workshop.',
        hu: 'Nincs elérhető műhely a komponens készítéséhez.',
      },
      recipe,
      unitCost: recipe.unitCost,
      availableUnits: 0,
      goldFee,
      consumptions: [],
    };
  }

  if (req.inventory.gold < goldFee) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_GOLD',
      message: `Insufficient gold: need ${goldFee}, have ${req.inventory.gold}.`,
      messageLocalized: {
        en: `Insufficient gold: need ${goldFee}, have ${req.inventory.gold}.`,
        hu: `Nincs elég arany a műhelydíjhoz (${req.inventory.gold}/${goldFee} arany).`,
      },
      recipe,
      unitCost: recipe.unitCost,
      availableUnits: 0,
      goldFee,
      consumptions: [],
    };
  }

  const candidates = getCraftableCandidates(req.bundle, req.inventory, req.materialOrder);
  const availableUnits = candidates.reduce((sum, c) => sum + c.maxPackets * c.givesUnits, 0);

  if (availableUnits < recipe.unitCost) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_CRAFT_UNITS',
      message: `Insufficient craft units: have ${availableUnits}, need ${recipe.unitCost}.`,
      messageLocalized: {
        en: `Insufficient craft units: have ${availableUnits}, need ${recipe.unitCost}.`,
        hu: `Hiányzó alapanyag-egység: ${availableUnits}/${recipe.unitCost} egység.`,
      },
      recipe,
      unitCost: recipe.unitCost,
      availableUnits,
      goldFee,
      consumptions: [],
    };
  }

  const plan = findExactUnitPlan(candidates, recipe.unitCost);
  if (!plan) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_CRAFT_UNITS',
      message: `Cannot combine materials cleanly into exact ${recipe.unitCost} units without partial waste.`,
      messageLocalized: {
        en: `Cannot combine materials cleanly into exact ${recipe.unitCost} units without partial waste.`,
        hu: `Az alapanyagok nem oszthatók pontosan ${recipe.unitCost} egységre veszteség nélkül.`,
      },
      recipe,
      unitCost: recipe.unitCost,
      availableUnits,
      goldFee,
      consumptions: [],
    };
  }

  const consumptions: CraftConsumptionItem[] = [];
  plan.forEach((packetCount, idx) => {
    if (packetCount <= 0) return;
    const c = candidates[idx];
    consumptions.push({
      itemId: c.item.id,
      itemName: c.item.name,
      quantity: packetCount * c.consumesQty,
      units: packetCount * c.givesUnits,
    });
  });

  return {
    ok: true,
    recipe,
    unitCost: recipe.unitCost,
    availableUnits,
    goldFee,
    consumptions,
  };
}

export function executeCraft(req: {
  bundle: RulesetBundle;
  inventory: InventoryState;
  recipeId: string;
  materialOrder?: string[];
  goldFeeOverride?: number;
  clockMs?: number;
}): CraftExecutionResult {
  const preview = previewCraft(req);
  if (!preview.ok || !preview.recipe) {
    return {
      ok: false,
      errorCode: preview.errorCode,
      message: preview.message,
      messageLocalized: preview.messageLocalized,
      preview,
      events: [],
    };
  }

  const nextInventory: InventoryState = {
    gold: req.inventory.gold - preview.goldFee,
    quantities: { ...req.inventory.quantities },
    lockedItemIds: [...(req.inventory.lockedItemIds ?? [])],
    workshopAvailable: req.inventory.workshopAvailable,
  };

  const inventoryDiff: InventoryDiffEntry[] = [];
  for (const item of preview.consumptions) {
    const before = nextInventory.quantities[item.itemId] ?? 0;
    const after = before - item.quantity;
    nextInventory.quantities[item.itemId] = after;
    inventoryDiff.push({ itemId: item.itemId, before, after, delta: after - before });
  }

  const outId = preview.recipe.outputItemId;
  const outBefore = nextInventory.quantities[outId] ?? 0;
  const outAfter = outBefore + preview.recipe.outputQty;
  nextInventory.quantities[outId] = outAfter;
  inventoryDiff.push({
    itemId: outId,
    before: outBefore,
    after: outAfter,
    delta: outAfter - outBefore,
  });

  const events: RpgEvent[] = [
    {
      type: 'CRAFT_COMPLETED',
      recipeId: preview.recipe.id,
      outputItemId: outId,
      outputQty: preview.recipe.outputQty,
      goldSpent: preview.goldFee,
      materialsConsumed: preview.consumptions.map((c) => ({
        itemId: c.itemId,
        quantity: c.quantity,
        units: c.units,
      })),
    },
  ];

  const trace: ResolutionTrace = {
    action: 'craft',
    actorId: 'party_workshop',
    targetIds: [outId],
    clockMs: req.clockMs ?? 0,
    formula: `${preview.recipe.unitCost} units -> ${preview.recipe.outputQty}x ${outId}`,
    requiresHitRoll: false,
    rolls: [],
    modifiers: [
      { label: 'Unit Cost', value: preview.recipe.unitCost },
      { label: 'Gold Fee', value: preview.goldFee },
    ],
    inventoryDiff,
    goldDiff: {
      before: req.inventory.gold,
      after: nextInventory.gold,
      delta: nextInventory.gold - req.inventory.gold,
    },
  };

  return {
    ok: true,
    preview,
    nextInventory,
    events,
    trace,
  };
}
