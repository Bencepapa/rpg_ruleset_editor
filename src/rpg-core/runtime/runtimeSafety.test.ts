import test from 'node:test';
import assert from 'node:assert/strict';
import defaultRulesetData from '../../data/ruleset/default-ruleset.json';
import { createSeededRng } from '../engine/dice';
import { validateRuleset } from '../engine/validator';
import { RpgRuntime } from './RpgRuntime';
import { RulesetBundle } from '../types/ruleset.types';
import { getBalzaaliFixtureBundle } from '../testing/balzaaliScenarios';

const defaultBundle = JSON.parse(JSON.stringify(defaultRulesetData)) as RulesetBundle;

test('R01: Incapacitated actors cannot performAttack, castSpell, or useItem', () => {
  const rt = new RpgRuntime(defaultBundle, () => 0.5);
  rt.spawnEncounter(['orc_warrior']);

  for (const status of ['dead', 'downed', 'paralyzed', 'petrified', 'feared'] as const) {
    rt.patchActiveMember('char_lyra', {
      currentHp: status === 'dead' || status === 'downed' ? 0 : 12,
      activeStatuses: [status],
      memorizedSpellIds: ['magic_missile'],
    });
    const castOut = rt.castSpell({
      casterId: 'char_lyra',
      spellId: 'magic_missile',
      targetIds: ['orc_warrior_1'],
      source: 'memorized',
    });
    assert.equal(castOut.ok, false);
    assert.equal(castOut.errorCode, 'ACTOR_UNABLE');
    assert.equal(castOut.events.length, 0);

    const atkOut = rt.performAttack({
      attackerId: 'char_lyra',
      targetId: 'orc_warrior_1',
    });
    assert.equal(atkOut.ok, false);
    assert.equal(atkOut.errorCode, 'ACTOR_UNABLE');

    const itemOut = rt.useItem({
      actorId: 'char_lyra',
      itemId: 'potion_healing',
    });
    assert.equal(itemOut.ok, false);
    assert.equal(itemOut.errorCode, 'ACTOR_UNABLE');
  }
});

test('R02: Failed target or scope validation does not consume memorized spells, scrolls, or RNG state', () => {
  const rt1 = new RpgRuntime(defaultBundle, createSeededRng(42));
  const rt2 = new RpgRuntime(defaultBundle, createSeededRng(42));
  rt1.spawnEncounter(['orc_warrior']);
  rt2.spawnEncounter(['orc_warrior']);

  rt1.patchActiveMember('char_lyra', { memorizedSpellIds: ['magic_missile'] });

  const invalidCast = rt1.castSpell({
    casterId: 'char_lyra',
    spellId: 'magic_missile',
    targetIds: ['missing_target'],
    source: 'memorized',
  });
  assert.equal(invalidCast.ok, false);
  assert.equal(invalidCast.errorCode, 'TARGET_NOT_FOUND');

  // Memorized spell must still be present and scroll still in inventory
  assert.deepEqual(
    rt1.getActiveParty().find((m) => m.id === 'char_lyra')!.memorizedSpellIds,
    ['magic_missile']
  );

  const invalidScroll = rt1.useItem({
    actorId: 'char_lyra',
    itemId: 'scroll_fireball',
    targetId: 'missing_target',
  });
  assert.equal(invalidScroll.ok, false);
  assert.equal(rt1.getInventory().quantities.scroll_fireball, 1);

  // RNG must not have advanced on rejected actions -> next valid attack matches fresh rt2
  const atk1 = rt1.performAttack({ attackerId: 'char_aldric', targetId: 'orc_warrior_1' });
  const atk2 = rt2.performAttack({ attackerId: 'char_aldric', targetId: 'orc_warrior_1' });
  assert.deepEqual(atk1.events, atk2.events);
});

test('R03: Duplicate targets and wrong targetScope are rejected without multi-hit', () => {
  const rt = new RpgRuntime(defaultBundle, () => 0.5);
  rt.spawnEncounter(['orc_warrior']);
  const orc = rt.getActiveEncounter()[0];
  orc.currentHp = 100;
  orc.maxHp = 100;

  const dupOut = rt.useItem({
    actorId: 'char_lyra',
    itemId: 'scroll_fireball',
    targetIds: [orc.instanceId, orc.instanceId],
  });
  assert.equal(dupOut.ok, false);
  assert.equal(dupOut.errorCode, 'DUPLICATE_TARGET');
  assert.equal(orc.currentHp, 100);

  // Single-enemy spell with ally target rejected
  rt.patchActiveMember('char_lyra', { memorizedSpellIds: ['magic_missile'] });
  const wrongScope = rt.castSpell({
    casterId: 'char_lyra',
    spellId: 'magic_missile',
    targetIds: ['char_aldric'],
    source: 'memorized',
  });
  assert.equal(wrongScope.ok, false);
  assert.equal(wrongScope.errorCode, 'INVALID_TARGET_SCOPE');
});

