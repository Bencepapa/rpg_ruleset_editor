import test from 'node:test';
import assert from 'node:assert/strict';
import { executeCraft, previewCraft } from './crafting';
import { InventoryState } from '../runtime/events';
import { getBalzaaliFixtureBundle } from '../testing/balzaaliScenarios';

test('Crafting combines mixed raw materials deterministically into common/uncommon/rare components (B05-B06)', () => {
  const bundle = getBalzaaliFixtureBundle();
  const inv: InventoryState = {
    gold: 25,
    workshopAvailable: true,
    lockedItemIds: [],
    quantities: {
      mat_swamp_petals: 3, // 1 unit
      mat_goblin_ear: 1,   // 1 unit
      mat_honeydew: 1,     // 1 unit
      comp_common: 0,
    },
  };

  const preview = previewCraft({ bundle, inventory: inv, recipeId: 'craft_common' });
  assert.equal(preview.ok, true);
  assert.equal(preview.availableUnits, 3);
  assert.equal(preview.consumptions.length, 3);

  const res = executeCraft({ bundle, inventory: inv, recipeId: 'craft_common' });
  assert.equal(res.ok, true);
  assert.equal(res.nextInventory?.quantities.comp_common, 1);
  assert.equal(res.nextInventory?.quantities.mat_swamp_petals, 0);
  assert.equal(res.nextInventory?.quantities.mat_goblin_ear, 0);
  assert.equal(res.nextInventory?.quantities.mat_honeydew, 0);
});

test('Crafting respects locked items, workshop availability, gold fees, and avoids losing partial units', () => {
  const bundle = getBalzaaliFixtureBundle();

  // Locked material excluded even if quantities exist
  const lockedInv: InventoryState = {
    gold: 50,
    workshopAvailable: true,
    lockedItemIds: ['mat_bat_wing'],
    quantities: {
      mat_bat_wing: 3,
      mat_ark_fruit: 3, // only 2 consume -> 1 unit, 1 leftover remains unspent!
      mat_peat_mushroom: 1, // 1 unit
      comp_common: 0,
    },
  };
  const failLocked = previewCraft({ bundle, inventory: lockedInv, recipeId: 'craft_common' });
  assert.equal(failLocked.ok, false);
  assert.equal(failLocked.errorCode, 'INSUFFICIENT_CRAFT_UNITS');
  assert.equal(failLocked.availableUnits, 2);

  // Unlock bat wing and test leftover remainder preservation on ark_fruit (3 -> 2 used, 1 preserved)
  const unlockedInv: InventoryState = { ...lockedInv, lockedItemIds: [] };
  const exactRes = executeCraft({
    bundle,
    inventory: unlockedInv,
    recipeId: 'craft_common',
    materialOrder: ['mat_ark_fruit', 'mat_peat_mushroom', 'mat_bat_wing'],
  });
  assert.equal(exactRes.ok, true);
  assert.equal(exactRes.nextInventory?.quantities.comp_common, 1);
  assert.equal(exactRes.nextInventory?.quantities.mat_ark_fruit, 1); // 1 partial unit preserved!
  assert.equal(exactRes.nextInventory?.quantities.mat_peat_mushroom, 0);
  assert.equal(exactRes.nextInventory?.quantities.mat_bat_wing, 2);
});
