import balzaaliFixtureData from '../../data/ruleset/balzaali-fixture.json';
import { createSeededRng } from '../engine/dice';
import { RpgRuntime } from '../runtime/RpgRuntime';
import { ActionOutcome, InventoryState, TimedEffectInstance } from '../runtime/events';
import { LocalizedText, RulesetBundle } from '../types/ruleset.types';

export const SCENARIO_RUNNER_VERSION = '1.0.0';

export function getBalzaaliFixtureBundle(): RulesetBundle {
  return JSON.parse(JSON.stringify(balzaaliFixtureData)) as RulesetBundle;
}

export type ScenarioId =
  | 'T01' | 'T02' | 'T03' | 'T04' | 'T05' | 'T06'
  | 'T07' | 'T08' | 'T09' | 'T10' | 'T11' | 'T12';

export interface ScenarioAssertion {
  label: LocalizedText;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface StateSnapshot {
  clockMs: number;
  party: Array<{
    id: string;
    name: string;
    hp: number;
    maxHp: number;
    mana: number;
    maxMana: number;
    ac: number;
    statuses: string[];
    learnedCount: number;
  }>;
  encounter: Array<{
    instanceId: string;
    name: LocalizedText;
    hp: number;
    maxHp: number;
    statuses: string[];
  }>;
  inventory: InventoryState;
  activeTimedEffects: TimedEffectInstance[];
  magicMissileCooldownMs: number;
}

export interface ScenarioStepResult {
  stepIndex: number;
  label: LocalizedText;
  before: StateSnapshot;
  after: StateSnapshot;
  outcome: ActionOutcome | null;
  assertions: ScenarioAssertion[];
  passed: boolean;
}

export interface ScenarioRunResult {
  scenarioId: ScenarioId;
  title: LocalizedText;
  requirementRefs: string[];
  description: LocalizedText;
  seed: number;
  rulesetId: string;
  rulesetVersion: string;
  runnerVersion: string;
  steps: ScenarioStepResult[];
  passed: boolean;
  initialSnapshot: StateSnapshot;
  finalSnapshot: StateSnapshot;
}

export interface ScenarioStepDefinition {
  label: LocalizedText;
  run: (ctx: {
    runtime: RpgRuntime;
    bundle: RulesetBundle;
    seed: number;
    asserts: ScenarioAssertion[];
  }) => ActionOutcome | null;
}

export interface BalzaaliScenarioDef {
  id: ScenarioId;
  title: LocalizedText;
  requirementRefs: string[];
  description: LocalizedText;
  defaultSeed: number;
  setup: (runtime: RpgRuntime) => void;
  steps: ScenarioStepDefinition[];
}

export function captureSnapshot(runtime: RpgRuntime): StateSnapshot {
  const bundle = runtime.getRuleset();
  const party = runtime.getActiveParty().map((m) => {
    const sheet = runtime.getCharacterSheet(m.id);
    return {
      id: m.id,
      name: m.name,
      hp: m.currentHp,
      maxHp: m.maxHp,
      mana: sheet.currentMana,
      maxMana: sheet.maxMana,
      ac: sheet.effectiveAc,
      statuses: [...m.activeStatuses],
      learnedCount: (m.learnedSpellIds ?? m.spellbookIds).length,
    };
  });

  const encounter = runtime.getActiveEncounter().map((e) => ({
    instanceId: e.instanceId,
    name: e.name,
    hp: e.currentHp,
    maxHp: e.maxHp,
    statuses: [...e.activeStatuses],
  }));

  const primaryCaster = bundle.partyPresets[0]?.members[0]?.id ?? 'char_balzaali_mage';

  return {
    clockMs: runtime.getClockMs(),
    party,
    encounter,
    inventory: runtime.getInventory(),
    activeTimedEffects: runtime.getActiveTimedEffects(),
    magicMissileCooldownMs: runtime.getCooldownRemainingMs(primaryCaster, 'magic_missile'),
  };
}

function check(
  asserts: ScenarioAssertion[],
  labelEn: string,
  labelHu: string,
  expected: unknown,
  actual: unknown
): void {
  const expStr = typeof expected === 'string' ? expected : JSON.stringify(expected);
  const actStr = typeof actual === 'string' ? actual : JSON.stringify(actual);
  asserts.push({
    label: { en: labelEn, hu: labelHu },
    expected: expStr,
    actual: actStr,
    passed: expStr === actStr,
  });
}

function makeBaseRuntime(seed: number): RpgRuntime {
  const bundle = getBalzaaliFixtureBundle();
  const rt = new RpgRuntime(bundle, { rng: createSeededRng(seed), initialClockMs: 0 });
  rt.spawnEncounter(['orc_warrior']);
  const orc = rt.getActiveEncounter()[0];
  if (orc) {
    orc.currentHp = 25;
    orc.maxHp = 25;
  }
  return rt;
}

export const BALZAALI_SCENARIOS: BalzaaliScenarioDef[] = [
  {
    id: 'T01',
    title: { en: 'T01 · Energy Magic Cast', hu: 'T01 · Energiamágia (Mágikus lövedék)' },
    requirementRefs: ['B01', 'B02', 'B04', 'B09'],
    description: {
      en: '30 mana, learned Magic Missile (10 mana, 2s cooldown). Spends mana only; keeps components & learned spell.',
      hu: '30 mana, megtanult Mágikus lövedék (10 mana, 2 mp cooldown). Csak manát von le, komponens és tanult varázslat megmarad.',
    },
    defaultSeed: 101,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
    },
    steps: [
      {
        label: { en: 'Cast Magic Missile on Orc', hu: 'Mágikus lövedék elsütése az Orkra' },
        run: ({ runtime, asserts }) => {
          const compBefore = runtime.getInventory().quantities.comp_common ?? 0;
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          const mage = runtime.getCharacterSheet('char_balzaali_mage');
          const compAfter = runtime.getInventory().quantities.comp_common ?? 0;
          check(asserts, 'Cast succeeded', 'Sikeres varázslás', true, out.ok);
          check(asserts, 'Remaining mana = 20', 'Maradék mana = 20', 20, mage.currentMana);
          check(asserts, 'Components unchanged', 'Komponens változatlan', compBefore, compAfter);
          check(asserts, 'Exactly 1 DAMAGE event', 'Pontosan 1 sebzés esemény', 1, out.events.filter((e) => e.type === 'DAMAGE').length);
          check(asserts, 'Cooldown set = 2000ms', 'Cooldown = 2000ms', 2000, runtime.getCooldownRemainingMs('char_balzaali_mage', 'magic_missile'));
          check(asserts, 'Spell stays learned', 'Varázslat megtanult marad', true, (mage.state.learnedSpellIds ?? []).includes('magic_missile'));
          return out;
        },
      },
    ],
  },
  {
    id: 'T02',
    title: { en: 'T02 · Insufficient Mana Guard', hu: 'T02 · Nincs elég mana' },
    requirementRefs: ['B01', 'B02', 'R02'],
    description: {
      en: '9 mana vs 10 mana spell cost -> rejected without modifying HP, inventory, cooldowns, or RNG.',
      hu: '9 mana a 10 manás varázslatra -> elutasítva; HP, készlet, cooldown és RNG változatlan.',
    },
    defaultSeed: 202,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 9, maxMana: 30 });
    },
    steps: [
      {
        label: { en: 'Attempt Magic Missile with 9 mana', hu: 'Mágikus lövedék kísérlet 9 manával' },
        run: ({ runtime, asserts }) => {
          const hpBefore = runtime.getActiveEncounter()[0].currentHp;
          const invBefore = JSON.stringify(runtime.getInventory().quantities);
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          const mage = runtime.getCharacterSheet('char_balzaali_mage');
          check(asserts, 'Cast rejected', 'Varázslás elutasítva', false, out.ok);
          check(asserts, 'Error code INSUFFICIENT_MANA', 'Hibakód INSUFFICIENT_MANA', 'INSUFFICIENT_MANA', out.errorCode);
          check(asserts, 'Mana remains 9', 'Mana maradt 9', 9, mage.currentMana);
          check(asserts, 'Target HP unchanged', 'Célpont HP változatlan', hpBefore, runtime.getActiveEncounter()[0].currentHp);
          check(asserts, 'Inventory unchanged', 'Készlet változatlan', invBefore, JSON.stringify(runtime.getInventory().quantities));
          check(asserts, 'No cooldown set', 'Nincs cooldown', 0, runtime.getCooldownRemainingMs('char_balzaali_mage', 'magic_missile'));
          return out;
        },
      },
    ],
  },
  {
    id: 'T03',
    title: { en: 'T03 · Fire Spell & Extra Charcoal', hu: 'T03 · Tűzvarázslat (komponens + szén)' },
    requirementRefs: ['B02', 'B03'],
    description: {
      en: '30 mana, 1 common component, 1 charcoal -> Flame Bolt costs 15 mana + both ingredients, dealing fire damage once.',
      hu: '30 mana, 1 hétköznapi komponens, 1 szén -> Tűzlövedék levonja a 15 manát és mindkét hozzávalót.',
    },
    defaultSeed: 303,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
      rt.setInventory({
        quantities: { ...rt.getInventory().quantities, comp_common: 1, mat_charcoal: 1 },
      });
    },
    steps: [
      {
        label: { en: 'Cast Flame Bolt on Orc', hu: 'Tűzlövedék elsütése az Orkra' },
        run: ({ runtime, asserts }) => {
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'fire_spell',
            targetIds: ['orc_warrior_1'],
          });
          const inv = runtime.getInventory().quantities;
          const mage = runtime.getCharacterSheet('char_balzaali_mage');
          check(asserts, 'Cast succeeded', 'Sikeres varázslás', true, out.ok);
          check(asserts, 'Mana = 15', 'Mana = 15', 15, mage.currentMana);
          check(asserts, 'Common component = 0', 'Hétköznapi komponens = 0', 0, inv.comp_common);
          check(asserts, 'Charcoal = 0', 'Szén = 0', 0, inv.mat_charcoal);
          check(asserts, 'Exactly 1 DAMAGE event', 'Pontosan 1 sebzés esemény', 1, out.events.filter((e) => e.type === 'DAMAGE').length);
          return out;
        },
      },
    ],
  },
  {
    id: 'T04',
    title: { en: 'T04 · Missing Extra Component (Charcoal)', hu: 'T04 · Hiányzó extra hozzávaló (szén)' },
    requirementRefs: ['B02', 'B03'],
    description: {
      en: 'Attempt Flame Bolt without charcoal -> rejected; mana and common component are NOT consumed.',
      hu: 'Tűzlövedék szén nélkül -> elutasítva; sem a mana, sem a hétköznapi komponens nem fogy el.',
    },
    defaultSeed: 404,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
      rt.setInventory({
        quantities: { ...rt.getInventory().quantities, comp_common: 1, mat_charcoal: 0 },
      });
    },
    steps: [
      {
        label: { en: 'Attempt Flame Bolt without Charcoal', hu: 'Tűzlövedék kísérlet szén nélkül' },
        run: ({ runtime, asserts }) => {
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'fire_spell',
            targetIds: ['orc_warrior_1'],
          });
          const inv = runtime.getInventory().quantities;
          const mage = runtime.getCharacterSheet('char_balzaali_mage');
          check(asserts, 'Cast rejected', 'Varázslás elutasítva', false, out.ok);
          check(asserts, 'Error code MISSING_COMPONENTS', 'Hibakód MISSING_COMPONENTS', 'MISSING_COMPONENTS', out.errorCode);
          check(asserts, 'Mana remains 30', 'Mana maradt 30', 30, mage.currentMana);
          check(asserts, 'Common component remains 1', 'Hétköznapi komponens maradt 1', 1, inv.comp_common);
          check(asserts, 'Reason mentions Charcoal', 'Ok jelzi a szenet', true, Boolean(out.messageLocalized?.hu.includes('Szén')));
          return out;
        },
      },
    ],
  },
  {
    id: 'T05',
    title: { en: 'T05 · Cooldown Enforcement & Clock Step', hu: 'T05 · Visszatöltődés és óraléptetés' },
    requirementRefs: ['B04'],
    description: {
      en: 'Cast Magic Missile (2s cooldown) -> immediate recast rejected -> advance clock 2000ms -> recast succeeds.',
      hu: 'Mágikus lövedék (2 mp cooldown) -> azonnali új cast elutasítva -> +2000ms léptetés után engedélyezve.',
    },
    defaultSeed: 505,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
    },
    steps: [
      {
        label: { en: 'Initial Magic Missile cast', hu: 'Első Mágikus lövedék cast' },
        run: ({ runtime, asserts }) => {
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'First cast succeeds', 'Első cast sikeres', true, out.ok);
          return out;
        },
      },
      {
        label: { en: 'Immediate recast at 0ms', hu: 'Azonnali újracast 0ms-nél' },
        run: ({ runtime, asserts }) => {
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'Recast rejected on cooldown', 'Újracast elutasítva (cooldown)', 'ON_COOLDOWN', out.errorCode);
          check(asserts, 'Mana stays 20', 'Mana maradt 20', 20, runtime.getCharacterSheet('char_balzaali_mage').currentMana);
          return out;
        },
      },
      {
        label: { en: 'Advance clock +2000ms and recast', hu: 'Óra léptetése +2000ms és újracast' },
        run: ({ runtime, asserts }) => {
          runtime.advanceTime(2000);
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'Recast succeeds after expiry', 'Lejárat után újra engedélyezett', true, out.ok);
          check(asserts, 'Mana drops to 10', 'Mana 10-re csökken', 10, runtime.getCharacterSheet('char_balzaali_mage').currentMana);
          return out;
        },
      },
    ],
  },
  {
    id: 'T06',
    title: { en: 'T06 · Scroll Bypass & Consumption', hu: 'T06 · Tekercs (0 mana, egyszeri fogyás)' },
    requirementRefs: ['B01', 'B02'],
    description: {
      en: '0 mana, 0 components, 1 Flame Bolt Scroll -> scroll casts without mana; second attempt rejected.',
      hu: '0 mana, 0 komponens, 1 Tűzlövedék tekercs -> manamentes elsütés; második használat elutasítva.',
    },
    defaultSeed: 606,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 0, maxMana: 30 });
      rt.setInventory({
        quantities: {
          ...rt.getInventory().quantities,
          comp_common: 0,
          mat_charcoal: 0,
          scroll_fire_spell: 1,
        },
      });
    },
    steps: [
      {
        label: { en: 'Read Flame Bolt Scroll at 0 mana', hu: 'Tűzlövedék tekercs felolvasása 0 manával' },
        run: ({ runtime, asserts }) => {
          const out = runtime.useItem({
            actorId: 'char_balzaali_mage',
            itemId: 'scroll_fire_spell',
            targetId: 'orc_warrior_1',
          });
          check(asserts, 'Scroll cast succeeds', 'Tekercs elsütése sikeres', true, out.ok);
          check(asserts, 'Scroll count = 0', 'Tekercs mennyiség = 0', 0, runtime.getInventory().quantities.scroll_fire_spell);
          return out;
        },
      },
      {
        label: { en: 'Attempt reading empty scroll again', hu: 'Második használat kísérlete' },
        run: ({ runtime, asserts }) => {
          const out = runtime.useItem({
            actorId: 'char_balzaali_mage',
            itemId: 'scroll_fire_spell',
            targetId: 'orc_warrior_1',
          });
          check(asserts, 'Second scroll use rejected', 'Második használat elutasítva', 'ITEM_NOT_OWNED', out.errorCode);
          return out;
        },
      },
    ],
  },
  {
    id: 'T07',
    title: { en: 'T07 · Mixed Material Craft', hu: 'T07 · Vegyes craft (3 szirom + 1 fül + 1 mézharmat)' },
    requirementRefs: ['B05', 'B06'],
    description: {
      en: '3 swamp petals (1u) + 1 goblin ear (1u) + 1 honeydew (1u) = 3 units -> 1 common component with exact preview.',
      hu: '3 mocsárszirom (1e) + 1 goblinfül (1e) + 1 mézharmat (1e) = 3 egység -> 1 hétköznapi komponens pontos előnézettel.',
    },
    defaultSeed: 707,
    setup: (rt) => {
      rt.setInventory({
        gold: 30,
        workshopAvailable: true,
        quantities: {
          comp_common: 0,
          mat_swamp_petals: 3,
          mat_goblin_ear: 1,
          mat_honeydew: 1,
        },
      });
    },
    steps: [
      {
        label: { en: 'Preview & Craft Common Component', hu: 'Előnézet és hétköznapi komponens készítés' },
        run: ({ runtime, asserts }) => {
          const preview = runtime.previewCraft('craft_common');
          check(asserts, 'Preview valid', 'Előnézet érvényes', true, preview.ok);
          check(asserts, 'Preview unit sum = 3', 'Előnézet egységszám = 3', 3, preview.availableUnits);
          const out = runtime.craftComponent({ recipeId: 'craft_common' });
          const q = runtime.getInventory().quantities;
          check(asserts, 'Craft succeeded', 'Craft sikeres', true, out.ok);
          check(asserts, 'Common components = 1', 'Hétköznapi komponens = 1', 1, q.comp_common);
          check(asserts, 'Swamp petals consumed (0)', 'Mocsárszirom elfogyott (0)', 0, q.mat_swamp_petals);
          check(asserts, 'Goblin ear consumed (0)', 'Goblinfül elfogyott (0)', 0, q.mat_goblin_ear);
          check(asserts, 'Honeydew consumed (0)', 'Mézharmat elfogyott (0)', 0, q.mat_honeydew);
          return out;
        },
      },
    ],
  },
  {
    id: 'T08',
    title: { en: 'T08 · Failed Craft Guards', hu: 'T08 · Sikertelen craft esetek' },
    requirementRefs: ['B05', 'B06'],
    description: {
      en: 'Missing units, insufficient gold fee, and missing workshop each fail atomically with specific errors.',
      hu: 'Hiányzó egység, kevés arany és hiányzó műhely külön-külön elutasítva készlet- és pénzvesztés nélkül.',
    },
    defaultSeed: 808,
    setup: (rt) => {
      rt.setInventory({
        gold: 5,
        workshopAvailable: true,
        quantities: {
          comp_common: 0,
          mat_swamp_petals: 2, // 2 petals < 3 required for 1 unit -> 0 units
        },
      });
    },
    steps: [
      {
        label: { en: 'Craft with insufficient units', hu: 'Craft kevés alapanyag-egységgel' },
        run: ({ runtime, asserts }) => {
          const out = runtime.craftComponent({ recipeId: 'craft_common' });
          check(asserts, 'Rejected: insufficient units', 'Elutasítva: kevés egység', 'INSUFFICIENT_CRAFT_UNITS', out.errorCode);
          check(asserts, 'Petals untouched (2)', 'Mocsárszirom változatlan (2)', 2, runtime.getInventory().quantities.mat_swamp_petals);
          return out;
        },
      },
      {
        label: { en: 'Craft with insufficient gold fee', hu: 'Craft kevés arannyal (10g díj)' },
        run: ({ runtime, asserts }) => {
          runtime.setInventory({
            gold: 5,
            workshopAvailable: true,
            quantities: { comp_common: 0, mat_goblin_ear: 3 },
          });
          const out = runtime.craftComponent({ recipeId: 'craft_common', goldFeeOverride: 10 });
          check(asserts, 'Rejected: insufficient gold', 'Elutasítva: kevés arany', 'INSUFFICIENT_GOLD', out.errorCode);
          check(asserts, 'Gold remains 5', 'Arany maradt 5', 5, runtime.getInventory().gold);
          check(asserts, 'Ears untouched (3)', 'Goblinfül változatlan (3)', 3, runtime.getInventory().quantities.mat_goblin_ear);
          return out;
        },
      },
      {
        label: { en: 'Craft without workshop', hu: 'Craft műhely nélkül' },
        run: ({ runtime, asserts }) => {
          runtime.setWorkshopAvailable(false);
          const out = runtime.craftComponent({ recipeId: 'craft_common' });
          check(asserts, 'Rejected: no workshop', 'Elutasítva: nincs műhely', 'WORKSHOP_UNAVAILABLE', out.errorCode);
          check(asserts, 'Common still 0', 'Hétköznapi továbbra is 0', 0, runtime.getInventory().quantities.comp_common);
          return out;
        },
      },
    ],
  },
  {
    id: 'T09',
    title: { en: 'T09 · Mana Potion & Rest Recovery', hu: 'T09 · Manaital és pihenés' },
    requirementRefs: ['B01', 'B07'],
    description: {
      en: 'Partially empty mana (10/30) -> Mana Potion (+15 -> 25/30, potion 0) -> Rest (+50% clamped to 30/30).',
      hu: 'Részben üres mana (10/30) -> Manaital (+15 -> 25/30, ital elfogy) -> Pihenés (+50%, max 30-ra vágva).',
    },
    defaultSeed: 909,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 10, maxMana: 30 });
      rt.setInventory({ quantities: { ...rt.getInventory().quantities, potion_mana: 1 } });
    },
    steps: [
      {
        label: { en: 'Drink Mana Potion (+15 mana)', hu: 'Manaital fogyasztása (+15 mana)' },
        run: ({ runtime, asserts }) => {
          const out = runtime.useItem({
            actorId: 'char_balzaali_mage',
            itemId: 'potion_mana',
          });
          check(asserts, 'Potion succeeded', 'Ital használata sikeres', true, out.ok);
          check(asserts, 'Mana = 25/30', 'Mana = 25/30', 25, runtime.getCharacterSheet('char_balzaali_mage').currentMana);
          check(asserts, 'Mana potion = 0', 'Manaital = 0', 0, runtime.getInventory().quantities.potion_mana);
          return out;
        },
      },
      {
        label: { en: 'Rest party (clamped to max 30)', hu: 'Csapat pihentetése (max 30 clamp)' },
        run: ({ runtime, asserts }) => {
          const restOutcomes = runtime.restParty();
          const mageRest = restOutcomes.find((r) => r.memberId === 'char_balzaali_mage')!;
          check(asserts, 'Mana clamped to 30', 'Mana maximumra (30) töltve', 30, mageRest.currentMana);
          check(asserts, 'Mana gained = 5', 'Visszatöltött mana = 5', 5, mageRest.manaRecovered);
          return {
            ok: true,
            events: [],
            trace: {
              action: 'rest',
              actorId: 'party',
              targetIds: ['char_balzaali_mage'],
              clockMs: runtime.getClockMs(),
              requiresHitRoll: false,
              rolls: [],
              modifiers: [{ label: 'Rest Mana Recovered', value: mageRest.manaRecovered }],
              manaBefore: 25,
              manaAfter: 30,
              inventoryDiff: [],
            },
          };
        },
      },
    ],
  },
  {
    id: 'T10',
    title: { en: 'T10 · Safety Guards (R01–R03)', hu: 'T10 · Akcióvédelmek (R01–R03)' },
    requirementRefs: ['R01', 'R02', 'R03'],
    description: {
      en: 'Rejects dead caster, nonexistent target (without resource loss), and duplicate target IDs.',
      hu: 'Elutasítja a halott varázslót, nem létező célpontot erőforrásvesztés nélkül, és a duplikált célpontot.',
    },
    defaultSeed: 1010,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
    },
    steps: [
      {
        label: { en: 'Dead caster blocked (R01)', hu: 'Halott varázsló tiltása (R01)' },
        run: ({ runtime, asserts }) => {
          runtime.patchActiveMember('char_balzaali_mage', { currentHp: 0, activeStatuses: ['dead'] });
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'Dead caster rejected', 'Halott varázsló elutasítva', 'ACTOR_UNABLE', out.errorCode);
          return out;
        },
      },
      {
        label: { en: 'Missing target keeps mana (R02)', hu: 'Nem létező célpont nem fogyaszt manát (R02)' },
        run: ({ runtime, asserts }) => {
          runtime.patchActiveMember('char_balzaali_mage', { currentHp: 16, activeStatuses: [] });
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['missing_target'],
          });
          check(asserts, 'Missing target rejected', 'Hiányzó célpont elutasítva', 'TARGET_NOT_FOUND', out.errorCode);
          check(asserts, 'Mana remains 30', 'Mana maradt 30', 30, runtime.getCharacterSheet('char_balzaali_mage').currentMana);
          return out;
        },
      },
      {
        label: { en: 'Duplicate target rejected (R03)', hu: 'Duplikált célpont elutasítva (R03)' },
        run: ({ runtime, asserts }) => {
          const hpBefore = runtime.getActiveEncounter()[0].currentHp;
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1', 'orc_warrior_1'],
          });
          check(asserts, 'Duplicate target rejected', 'Duplikált célpont elutasítva', 'DUPLICATE_TARGET', out.errorCode);
          check(asserts, 'Target HP untouched', 'Célpont HP változatlan', hpBefore, runtime.getActiveEncounter()[0].currentHp);
          return out;
        },
      },
    ],
  },
  {
    id: 'T11',
    title: { en: 'T11 · Save & Load State Continuity', hu: 'T11 · Mentés és visszatöltés folytonossága' },
    requirementRefs: ['B01', 'B04', 'B07'],
    description: {
      en: 'Save during active cooldown (1500ms left) and spent mana/inventory, hydrate fresh runtime, and resume clock.',
      hu: 'Mentés aktív cooldown (1500ms hátra) és fogyott mana/készlet közben, majd új runtime-ba töltés és folytatás.',
    },
    defaultSeed: 1111,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
    },
    steps: [
      {
        label: { en: 'Cast spell, advance 500ms, serialize & hydrate into fresh runtime', hu: 'Cast, +500ms, mentés és visszatöltés új runtime-ba' },
        run: ({ runtime, bundle, seed, asserts }) => {
          runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          runtime.advanceTime(500);
          const saved = runtime.serializeState();

          const fresh = new RpgRuntime(bundle, { rng: createSeededRng(seed), initialClockMs: 0 });
          const hydrate = fresh.hydrateState(saved);
          check(asserts, 'Hydrate succeeded', 'Visszatöltés sikeres', true, hydrate.ok);
          check(asserts, 'Restored clock = 500ms', 'Óra = 500ms', 500, fresh.getClockMs());
          check(asserts, 'Restored mana = 20', 'Mana = 20', 20, fresh.getCharacterSheet('char_balzaali_mage').currentMana);
          check(asserts, 'Remaining cooldown = 1500ms', 'Hátralévő cooldown = 1500ms', 1500, fresh.getCooldownRemainingMs('char_balzaali_mage', 'magic_missile'));

          const blockedRecast = fresh.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'Cooldown still blocks immediate recast', 'Cooldown továbbra is tilt', 'ON_COOLDOWN', blockedRecast.errorCode);

          fresh.advanceTime(1500);
          const allowedRecast = fresh.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'magic_missile',
            targetIds: ['orc_warrior_1'],
          });
          check(asserts, 'Cast allowed after remaining 1500ms', '1500ms után újra engedélyezett', true, allowedRecast.ok);
          return allowedRecast;
        },
      },
    ],
  },
  {
    id: 'T12',
    title: { en: 'T12 · Timed AC Override & Non-Stacking (R04)', hu: 'T12 · Időzített AC-hatás és stacking (R04)' },
    requirementRefs: ['R04', 'B04'],
    description: {
      en: 'Arcane Armor sets AC 5 (10s), Mystic Shield overrides non-stacking group to AC 3, clock expiration restores AC 10.',
      hu: 'Mágikus vértezet AC 5-re állítja, Mágikus pajzs felülírja AC 3-ra (non-stacking), majd lejáratkor AC 10 áll vissza.',
    },
    defaultSeed: 1212,
    setup: (rt) => {
      rt.patchActiveMember('char_balzaali_mage', { currentMana: 30, maxMana: 30 });
      rt.setInventory({ quantities: { ...rt.getInventory().quantities, comp_common: 2 } });
    },
    steps: [
      {
        label: { en: 'Cast Arcane Armor (setBaseAc = 5) on Kaelen', hu: 'Mágikus vértezet (AC 5) Kaelenre' },
        run: ({ runtime, asserts }) => {
          const acBefore = runtime.getCharacterSheet('char_balzaali_guard').effectiveAc;
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'arcane_armor',
            targetIds: ['char_balzaali_guard'],
          });
          const acAfter = runtime.getCharacterSheet('char_balzaali_guard').effectiveAc;
          check(asserts, 'Initial unarmored AC = 10', 'Kezdeti AC = 10', 10, acBefore);
          check(asserts, 'AC overridden to 5', 'AC 5-re módosul', 5, acAfter);
          return out;
        },
      },
      {
        label: { en: 'Cast Mystic Shield (setBaseAc = 3) replaces Armor', hu: 'Mágikus pajzs (AC 3) felülírja a vértezetet' },
        run: ({ runtime, asserts }) => {
          const out = runtime.castSpell({
            casterId: 'char_balzaali_mage',
            spellId: 'mystic_shield',
            targetIds: ['char_balzaali_guard'],
          });
          const guard = runtime.getCharacterSheet('char_balzaali_guard');
          const guardEffects = runtime.getActiveTimedEffects('char_balzaali_guard');
          check(asserts, 'AC overridden to 3', 'AC 3-ra módosul', 3, guard.effectiveAc);
          check(asserts, 'Only 1 active effect in group', 'Csak 1 aktív hatás marad', 1, guardEffects.length);
          return out;
        },
      },
      {
        label: { en: 'Advance clock +10000ms to expire buff', hu: 'Óra léptetése +10000ms (hatás lejár)' },
        run: ({ runtime, asserts }) => {
          const events = runtime.advanceTime(10000);
          const acFinal = runtime.getCharacterSheet('char_balzaali_guard').effectiveAc;
          check(asserts, 'AC restored to 10 after expiry', 'AC visszaáll 10-re lejáratkor', 10, acFinal);
          check(asserts, 'Effect expired event emitted', 'Lejárati esemény létrejött', 1, events.filter((e) => e.type === 'STATUS_REMOVED' && e.expired).length);
          return null;
        },
      },
    ],
  },
];