test('R04: Dynamic setBaseAc, durationSec expiry, and saveNegates execute via core runtime', () => {
  const bundle = getBalzaaliFixtureBundle();
  // Custom AC value check: override mystic_shield setBaseAc to 2 (different from legacy hardcoded 4)
  const shield = bundle.spells.find((s) => s.id === 'mystic_shield')!;
  shield.formula.setBaseAc = 2;

  // High roll (0.95 -> d20=20) makes orc save against illusion_phantasm
  const rt = new RpgRuntime(bundle, () => 0.95);
  rt.spawnEncounter(['orc_warrior']);

  const shieldCast = rt.castSpell({
    casterId: 'char_balzaali_mage',
    spellId: 'mystic_shield',
    targetIds: ['char_balzaali_guard'],
  });
  assert.equal(shieldCast.ok, true);
  assert.equal(rt.getCharacterSheet('char_balzaali_guard').effectiveAc, 2);

  // Save negates test on illusion_phantasm (mana & components consumed on valid cast attempt, status negated)
  const illusionCast = rt.castSpell({
    casterId: 'char_balzaali_mage',
    spellId: 'illusion_phantasm',
    targetIds: ['orc_warrior_1'],
  });
  assert.equal(illusionCast.ok, true);
  assert.equal(illusionCast.trace?.saveRoll?.negated, true);
  assert.equal(rt.getActiveEncounter()[0].activeStatuses.includes('feared'), false);

  // Advance time past 10s duration -> AC reverts to 10
  rt.advanceTime(10000);
  assert.equal(rt.getCharacterSheet('char_balzaali_guard').effectiveAc, 10);
});

test('R05: validateRuleset handles malformed unknown inputs and duplicate IDs without throwing', () => {
  const emptyIssues = validateRuleset({});
  assert.ok(emptyIssues.length > 0);
  assert.ok(emptyIssues.every((i) => i.severity === 'error'));

  const nullIssues = validateRuleset(null);
  assert.ok(nullIssues.length > 0);

  const partial = {
    schemaVersion: '1.0.0',
    rulesetId: 'bad',
    title: { en: 'x', hu: 'x' },
    globalRules: defaultBundle.globalRules,
    classes: undefined,
  };
  const missingArrIssues = validateRuleset(partial);
  assert.ok(missingArrIssues.length > 0);

  // Duplicate IDs detected cleanly
  const dupBundle = JSON.parse(JSON.stringify(defaultBundle)) as RulesetBundle;
  dupBundle.spells.push(JSON.parse(JSON.stringify(dupBundle.spells[0])));
  const dupIssues = validateRuleset(dupBundle);
  assert.ok(dupIssues.some((i) => i.id.startsWith('dup_spells_')));
});

test('Enemy melee performAttack produces ResolutionTrace and performMonsterCast damages party', () => {
  const balzaaliBundle = getBalzaaliFixtureBundle();
  const rt = new RpgRuntime(balzaaliBundle, { rng: () => 0.99, initialClockMs: 0 });
  rt.spawnEncounter(['orc_warrior', 'goblin_shaman']);

  // High roll (0.99 -> d20=20) hits Kaelen and emits full ResolutionTrace
  const melee = rt.performAttack({ attackerId: 'orc_warrior_1', targetId: 'char_balzaali_guard' });
  assert.equal(melee.ok, true);
  assert.ok(melee.trace);
  assert.equal(melee.trace?.requiresHitRoll, true);
  assert.ok(melee.trace!.rolls.length >= 1);

  const hpAfterMelee = rt.getActiveParty().find((m) => m.id === 'char_balzaali_guard')!.currentHp;
  assert.ok(hpAfterMelee < 28);

  // Goblin Shaman casts magic_missile at Lyra
  const hpBeforeCast = rt.getActiveParty().find((m) => m.id === 'char_balzaali_mage')!.currentHp;
  const cast = rt.performMonsterCast({
    monsterInstanceId: 'goblin_shaman_2',
    spellId: 'magic_missile',
    targetIds: ['char_balzaali_mage'],
  });
  assert.equal(cast.ok, true);
  assert.ok(cast.trace);
  const hpAfterCast = rt.getActiveParty().find((m) => m.id === 'char_balzaali_mage')!.currentHp;
  assert.ok(hpAfterCast < hpBeforeCast);
});