export interface ScenarioSession {
  scenario: BalzaaliScenarioDef;
  bundle: RulesetBundle;
  runtime: RpgRuntime;
  seed: number;
  initialSnapshot: StateSnapshot;
  completedSteps: ScenarioStepResult[];
  nextStepIndex: number;
  finished: boolean;
  passed: boolean;
}

export function createScenarioSession(scenarioId: ScenarioId, seedOverride?: number): ScenarioSession {
  const scenario = BALZAALI_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new Error(`Unknown scenario: ${scenarioId}`);
  }
  const seed = seedOverride ?? scenario.defaultSeed;
  const runtime = makeBaseRuntime(seed);
  scenario.setup(runtime);
  const initialSnapshot = captureSnapshot(runtime);
  return {
    scenario,
    bundle: runtime.getRuleset(),
    runtime,
    seed,
    initialSnapshot,
    completedSteps: [],
    nextStepIndex: 0,
    finished: false,
    passed: false,
  };
}

export function stepScenarioSession(session: ScenarioSession): ScenarioStepResult | null {
  if (session.finished || session.nextStepIndex >= session.scenario.steps.length) {
    return null;
  }
  const idx = session.nextStepIndex;
  const stepDef = session.scenario.steps[idx];
  const before = captureSnapshot(session.runtime);
  const asserts: ScenarioAssertion[] = [];
  const outcome = stepDef.run({
    runtime: session.runtime,
    bundle: session.bundle,
    seed: session.seed,
    asserts,
  });
  const after = captureSnapshot(session.runtime);
  const stepPassed = asserts.every((a) => a.passed);

  const result: ScenarioStepResult = {
    stepIndex: idx,
    label: stepDef.label,
    before,
    after,
    outcome,
    assertions: asserts,
    passed: stepPassed,
  };

  session.completedSteps = [...session.completedSteps, result];
  session.nextStepIndex = idx + 1;
  if (session.nextStepIndex >= session.scenario.steps.length) {
    session.finished = true;
    session.passed = session.completedSteps.every((s) => s.passed);
  }
  return result;
}

export function runScenario(scenarioId: ScenarioId, seedOverride?: number): ScenarioRunResult {
  const session = createScenarioSession(scenarioId, seedOverride);
  while (!session.finished) {
    stepScenarioSession(session);
  }
  const finalSnapshot =
    session.completedSteps.length > 0
      ? session.completedSteps[session.completedSteps.length - 1].after
      : session.initialSnapshot;

  return {
    scenarioId: session.scenario.id,
    title: session.scenario.title,
    requirementRefs: session.scenario.requirementRefs,
    description: session.scenario.description,
    seed: session.seed,
    rulesetId: session.bundle.rulesetId,
    rulesetVersion: session.bundle.rulesetVersion ?? '1.0.0',
    runnerVersion: SCENARIO_RUNNER_VERSION,
    steps: session.completedSteps,
    passed: session.passed,
    initialSnapshot: session.initialSnapshot,
    finalSnapshot,
  };
}

export function runAllBalzaaliScenarios(seedOverride?: number): ScenarioRunResult[] {
  return BALZAALI_SCENARIOS.map((s) => runScenario(s.id, seedOverride));
}
