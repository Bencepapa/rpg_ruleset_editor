import { z } from 'zod';
import {
  CharacterSheetState,
  CharacterSheetStateSchema,
  ClassDef,
  ComputedCharacterSheet,
  ComputedItemTooltip,
  ComputedMonsterStatus,
  ItemDef,
  LocalizedText,
  MonsterInstance,
  RaceDef,
  RulesetBundle,
  SpellDef,
  StatusEffectId,
} from '../types/ruleset.types';
import { evaluateCheckFormula, RngFn, rollDiceExpression } from '../engine/dice';
import {
  applyXpWithProgression,
  calculateSpellDamageDetailed,
  computeCharacterSheet,
  computeEffectiveStats,
  computeMaxMana,
  getGenericStatMod,
  getStrDamageMod,
  isTargetImmuneToSpell,
  resolveMoraleCheck,
  resolveSavingThrow,
  resolveThac0Attack,
} from '../engine/rulesEngine';
import { executeCraft, previewCraft, CraftPreview } from '../engine/crafting';
import {
  ActionOutcome,
  CheckOutcome,
  InventoryDiffEntry,
  InventoryState,
  LevelUpOutcome,
  ResolutionTrace,
  RestOutcomeEvent,
  RpgEvent,
  TimedEffectInstance,
} from './events';

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

const INCAPACITATING_STATUSES: ReadonlyArray<StatusEffectId> = [
  'dead',
  'downed',
  'paralyzed',
  'petrified',
  'feared',
];

const SAVE_STATE_VERSION = '2.0.0';

const HydrateStateSchema = z.object({
  saveVersion: z.string().optional(),
  rulesetId: z.string().optional(),
  rulesetVersion: z.string().optional(),
  clockMs: z.number().min(0).optional(),
  party: z.array(CharacterSheetStateSchema).optional(),
  encounter: z.array(z.any()).optional(),
  inventory: z.object({
    gold: z.number().min(0),
    quantities: z.record(z.string(), z.number().int().min(0)),
    lockedItemIds: z.array(z.string()).default([]),
    workshopAvailable: z.boolean().default(false),
  }).optional(),
  cooldowns: z.record(z.string(), z.number().min(0)).optional(),
  timedEffects: z.array(z.object({
    id: z.string(),
    sourceSpellId: z.string(),
    sourceCasterId: z.string(),
    targetId: z.string(),
    effectType: z.enum(['ac_override', 'buff', 'debuff']),
    applyStatus: z.any().optional(),
    setBaseAc: z.number().optional(),
    nonStackingGroup: z.string().optional(),
    startedAtMs: z.number(),
    expiresAtMs: z.number(),
    durationSec: z.number(),
  })).optional(),
  identifiedItemIds: z.array(z.string()).optional(),
});

export interface RuntimeOptions {
  rng?: RngFn;
  initialClockMs?: number;
}

export interface HydrateResult {
  ok: boolean;
  versionMismatch: boolean;
  rulesetMismatch: boolean;
  error?: string;
}

export class RpgRuntime {
  private bundle: RulesetBundle;
  private party: CharacterSheetState[] = [];
  private encounter: MonsterInstance[] = [];
  private inventory: InventoryState = {
    gold: 0,
    quantities: {},
    lockedItemIds: [],
    workshopAvailable: false,
  };
  private cooldowns: Record<string, number> = {};
  private timedEffects: TimedEffectInstance[] = [];
  private clockMs = 0;
  private effectSeq = 1;
  private identifiedItemIds = new Set<string>();
  private rng: RngFn;
  private listeners = new Set<() => void>();

  constructor(bundle: RulesetBundle, rngOrOptions: RngFn | RuntimeOptions = Math.random) {
    this.bundle = deepClone(bundle);
    if (typeof rngOrOptions === 'function') {
      this.rng = rngOrOptions;
    } else {
      this.rng = rngOrOptions.rng ?? Math.random;
      this.clockMs = rngOrOptions.initialClockMs ?? 0;
    }
    if (this.bundle.partyPresets.length > 0) {
      const preset = this.bundle.partyPresets[0];
      this.loadParty(preset.members);
      if (preset.initialInventory) {
        this.setInventory({
          gold: preset.initialInventory.gold,
          quantities: { ...preset.initialInventory.quantities },
          lockedItemIds: [...(preset.initialInventory.lockedItemIds ?? [])],
          workshopAvailable: preset.initialInventory.workshopAvailable ?? false,
        });
      }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  // 1. Hot-Reload, Clock & Live Debug Overrides
  reloadRuleset(bundle: RulesetBundle): void {
    this.bundle = deepClone(bundle);
    this.notify();
  }

  getRuleset(): RulesetBundle {
    return this.bundle;
  }

  getClockMs(): number {
    return this.clockMs;
  }

  advanceTime(deltaMs: number): RpgEvent[] {
    if (deltaMs < 0) return [];
    this.clockMs += deltaMs;
    const events: RpgEvent[] = [];
    const surviving: TimedEffectInstance[] = [];

    for (const eff of this.timedEffects) {
      if (eff.expiresAtMs <= this.clockMs) {
        if (eff.applyStatus) {
          const member = this.party.find((m) => m.id === eff.targetId);
          if (member && member.activeStatuses.includes(eff.applyStatus)) {
            const stillHasStatus = surviving.some(
              (s) => s.targetId === eff.targetId && s.applyStatus === eff.applyStatus
            );
            if (!stillHasStatus) {
              member.activeStatuses = member.activeStatuses.filter((st) => st !== eff.applyStatus);
              events.push({
                type: 'STATUS_REMOVED',
                targetId: member.id,
                status: eff.applyStatus,
                expired: true,
              });
            }
          }
          const monster = this.encounter.find((m) => m.instanceId === eff.targetId);
          if (monster && monster.activeStatuses.includes(eff.applyStatus)) {
            monster.activeStatuses = monster.activeStatuses.filter((st) => st !== eff.applyStatus);
            events.push({
              type: 'STATUS_REMOVED',
              targetId: monster.instanceId,
              status: eff.applyStatus,
              expired: true,
            });
          }
        }
      } else {
        surviving.push(eff);
      }
    }

    this.timedEffects = surviving;
    this.notify();
    return events;
  }

  getNextScheduledEventMs(): number | null {
    const futureTimes: number[] = [];
    for (const until of Object.values(this.cooldowns)) {
      if (until > this.clockMs) futureTimes.push(until - this.clockMs);
    }
    for (const eff of this.timedEffects) {
      if (eff.expiresAtMs > this.clockMs) futureTimes.push(eff.expiresAtMs - this.clockMs);
    }
    if (futureTimes.length === 0) return null;
    return Math.min(...futureTimes);
  }

  getCooldownRemainingMs(casterId: string, spellId: string): number {
    const key = `${casterId}:${spellId}`;
    const until = this.cooldowns[key] ?? 0;
    return Math.max(0, until - this.clockMs);
  }

  getActiveTimedEffects(targetId?: string): TimedEffectInstance[] {
    const active = this.timedEffects.filter((e) => e.expiresAtMs > this.clockMs);
    return targetId ? active.filter((e) => e.targetId === targetId) : active;
  }

  getActiveParty(): CharacterSheetState[] {
    return this.party;
  }

  getActiveEncounter(): MonsterInstance[] {
    return this.encounter;
  }

  getInventory(): InventoryState {
    return deepClone(this.inventory);
  }

  setInventory(inv: Partial<InventoryState>): void {
    this.inventory = {
      gold: inv.gold ?? this.inventory.gold,
      quantities: inv.quantities ? { ...inv.quantities } : { ...this.inventory.quantities },
      lockedItemIds: inv.lockedItemIds ? [...inv.lockedItemIds] : [...this.inventory.lockedItemIds],
      workshopAvailable: inv.workshopAvailable ?? this.inventory.workshopAvailable,
    };
    this.notify();
  }

  addItem(itemId: string, quantity: number): void {
    if (quantity === 0) return;
    const current = this.inventory.quantities[itemId] ?? 0;
    this.inventory.quantities[itemId] = Math.max(0, current + quantity);
    this.notify();
  }

  setWorkshopAvailable(available: boolean): void {
    this.inventory.workshopAvailable = available;
    this.notify();
  }

  toggleItemLock(itemId: string, locked: boolean): void {
    const set = new Set(this.inventory.lockedItemIds);
    if (locked) set.add(itemId);
    else set.delete(itemId);
    this.inventory.lockedItemIds = Array.from(set);
    this.notify();
  }

  patchActiveMember(memberId: string, patch: Partial<CharacterSheetState>): void {
    const idx = this.party.findIndex((m) => m.id === memberId);
    if (idx === -1) return;
    this.party[idx] = {
      ...this.party[idx],
      ...deepClone(patch),
    };
    this.notify();
  }

  patchMonsterInstance(
    instanceId: string,
    patch: Partial<Pick<MonsterInstance, 'currentHp' | 'maxHp' | 'row' | 'activeStatuses'>>
  ): void {
    const idx = this.encounter.findIndex((m) => m.instanceId === instanceId);
    if (idx === -1) return;
    this.encounter[idx] = {
      ...this.encounter[idx],
      ...deepClone(patch),
    };
    this.notify();
  }

  fullRestoreParty(): void {
    for (const member of this.party) {
      member.currentHp = member.maxHp;
      member.activeStatuses = [];
      const maxMana = computeMaxMana(this.bundle, member);
      if (maxMana > 0 || member.maxMana !== undefined) {
        member.maxMana = maxMana;
        member.currentMana = maxMana;
      }
      const computed = computeCharacterSheet(this.bundle, member, this.timedEffects);
      const primary = this.bundle.classes.find((c) => member.classIds.includes(c.id));
      const school = primary?.spellSchool ?? 'none';
      if (school !== 'none' && member.memorizedSpellIds.length === 0) {
        const available =
          school === 'mage'
            ? member.spellbookIds
            : this.bundle.spells.filter((s) => s.school === 'cleric').map((s) => s.id);
        const refilled: string[] = [];
        for (let tierIdx = 0; tierIdx < 6; tierIdx++) {
          const cap = computed.maxSpellSlots[tierIdx];
          const tierSpells = available
            .map((sid) => this.bundle.spells.find((s) => s.id === sid))
            .filter((s): s is SpellDef => Boolean(s && s.tier === tierIdx + 1));
          if (tierSpells.length > 0) {
            for (let c = 0; c < cap; c++) {
              refilled.push(tierSpells[c % tierSpells.length].id);
            }
          }
        }
        member.memorizedSpellIds = refilled;
      }
    }
    this.cooldowns = {};
    this.timedEffects = [];
    this.notify();
  }

  // 2. Discovery & UI Inspection
  getCatalog(): { classes: ClassDef[]; races: RaceDef[]; spells: SpellDef[]; items: ItemDef[] } {
    return {
      classes: this.bundle.classes,
      races: this.bundle.races,
      spells: this.bundle.spells,
      items: this.bundle.items,
    };
  }

  getCharacterSheet(memberId: string): ComputedCharacterSheet {
    const member = this.party.find((m) => m.id === memberId);
    if (!member) {
      throw new Error(`Character not found: ${memberId}`);
    }
    return computeCharacterSheet(this.bundle, member, this.getActiveTimedEffects(member.id));
  }

  getMonsterStatus(instanceId: string): ComputedMonsterStatus {
    const instance = this.encounter.find((m) => m.instanceId === instanceId);
    if (!instance) {
      throw new Error(`Monster instance not found: ${instanceId}`);
    }
    const effectiveAc = instance.ac + (instance.activeStatuses.includes('paralyzed') ? 4 : 0);
    return {
      instance,
      effectiveAc,
      effectiveThac0: instance.thac0,
      isAlive: instance.currentHp > 0 && !instance.moraleBroken,
    };
  }

  markItemIdentified(itemId: string): void {
    this.identifiedItemIds.add(itemId);
  }

  inspectItem(itemId: string): ComputedItemTooltip {
    const item = this.bundle.items.find((i) => i.id === itemId);
    if (!item) {
      throw new Error(`Item not found: ${itemId}`);
    }
    const isIdentified = item.identifiedByDefault || this.identifiedItemIds.has(item.id);
    const summaryLines: string[] = [];
    if (item.weaponStats) {
      const bonusStr = isIdentified && item.weaponStats.magicBonus !== 0
        ? ` (+${item.weaponStats.magicBonus})`
        : '';
      summaryLines.push(`Damage: ${item.weaponStats.damageDice}${bonusStr} ${item.weaponStats.damageType}`);
    }
    if (item.armorStats?.baseAc !== undefined) {
      summaryLines.push(`Base AC: ${item.armorStats.baseAc}`);
    }
    if (item.armorStats?.acBonus !== undefined) {
      summaryLines.push(
        isIdentified ? `AC Bonus: ${item.armorStats.acBonus >= 0 ? '+' : ''}${item.armorStats.acBonus}` : 'AC Bonus: ?'
      );
    }
    if (isIdentified && item.cursed) {
      summaryLines.push('Cursed');
    }

    return {
      item,
      isIdentified,
      displayMagicBonus: isIdentified ? (item.weaponStats?.magicBonus ?? item.armorStats?.acBonus ?? 0) : null,
      summaryLines,
    };
  }

  // 3. Session & Encounter Management
  loadParty(members: CharacterSheetState[]): void {
    this.party = deepClone(members).map((m) => {
      const maxMana = computeMaxMana(this.bundle, m);
      if (m.maxMana === undefined && maxMana > 0) m.maxMana = maxMana;
      if (m.currentMana === undefined && maxMana > 0) m.currentMana = maxMana;
      return m;
    });
    this.cooldowns = {};
    this.timedEffects = [];
    this.notify();
  }

  swapFormation(memberAId: string, memberBId: string): void {
    const idxA = this.party.findIndex((m) => m.id === memberAId);
    const idxB = this.party.findIndex((m) => m.id === memberBId);
    if (idxA === -1 || idxB === -1) return;
    const tempRow = this.party[idxA].row;
    this.party[idxA].row = this.party[idxB].row;
    this.party[idxB].row = tempRow;
    const temp = this.party[idxA];
    this.party[idxA] = this.party[idxB];
    this.party[idxB] = temp;
    this.notify();
  }

  spawnEncounter(monsterIds: string[]): MonsterInstance[] {
    this.encounter = monsterIds
      .map((id, idx) => {
        const def = this.bundle.monsters.find((m) => m.id === id);
        if (!def) return null;
        const maxHp = Math.max(1, rollDiceExpression(def.maxHpDice, this.rng).total);
        return {
          instanceId: `${def.id}_${idx + 1}`,
          monsterId: def.id,
          name: def.name,
          isUndead: def.isUndead,
          currentHp: maxHp,
          maxHp,
          ac: def.baseAc,
          thac0: def.thac0,
          morale: def.morale,
          moraleBroken: false,
          xpReward: def.xpReward,
          row: idx < 2 ? 'front' : 'back',
          activeStatuses: [],
          resistances: { ...def.resistances },
          attacks: deepClone(def.attacks),
          spellIds: def.spellIds ? [...def.spellIds] : undefined,
        } as MonsterInstance;
      })
      .filter((m): m is MonsterInstance => Boolean(m));
    this.notify();
    return this.encounter;
  }

  restParty(): RestOutcomeEvent[] {
    const outcomes: RestOutcomeEvent[] = [];
    const regenFraction = this.bundle.globalRules.manaConfig?.restRegenFraction ?? 0.5;
    for (const member of this.party) {
      if (member.activeStatuses.includes('dead') || member.currentHp <= 0) continue;
      const beforeHp = member.currentHp;
      member.currentHp = Math.min(member.maxHp, member.currentHp + Math.max(1, Math.floor(member.maxHp * 0.25)));
      member.activeStatuses = member.activeStatuses.filter((s) => s !== 'feared' && s !== 'blinded');

      const maxMana = computeMaxMana(this.bundle, member);
      const beforeMana = member.currentMana ?? maxMana;
      const gainMana = maxMana > 0 ? Math.max(1, Math.floor(maxMana * regenFraction)) : 0;
      const nextMana = maxMana > 0 ? Math.min(maxMana, beforeMana + gainMana) : 0;
      member.maxMana = maxMana;
      member.currentMana = nextMana;

      outcomes.push({
        memberId: member.id,
        memberName: member.name,
        hpRecovered: member.currentHp - beforeHp,
        manaRecovered: nextMana - beforeMana,
        currentMana: nextMana,
        maxMana,
        memorizedCount: member.memorizedSpellIds.length,
      });
    }
    this.notify();
    return outcomes;
  }

  // --- Shared Action Validation Helpers (R01-R03) ---
  private checkCharacterCanAct(member: CharacterSheetState): {
    ok: boolean;
    message?: string;
    messageLocalized?: LocalizedText;
  } {
    if (member.currentHp <= 0 || member.activeStatuses.includes('dead')) {
      return {
        ok: false,
        message: `${member.name} is dead or incapacitated and cannot act.`,
        messageLocalized: {
          en: `${member.name} is dead or incapacitated and cannot act.`,
          hu: `${member.name} harcképtelen vagy halott, nem tud cselekedni.`,
        },
      };
    }
    const blocking = member.activeStatuses.find((st) => INCAPACITATING_STATUSES.includes(st));
    if (blocking) {
      return {
        ok: false,
        message: `${member.name} cannot act while ${blocking}.`,
        messageLocalized: {
          en: `${member.name} cannot act while ${blocking}.`,
          hu: `${member.name} nem tud cselekedni (${blocking}).`,
        },
      };
    }
    return { ok: true };
  }

  private resolveSpellComponentRequirements(spell: SpellDef): Array<{ itemId: string; quantity: number }> {
    const totals = new Map<string, number>();

    if (spell.magicTag !== 'energy' && spell.componentTier !== 'none') {
      let tier: 'common' | 'uncommon' | 'rare' | undefined = spell.componentTier;

      if (!tier && this.bundle.globalRules.spellcastingMode === 'balzaali') {
        if (spell.tier <= 2) tier = 'common';
        else if (spell.tier <= 4) tier = 'uncommon';
        else tier = 'rare';
      }

      if (tier) {
        const tierMap = this.bundle.globalRules.tierComponentMap as Record<string, string | undefined> | undefined;
        const mappedId =
          tierMap?.[String(spell.tier)] ??
          this.bundle.items.find((i) => i.category === 'resource' && i.componentTier === tier)?.id;
        if (mappedId) {
          totals.set(mappedId, (totals.get(mappedId) ?? 0) + 1);
        }
      }
    }

    if (spell.extraComponents) {
      for (const extra of spell.extraComponents) {
        totals.set(extra.itemId, (totals.get(extra.itemId) ?? 0) + extra.quantity);
      }
    }

    return Array.from(totals.entries()).map(([itemId, quantity]) => ({ itemId, quantity }));
  }

  private validateSpellTargets(
    caster: CharacterSheetState,
    spell: SpellDef,
    rawTargetIds: string[]
  ): {
    ok: boolean;
    errorCode?: ActionOutcome['errorCode'];
    message?: string;
    messageLocalized?: LocalizedText;
    targets: Array<{ kind: 'ally'; ally: CharacterSheetState } | { kind: 'monster'; monster: MonsterInstance }>;
  } {
    if (!rawTargetIds || rawTargetIds.length === 0) {
      return {
        ok: false,
        errorCode: 'TARGET_NOT_FOUND',
        message: 'No targets specified.',
        messageLocalized: { en: 'No targets specified.', hu: 'Nincs megadott célpont.' },
        targets: [],
      };
    }

    const seen = new Set<string>();
    for (const id of rawTargetIds) {
      if (seen.has(id)) {
        return {
          ok: false,
          errorCode: 'DUPLICATE_TARGET',
          message: `Duplicate target "${id}" is not allowed.`,
          messageLocalized: {
            en: `Duplicate target "${id}" is not allowed.`,
            hu: `Duplikált célpont nem engedélyezett: "${id}".`,
          },
          targets: [],
        };
      }
      seen.add(id);
    }

    const scope = spell.targetScope;
    const isAllyScope = scope === 'self' || scope === 'single_ally' || scope === 'all_allies';
    const isSingleScope = scope === 'self' || scope === 'single_ally' || scope === 'single_enemy';

    if (isSingleScope && rawTargetIds.length !== 1) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET_SCOPE',
        message: `${spell.name.en} requires exactly 1 target (${scope}).`,
        messageLocalized: {
          en: `${spell.name.en} requires exactly 1 target (${scope}).`,
          hu: `A(z) ${spell.name.hu} pontosan 1 célpontot igényel (${scope}).`,
        },
        targets: [],
      };
    }

    const targets: Array<{ kind: 'ally'; ally: CharacterSheetState } | { kind: 'monster'; monster: MonsterInstance }> = [];

    for (const id of rawTargetIds) {
      const ally = this.party.find((m) => m.id === id);
      const monster = this.encounter.find((m) => m.instanceId === id);

      if (!ally && !monster) {
        return {
          ok: false,
          errorCode: 'TARGET_NOT_FOUND',
          message: `Target "${id}" not found.`,
          messageLocalized: { en: `Target "${id}" not found.`, hu: `A célpont nem található: "${id}".` },
          targets: [],
        };
      }

      if (scope === 'self' && id !== caster.id) {
        return {
          ok: false,
          errorCode: 'INVALID_TARGET_SCOPE',
          message: `${spell.name.en} can only target the caster.`,
          messageLocalized: {
            en: `${spell.name.en} can only target the caster.`,
            hu: `A(z) ${spell.name.hu} csak saját magadra varázsolható.`,
          },
          targets: [],
        };
      }

      if (isAllyScope && !ally) {
        return {
          ok: false,
          errorCode: 'INVALID_TARGET_SCOPE',
          message: `${spell.name.en} can only target allies.`,
          messageLocalized: {
            en: `${spell.name.en} can only target allies.`,
            hu: `A(z) ${spell.name.hu} csak szövetségesre varázsolható.`,
          },
          targets: [],
        };
      }

      if (!isAllyScope && !monster) {
        return {
          ok: false,
          errorCode: 'INVALID_TARGET_SCOPE',
          message: `${spell.name.en} can only target enemies.`,
          messageLocalized: {
            en: `${spell.name.en} can only target enemies.`,
            hu: `A(z) ${spell.name.hu} csak ellenségre varázsolható.`,
          },
          targets: [],
        };
      }

      if (ally) targets.push({ kind: 'ally', ally });
      else if (monster) targets.push({ kind: 'monster', monster });
    }

    return { ok: true, targets };
  }

  // 4. Gameplay Actions
  performAttack(req: { attackerId: string; targetId: string; hand?: 'main' | 'off' }): ActionOutcome {
    const events: RpgEvent[] = [];
    const partyAttacker = this.party.find((m) => m.id === req.attackerId);
    const monsterAttacker = this.encounter.find((m) => m.instanceId === req.attackerId);
    const partyTarget = this.party.find((m) => m.id === req.targetId);
    const monsterTarget = this.encounter.find((m) => m.instanceId === req.targetId);

    if (!partyAttacker && !monsterAttacker) {
      return { ok: false, errorCode: 'ACTOR_NOT_FOUND', events };
    }
    if (!partyTarget && !monsterTarget) {
      return { ok: false, errorCode: 'TARGET_NOT_FOUND', events };
    }

    if (partyAttacker && monsterTarget) {
      const gate = this.checkCharacterCanAct(partyAttacker);
      if (!gate.ok) {
        return {
          ok: false,
          errorCode: 'ACTOR_UNABLE',
          message: gate.message,
          messageLocalized: gate.messageLocalized,
          events,
        };
      }
      const sheet = computeCharacterSheet(this.bundle, partyAttacker, this.getActiveTimedEffects(partyAttacker.id));
      const slot = req.hand === 'off' ? 'off_hand' : 'main_hand';
      const weaponId = partyAttacker.equipped[slot] ?? partyAttacker.equipped.main_hand;
      const weapon = weaponId ? this.bundle.items.find((i) => i.id === weaponId) : undefined;
      const damageDice = weapon?.weaponStats?.damageDice ?? '1d4';
      const damageType = weapon?.weaponStats?.damageType ?? 'bludgeoning';
      const magicBonus = weapon?.weaponStats?.magicBonus ?? 0;

      const targetStatus = this.getMonsterStatus(monsterTarget.instanceId);
      const res = resolveThac0Attack(
        {
          modifiedThac0: sheet.modifiedThac0,
          effectiveTargetAc: targetStatus.effectiveAc,
          damageDice,
          damageType,
          strDamageMod: sheet.strDamageMod,
          weaponMagicBonus: magicBonus,
          targetResistances: monsterTarget.resistances,
          critHitD20: this.bundle.globalRules.critHitD20,
          critMissD20: this.bundle.globalRules.critMissD20,
        },
        this.rng
      );

      const trace: ResolutionTrace = {
        action: 'attack',
        actorId: partyAttacker.id,
        targetIds: [monsterTarget.instanceId],
        clockMs: this.clockMs,
        formula: `THAC0 ${sheet.modifiedThac0} vs AC ${targetStatus.effectiveAc} (${damageDice})`,
        requiresHitRoll: true,
        rolls: [
          {
            label: 'Attack d20',
            expression: '1d20',
            rawSummary: `[${res.d20Roll}] (need >= ${res.requiredRoll})`,
            total: res.d20Roll,
          },
        ],
        modifiers: [
          { label: 'THAC0', value: sheet.modifiedThac0 },
          { label: 'Target AC', value: targetStatus.effectiveAc },
          { label: 'STR Dmg Mod', value: sheet.strDamageMod },
          { label: 'Magic Bonus', value: magicBonus },
        ],
        inventoryDiff: [],
      };

      if (!res.hit) {
        events.push({
          type: 'MISS',
          sourceId: partyAttacker.id,
          targetId: monsterTarget.instanceId,
          d20Roll: res.d20Roll,
          requiredRoll: res.requiredRoll,
          isCritMiss: res.isCritMiss,
        });
        return { ok: true, events, trace };
      }

      trace.rolls.push({
        label: 'Damage',
        expression: damageDice,
        rawSummary: String(res.rawDamage),
        total: res.finalDamage,
      });

      const prevHalf = monsterTarget.currentHp > monsterTarget.maxHp * 0.5;
      monsterTarget.currentHp = Math.max(0, monsterTarget.currentHp - res.finalDamage);
      const defeated = monsterTarget.currentHp === 0;
      events.push({
        type: 'DAMAGE',
        sourceId: partyAttacker.id,
        targetId: monsterTarget.instanceId,
        amount: res.finalDamage,
        damageType,
        isCrit: res.isCrit,
        targetRemainingHp: monsterTarget.currentHp,
        targetDefeated: defeated,
      });

      if (!defeated && prevHalf && monsterTarget.currentHp <= monsterTarget.maxHp * 0.5) {
        const moraleRes = resolveMoraleCheck(
          monsterTarget.morale,
          this.bundle.globalRules.moraleCheckDice,
          this.rng
        );
        if (moraleRes.broken) {
          monsterTarget.moraleBroken = true;
        }
        events.push({
          type: moraleRes.broken ? 'MORALE_BROKEN' : 'MORALE_CHECK',
          targetId: monsterTarget.instanceId,
          roll2d6: moraleRes.roll2d6,
          moraleThreshold: monsterTarget.morale,
          broken: moraleRes.broken,
        });
      }

      this.notify();
      return { ok: true, events, trace };
    }

    if (monsterAttacker && partyTarget) {
      if (
        monsterAttacker.currentHp <= 0 ||
        monsterAttacker.moraleBroken ||
        monsterAttacker.activeStatuses.some((st) => INCAPACITATING_STATUSES.includes(st))
      ) {
        return {
          ok: false,
          errorCode: 'ACTOR_UNABLE',
          message: `${monsterAttacker.name.en} cannot act.`,
          messageLocalized: {
            en: `${monsterAttacker.name.en} cannot act.`,
            hu: `${monsterAttacker.name.hu} harcképtelen, nem tud támadni.`,
          },
          events,
        };
      }
      if (partyTarget.currentHp <= 0 || partyTarget.activeStatuses.includes('dead')) {
        return {
          ok: false,
          errorCode: 'TARGET_NOT_FOUND',
          message: `${partyTarget.name} is already defeated.`,
          messageLocalized: {
            en: `${partyTarget.name} is already defeated.`,
            hu: `${partyTarget.name} már harcképtelen.`,
          },
          events,
        };
      }
      const attack = monsterAttacker.attacks[0] ?? {
        name: { en: 'Strike', hu: 'Csapás' },
        damageDice: '1d6',
        damageType: 'bludgeoning' as const,
        attackSpeedMs: 1500,
      };
      const targetSheet = computeCharacterSheet(this.bundle, partyTarget, this.getActiveTimedEffects(partyTarget.id));
      const res = resolveThac0Attack(
        {
          modifiedThac0: monsterAttacker.thac0,
          effectiveTargetAc: targetSheet.effectiveAc,
          damageDice: attack.damageDice,
          damageType: attack.damageType,
          strDamageMod: 0,
          weaponMagicBonus: 0,
          targetResistances: {},
          critHitD20: this.bundle.globalRules.critHitD20,
          critMissD20: this.bundle.globalRules.critMissD20,
        },
        this.rng
      );

      const trace: ResolutionTrace = {
        action: 'attack',
        actorId: monsterAttacker.instanceId,
        targetIds: [partyTarget.id],
        clockMs: this.clockMs,
        formula: `THAC0 ${monsterAttacker.thac0} vs AC ${targetSheet.effectiveAc} (${attack.damageDice})`,
        requiresHitRoll: true,
        rolls: [
          {
            label: 'Attack d20',
            expression: '1d20',
            rawSummary: `[${res.d20Roll}] (need >= ${res.requiredRoll})`,
            total: res.d20Roll,
          },
        ],
        modifiers: [
          { label: 'THAC0', value: monsterAttacker.thac0 },
          { label: 'Target AC', value: targetSheet.effectiveAc },
        ],
        inventoryDiff: [],
      };

      if (!res.hit) {
        events.push({
          type: 'MISS',
          sourceId: monsterAttacker.instanceId,
          targetId: partyTarget.id,
          d20Roll: res.d20Roll,
          requiredRoll: res.requiredRoll,
          isCritMiss: res.isCritMiss,
        });
        return { ok: true, events, trace };
      }

      trace.rolls.push({
        label: attack.name.en,
        expression: attack.damageDice,
        rawSummary: String(res.rawDamage),
        total: res.finalDamage,
      });

      partyTarget.currentHp = Math.max(0, partyTarget.currentHp - res.finalDamage);
      const defeated = partyTarget.currentHp === 0;
      if (defeated && !partyTarget.activeStatuses.includes('downed')) {
        partyTarget.activeStatuses.push('downed');
      }
      events.push({
        type: 'DAMAGE',
        sourceId: monsterAttacker.instanceId,
        targetId: partyTarget.id,
        amount: res.finalDamage,
        damageType: attack.damageType,
        isCrit: res.isCrit,
        targetRemainingHp: partyTarget.currentHp,
        targetDefeated: defeated,
      });

      this.notify();
      return { ok: true, events, trace };
    }

    return { ok: false, errorCode: 'TARGET_NOT_FOUND', events };
  }

  performMonsterCast(req: {
    monsterInstanceId: string;
    spellId: string;
    targetIds: string[];
  }): ActionOutcome {
    const events: RpgEvent[] = [];
    const monster = this.encounter.find((m) => m.instanceId === req.monsterInstanceId);
    if (!monster) {
      return { ok: false, errorCode: 'ACTOR_NOT_FOUND', events };
    }
    if (
      monster.currentHp <= 0 ||
      monster.moraleBroken ||
      monster.activeStatuses.some((st) => INCAPACITATING_STATUSES.includes(st))
    ) {
      return {
        ok: false,
        errorCode: 'ACTOR_UNABLE',
        message: `${monster.name.en} cannot cast.`,
        messageLocalized: {
          en: `${monster.name.en} cannot cast.`,
          hu: `${monster.name.hu} harcképtelen, nem tud varázsolni.`,
        },
        events,
      };
    }

    const spell = this.bundle.spells.find((s) => s.id === req.spellId);
    if (!spell) {
      return { ok: false, errorCode: 'SPELL_NOT_FOUND', events };
    }

    const targets = req.targetIds
      .map((tid) => this.party.find((p) => p.id === tid))
      .filter((p): p is CharacterSheetState => Boolean(p && p.currentHp > 0 && !p.activeStatuses.includes('dead')));

    if (targets.length === 0) {
      return {
        ok: false,
        errorCode: 'TARGET_NOT_FOUND',
        message: 'No valid living hero target.',
        messageLocalized: { en: 'No valid living hero target.', hu: 'Nincs élő célpont a csapatban.' },
        events,
      };
    }

    const monDef = this.bundle.monsters.find((m) => m.id === monster.monsterId);
    const casterLevel = Math.max(1, monDef?.levelOrHd ?? 1);

    const trace: ResolutionTrace = {
      action: 'cast_spell',
      actorId: monster.instanceId,
      targetIds: targets.map((t) => t.id),
      clockMs: this.clockMs,
      formula: spell.formula.dice ?? spell.formula.effectType,
      requiresHitRoll: false,
      rolls: [],
      modifiers: [],
      inventoryDiff: [],
    };

    events.push({
      type: 'SPELL_CAST',
      casterId: monster.instanceId,
      spellId: spell.id,
      spellName: spell.name,
      source: 'balzaali',
      manaSpent: 0,
      targetIds: targets.map((t) => t.id),
    });

    for (const target of targets) {
      if (spell.formula.saveNegates) {
        const dc = spell.formula.saveDc ?? 12 + spell.tier;
        const maxLvl = Math.max(...Object.values(target.levels), 1);
        const save = resolveSavingThrow(maxLvl, dc, this.rng);
        trace.rolls.push({
          label: `Saving Throw (${target.name})`,
          expression: `1d20+${save.bonus}`,
          rawSummary: `[${save.d20}] + ${save.bonus} vs DC ${save.targetDc}`,
          total: save.total,
        });
        trace.saveRoll = {
          targetId: target.id,
          roll: save.total,
          targetDc: save.targetDc,
          negated: save.saved,
        };
        if (save.saved) {
          if (spell.formula.applyStatus) {
            events.push({
              type: 'STATUS_APPLIED',
              targetId: target.id,
              status: spell.formula.applyStatus,
              resisted: true,
            });
          }
          continue;
        }
      }

      if (spell.formula.effectType === 'damage' && spell.formula.dice) {
        const dmg = calculateSpellDamageDetailed(spell, casterLevel, {}, this.rng);
        trace.formula = dmg.formula;
        trace.rolls.push(...dmg.rolls);
        target.currentHp = Math.max(0, target.currentHp - dmg.finalDamage);
        const defeated = target.currentHp === 0;
        if (defeated && !target.activeStatuses.includes('downed')) {
          target.activeStatuses.push('downed');
        }
        events.push({
          type: 'DAMAGE',
          sourceId: monster.instanceId,
          targetId: target.id,
          amount: dmg.finalDamage,
          damageType: spell.formula.damageType ?? 'magic',
          isCrit: false,
          targetRemainingHp: target.currentHp,
          targetDefeated: defeated,
        });
      }

      if (spell.formula.applyStatus) {
        if (!target.activeStatuses.includes(spell.formula.applyStatus)) {
          target.activeStatuses.push(spell.formula.applyStatus);
        }
        if (spell.formula.durationSec && spell.formula.durationSec > 0) {
          const effId = `eff_${this.effectSeq++}`;
          this.timedEffects.push({
            id: effId,
            sourceSpellId: spell.id,
            sourceCasterId: monster.instanceId,
            targetId: target.id,
            effectType: spell.formula.effectType === 'ac_override' ? 'ac_override' : 'debuff',
            applyStatus: spell.formula.applyStatus,
            setBaseAc: spell.formula.setBaseAc,
            nonStackingGroup: spell.formula.nonStackingGroup,
            startedAtMs: this.clockMs,
            expiresAtMs: this.clockMs + spell.formula.durationSec * 1000,
            durationSec: spell.formula.durationSec,
          });
        }
        events.push({ type: 'STATUS_APPLIED', targetId: target.id, status: spell.formula.applyStatus });
      }
    }

    this.notify();
    return { ok: true, events, trace };
  }

  castSpell(req: {
    casterId: string;
    spellId: string;
    targetIds: string[];
    source?: 'memorized' | 'balzaali' | 'scroll';
    scrollItemId?: string;
  }): ActionOutcome {
    const events: RpgEvent[] = [];

    // 1. Caster & ability check (R01)
    const caster = this.party.find((m) => m.id === req.casterId);
    if (!caster) {
      return {
        ok: false,
        errorCode: 'ACTOR_NOT_FOUND',
        message: `Caster "${req.casterId}" not found.`,
        messageLocalized: { en: `Caster "${req.casterId}" not found.`, hu: `A varázsló nem található.` },
        events,
      };
    }

    const actorGate = this.checkCharacterCanAct(caster);
    if (!actorGate.ok) {
      return {
        ok: false,
        errorCode: 'ACTOR_UNABLE',
        message: actorGate.message,
        messageLocalized: actorGate.messageLocalized,
        events,
      };
    }

    // 2. Spell existence & row check
    const spell = this.bundle.spells.find((s) => s.id === req.spellId);
    if (!spell) {
      return {
        ok: false,
        errorCode: 'SPELL_NOT_FOUND',
        message: `Spell "${req.spellId}" not found.`,
        messageLocalized: { en: `Spell "${req.spellId}" not found.`, hu: `Ismeretlen varázslat: "${req.spellId}".` },
        events,
      };
    }

    if (spell.requiresFrontRow && caster.row !== 'front') {
      return {
        ok: false,
        errorCode: 'INVALID_ROW',
        message: `${spell.name.en} requires the caster to stand in the front row.`,
        messageLocalized: {
          en: `${spell.name.en} requires the caster to stand in the front row.`,
          hu: `A(z) ${spell.name.hu} használatához az első sorban kell állni.`,
        },
        events,
      };
    }

    // 3. Target & scope validation BEFORE any mutation or RNG roll (R02 & R03)
    const targetValidation = this.validateSpellTargets(caster, spell, req.targetIds);
    if (!targetValidation.ok) {
      return {
        ok: false,
        errorCode: targetValidation.errorCode,
        message: targetValidation.message,
        messageLocalized: targetValidation.messageLocalized,
        events,
      };
    }

    // 4. Resolve casting source mode & verify knowledge/memorization/scroll ownership
    const rulesetMode = this.bundle.globalRules.spellcastingMode ?? 'memorized';
    const effectiveSource: 'memorized' | 'balzaali' | 'scroll' =
      req.source ?? (rulesetMode === 'balzaali' ? 'balzaali' : 'memorized');

    let memorizedIdx = -1;
    if (effectiveSource === 'memorized') {
      memorizedIdx = caster.memorizedSpellIds.indexOf(spell.id);
      if (memorizedIdx === -1) {
        return {
          ok: false,
          errorCode: 'SPELL_NOT_MEMORIZED',
          message: `${spell.name.en} is not memorized.`,
          messageLocalized: {
            en: `${spell.name.en} is not memorized.`,
            hu: `A(z) ${spell.name.hu} nincs memorizálva.`,
          },
          events,
        };
      }
    } else if (effectiveSource === 'balzaali') {
      const known = caster.learnedSpellIds ?? caster.spellbookIds;
      if (!known.includes(spell.id)) {
        return {
          ok: false,
          errorCode: 'SPELL_NOT_LEARNED',
          message: `${caster.name} has not learned ${spell.name.en}.`,
          messageLocalized: {
            en: `${caster.name} has not learned ${spell.name.en}.`,
            hu: `${caster.name} még nem tanulta meg: ${spell.name.hu}.`,
          },
          events,
        };
      }
    }

    // 5. Cooldown check (B04, T05)
    const scrollCooldownExempt = this.bundle.globalRules.scrollRules?.cooldownExempt ?? true;
    const checkCooldown = effectiveSource !== 'scroll' || !scrollCooldownExempt;
    const cooldownMs = spell.cooldownMs ?? (spell.cooldownSec !== undefined ? spell.cooldownSec * 1000 : 0);
    if (checkCooldown && cooldownMs > 0) {
      const remaining = this.getCooldownRemainingMs(caster.id, spell.id);
      if (remaining > 0) {
        const secStr = (remaining / 1000).toFixed(1);
        return {
          ok: false,
          errorCode: 'ON_COOLDOWN',
          message: `${spell.name.en} is on cooldown (${secStr}s remaining).`,
          messageLocalized: {
            en: `${spell.name.en} is on cooldown (${secStr}s remaining).`,
            hu: `A(z) ${spell.name.hu} még töltődik (${secStr} mp hátra).`,
          },
          events,
        };
      }
    }

    // 6. Mana check (B01, B02, T01, T02, T06)
    const scrollManaExempt = this.bundle.globalRules.scrollRules?.manaExempt ?? true;
    const manaCost = effectiveSource === 'scroll' && scrollManaExempt ? 0 : (spell.manaCost ?? 0);
    const maxMana = computeMaxMana(this.bundle, caster);
    const currentMana = caster.currentMana ?? maxMana;
    if (manaCost > 0 && currentMana < manaCost) {
      return {
        ok: false,
        errorCode: 'INSUFFICIENT_MANA',
        message: `Insufficient mana for ${spell.name.en}: ${currentMana}/${manaCost}.`,
        messageLocalized: {
          en: `Insufficient mana for ${spell.name.en}: ${currentMana}/${manaCost}.`,
          hu: `Nincs elég mana a(z) ${spell.name.hu} elmondásához (${currentMana}/${manaCost}).`,
        },
        events,
      };
    }

    // 7. Component cost check (B03, T03, T04, T06)
    const scrollComponentsExempt = this.bundle.globalRules.scrollRules?.componentsExempt ?? true;
    const requiredComponents =
      effectiveSource === 'scroll' && scrollComponentsExempt
        ? []
        : this.resolveSpellComponentRequirements(spell);

    for (const reqComp of requiredComponents) {
      const owned = this.inventory.quantities[reqComp.itemId] ?? 0;
      if (owned < reqComp.quantity) {
        const missing = reqComp.quantity - owned;
        const itemDef = this.bundle.items.find((i) => i.id === reqComp.itemId);
        const nameEn = itemDef?.name.en ?? reqComp.itemId;
        const nameHu = itemDef?.name.hu ?? reqComp.itemId;
        return {
          ok: false,
          errorCode: 'MISSING_COMPONENTS',
          message: `Missing ${missing} ${nameEn}.`,
          messageLocalized: {
            en: `Missing ${missing} ${nameEn}.`,
            hu: `Hiányzik ${missing} ${nameHu}.`,
          },
          events,
        };
      }
    }

    // --- Validation passed! Execute single atomic transaction ---
    const inventoryDiff: InventoryDiffEntry[] = [];
    const manaBefore = currentMana;

    if (effectiveSource === 'memorized' && memorizedIdx >= 0) {
      caster.memorizedSpellIds.splice(memorizedIdx, 1);
    }

    if (manaCost > 0) {
      caster.maxMana = maxMana;
      caster.currentMana = currentMana - manaCost;
    }

    for (const reqComp of requiredComponents) {
      const before = this.inventory.quantities[reqComp.itemId] ?? 0;
      const after = before - reqComp.quantity;
      this.inventory.quantities[reqComp.itemId] = after;
      inventoryDiff.push({ itemId: reqComp.itemId, before, after, delta: after - before });
    }

    if (req.scrollItemId) {
      const before = this.inventory.quantities[req.scrollItemId] ?? 0;
      const after = before - 1;
      this.inventory.quantities[req.scrollItemId] = after;
      inventoryDiff.push({ itemId: req.scrollItemId, before, after, delta: after - before });
    }

    let appliedCooldownMs = 0;
    if (checkCooldown && cooldownMs > 0) {
      this.cooldowns[`${caster.id}:${spell.id}`] = this.clockMs + cooldownMs;
      appliedCooldownMs = cooldownMs;
    }

    events.push({
      type: 'SPELL_CAST',
      casterId: caster.id,
      spellId: spell.id,
      spellName: spell.name,
      source: effectiveSource,
      targetIds: [...req.targetIds],
      manaSpent: manaCost > 0 ? manaCost : undefined,
      componentsSpent: requiredComponents.length > 0 ? requiredComponents : undefined,
      cooldownMs: appliedCooldownMs > 0 ? appliedCooldownMs : undefined,
    });

    const primaryClassId = caster.classIds.find((cid) => {
      const c = this.bundle.classes.find((def) => def.id === cid);
      return c?.spellSchool === spell.school;
    }) ?? caster.classIds[0];
    const casterLevel = caster.levels[primaryClassId] ?? 1;

    const trace: ResolutionTrace = {
      action: 'cast_spell',
      actorId: caster.id,
      targetIds: [...req.targetIds],
      clockMs: this.clockMs,
      formula: spell.formula.dice ?? spell.formula.effectType,
      requiresHitRoll: false,
      rolls: [],
      modifiers: [
        { label: 'Caster Level', value: casterLevel },
        ...(manaCost > 0 ? [{ label: 'Mana Cost', value: -manaCost }] : []),
      ],
      manaBefore,
      manaAfter: caster.currentMana ?? currentMana,
      inventoryDiff,
      cooldownSetMs: appliedCooldownMs > 0 ? appliedCooldownMs : undefined,
    };

    // 8. Apply spell effects across validated targets
    for (const target of targetValidation.targets) {
      const ally = target.kind === 'ally' ? target.ally : undefined;
      const monster = target.kind === 'monster' ? target.monster : undefined;

      // Save negates check on hostile spells (R04)
      if (monster && spell.formula.saveNegates) {
        const monDef = this.bundle.monsters.find((m) => m.id === monster.monsterId);
        const targetHd = monDef?.levelOrHd ?? 1;
        const save = resolveSavingThrow(targetHd, spell.formula.saveDc ?? 12, this.rng);
        trace.rolls.push({
          label: `Saving Throw (${monster.instanceId})`,
          expression: `1d20+${save.bonus}`,
          rawSummary: `[${save.d20}] + ${save.bonus} vs DC ${save.targetDc}`,
          total: save.total,
        });
        trace.saveRoll = {
          targetId: monster.instanceId,
          roll: save.total,
          targetDc: save.targetDc,
          negated: save.saved,
        };
        if (save.saved) {
          if (spell.formula.applyStatus) {
            events.push({
              type: 'STATUS_APPLIED',
              targetId: monster.instanceId,
              status: spell.formula.applyStatus,
              resisted: true,
            });
          }
          continue;
        }
      }

      if (spell.formula.effectType === 'damage' && monster) {
        const detail = calculateSpellDamageDetailed(spell, casterLevel, monster.resistances, this.rng);
        trace.formula = detail.formula;
        trace.rolls.push(...detail.rolls);
        if (detail.resist !== 0) {
          trace.modifiers.push({
            label: `${spell.formula.damageType ?? 'magic'} resist`,
            value: `${Math.round(detail.resist * 100)}%`,
          });
        }
        monster.currentHp = Math.max(0, monster.currentHp - detail.finalDamage);
        events.push({
          type: 'DAMAGE',
          sourceId: caster.id,
          targetId: monster.instanceId,
          amount: detail.finalDamage,
          damageType: spell.formula.damageType ?? 'magic',
          isCrit: false,
          targetRemainingHp: monster.currentHp,
          targetDefeated: monster.currentHp === 0,
        });
      } else if (spell.formula.effectType === 'heal' && ally) {
        const roll = spell.formula.dice
          ? rollDiceExpression(spell.formula.dice, this.rng)
          : { total: 0, rawSummary: '0' };
        const healed = spell.formula.dice ? Math.max(1, roll.total) : 0;
        trace.rolls.push({
          label: `Heal (${ally.name})`,
          expression: spell.formula.dice ?? '0',
          rawSummary: roll.rawSummary,
          total: healed,
        });
        ally.currentHp = Math.min(ally.maxHp, ally.currentHp + healed);
        events.push({
          type: 'HEAL',
          sourceId: caster.id,
          targetId: ally.id,
          amount: healed,
          targetCurrentHp: ally.currentHp,
        });
        if (spell.formula.removeStatus) {
          for (const st of spell.formula.removeStatus) {
            if (ally.activeStatuses.includes(st)) {
              ally.activeStatuses = ally.activeStatuses.filter((x) => x !== st);
              events.push({ type: 'STATUS_REMOVED', targetId: ally.id, status: st });
            }
          }
        }
      } else if (spell.formula.effectType === 'ac_override' && ally) {
        const group = spell.formula.nonStackingGroup;
        if (group) {
          const replaced = this.timedEffects.filter(
            (e) => e.targetId === ally.id && e.nonStackingGroup === group
          );
          this.timedEffects = this.timedEffects.filter(
            (e) => !(e.targetId === ally.id && e.nonStackingGroup === group)
          );
          for (const old of replaced) {
            if (old.applyStatus && ally.activeStatuses.includes(old.applyStatus)) {
              ally.activeStatuses = ally.activeStatuses.filter((x) => x !== old.applyStatus);
              events.push({ type: 'STATUS_REMOVED', targetId: ally.id, status: old.applyStatus });
            }
          }
          if (group === 'base_ac_spell') {
            ally.activeStatuses = ally.activeStatuses.filter(
              (s) => s !== 'armor_spell' && s !== 'shield_spell'
            );
          }
        }
        const statusToApply = spell.formula.applyStatus;
        if (statusToApply && !ally.activeStatuses.includes(statusToApply)) {
          ally.activeStatuses.push(statusToApply);
        }
        const durationSec = spell.formula.durationSec ?? 60;
        if (durationSec > 0) {
          this.timedEffects.push({
            id: `eff_${this.effectSeq++}`,
            sourceSpellId: spell.id,
            sourceCasterId: caster.id,
            targetId: ally.id,
            effectType: 'ac_override',
            applyStatus: statusToApply,
            setBaseAc: spell.formula.setBaseAc,
            nonStackingGroup: group,
            startedAtMs: this.clockMs,
            expiresAtMs: this.clockMs + durationSec * 1000,
            durationSec,
          });
        }
        if (spell.formula.setBaseAc !== undefined) {
          trace.modifiers.push({ label: 'Set Base AC', value: spell.formula.setBaseAc });
        }
        if (statusToApply) {
          events.push({
            type: 'STATUS_APPLIED',
            targetId: ally.id,
            status: statusToApply,
            durationSec,
          });
        }
      } else if (spell.formula.effectType === 'buff' && ally && spell.formula.applyStatus) {
        const group = spell.formula.nonStackingGroup;
        if (group) {
          this.timedEffects = this.timedEffects.filter(
            (e) => !(e.targetId === ally.id && e.nonStackingGroup === group)
          );
        }
        if (!ally.activeStatuses.includes(spell.formula.applyStatus)) {
          ally.activeStatuses.push(spell.formula.applyStatus);
        }
        if (spell.formula.durationSec && spell.formula.durationSec > 0) {
          this.timedEffects.push({
            id: `eff_${this.effectSeq++}`,
            sourceSpellId: spell.id,
            sourceCasterId: caster.id,
            targetId: ally.id,
            effectType: 'buff',
            applyStatus: spell.formula.applyStatus,
            nonStackingGroup: group,
            startedAtMs: this.clockMs,
            expiresAtMs: this.clockMs + spell.formula.durationSec * 1000,
            durationSec: spell.formula.durationSec,
          });
        }
        events.push({
          type: 'STATUS_APPLIED',
          targetId: ally.id,
          status: spell.formula.applyStatus,
          durationSec: spell.formula.durationSec,
        });
      } else if (spell.formula.effectType === 'debuff' && monster) {
        if (isTargetImmuneToSpell(spell, { isUndead: monster.isUndead })) {
          if (spell.formula.applyStatus) {
            events.push({
              type: 'STATUS_APPLIED',
              targetId: monster.instanceId,
              status: spell.formula.applyStatus,
              immune: true,
            });
          }
          continue;
        }
        if (spell.formula.applyStatus && !monster.activeStatuses.includes(spell.formula.applyStatus)) {
          monster.activeStatuses.push(spell.formula.applyStatus);
          if (spell.formula.durationSec && spell.formula.durationSec > 0) {
            this.timedEffects.push({
              id: `eff_${this.effectSeq++}`,
              sourceSpellId: spell.id,
              sourceCasterId: caster.id,
              targetId: monster.instanceId,
              effectType: 'debuff',
              applyStatus: spell.formula.applyStatus,
              nonStackingGroup: spell.formula.nonStackingGroup,
              startedAtMs: this.clockMs,
              expiresAtMs: this.clockMs + spell.formula.durationSec * 1000,
              durationSec: spell.formula.durationSec,
            });
          }
          events.push({
            type: 'STATUS_APPLIED',
            targetId: monster.instanceId,
            status: spell.formula.applyStatus,
            durationSec: spell.formula.durationSec,
          });
        }
        if (spell.formula.moraleDelta) {
          monster.morale = Math.max(2, monster.morale + spell.formula.moraleDelta);
          const moraleRes = resolveMoraleCheck(
            monster.morale,
            this.bundle.globalRules.moraleCheckDice,
            this.rng
          );
          if (moraleRes.broken) {
            monster.moraleBroken = true;
          }
          events.push({
            type: moraleRes.broken ? 'MORALE_BROKEN' : 'MORALE_CHECK',
            targetId: monster.instanceId,
            roll2d6: moraleRes.roll2d6,
            moraleThreshold: monster.morale,
            broken: moraleRes.broken,
          });
        }
      } else if (spell.formula.effectType === 'cure_status' && ally && spell.formula.removeStatus) {
        if (spell.id === 'raise_dead') {
          const race = this.bundle.races.find((r) => r.id === ally.raceId);
          if (isTargetImmuneToSpell(spell, { raceDef: race })) {
            events.push({ type: 'STATUS_APPLIED', targetId: ally.id, status: 'dead', immune: true });
            continue;
          }
        }
        for (const st of spell.formula.removeStatus) {
          if (ally.activeStatuses.includes(st)) {
            ally.activeStatuses = ally.activeStatuses.filter((x) => x !== st);
            events.push({ type: 'STATUS_REMOVED', targetId: ally.id, status: st });
          }
        }
        if (ally.currentHp <= 0 && spell.id === 'raise_dead') {
          ally.currentHp = Math.max(1, rollDiceExpression(spell.formula.dice ?? '1d4', this.rng).total);
        }
      }
    }

    this.notify();
    return { ok: true, events, trace };
  }

  useItem(req: { actorId: string; itemId: string; targetId?: string; targetIds?: string[] }): ActionOutcome {
    const events: RpgEvent[] = [];

    // 1. Actor & ability gate (R01)
    const actor = this.party.find((m) => m.id === req.actorId);
    if (!actor) return { ok: false, errorCode: 'ACTOR_NOT_FOUND', events };

    const gate = this.checkCharacterCanAct(actor);
    if (!gate.ok) {
      return {
        ok: false,
        errorCode: 'ACTOR_UNABLE',
        message: gate.message,
        messageLocalized: gate.messageLocalized,
        events,
      };
    }

    // 2. Item lookup & inventory ownership check (B07)
    const item = this.bundle.items.find((i) => i.id === req.itemId);
    if (!item) return { ok: false, errorCode: 'ITEM_NOT_FOUND', events };

    const ownedQty = this.inventory.quantities[item.id] ?? 0;
    if (ownedQty <= 0) {
      return {
        ok: false,
        errorCode: 'ITEM_NOT_OWNED',
        message: `No "${item.name.en}" in inventory.`,
        messageLocalized: {
          en: `No "${item.name.en}" in inventory.`,
          hu: `Nincs "${item.name.hu}" a készletben.`,
        },
        events,
      };
    }

    // 3. Scroll execution delegates atomically to castSpell (which deducts scrollItemId after validation)
    if (item.category === 'scroll' && item.linkedSpellId) {
      const targetIds = req.targetIds
        ? req.targetIds
        : req.targetId
        ? [req.targetId]
        : this.encounter.map((m) => m.instanceId);
      return this.castSpell({
        casterId: req.actorId,
        spellId: item.linkedSpellId,
        targetIds,
        source: 'scroll',
        scrollItemId: item.id,
      });
    }

    // 4. Target validation before consuming item
    const target = this.party.find((m) => m.id === (req.targetId ?? req.actorId));
    if (!target) return { ok: false, errorCode: 'TARGET_NOT_FOUND', events };

    // Deduct item cleanly
    const qtyBefore = ownedQty;
    const qtyAfter = qtyBefore - 1;
    this.inventory.quantities[item.id] = qtyAfter;
    const inventoryDiff: InventoryDiffEntry[] = [
      { itemId: item.id, before: qtyBefore, after: qtyAfter, delta: -1 },
    ];

    const trace: ResolutionTrace = {
      action: 'use_item',
      actorId: actor.id,
      targetIds: [target.id],
      clockMs: this.clockMs,
      formula: item.consumableEffect?.healDice ?? (item.consumableEffect?.restoreManaFlat ? `+${item.consumableEffect.restoreManaFlat} mana` : item.id),
      requiresHitRoll: false,
      rolls: [],
      modifiers: [],
      manaBefore: target.currentMana ?? computeMaxMana(this.bundle, target),
      inventoryDiff,
    };

    if (item.consumableEffect?.healDice) {
      const roll = rollDiceExpression(item.consumableEffect.healDice, this.rng);
      const amount = Math.max(1, roll.total);
      target.currentHp = Math.min(target.maxHp, target.currentHp + amount);
      trace.rolls.push({
        label: item.name.en,
        expression: item.consumableEffect.healDice,
        rawSummary: roll.rawSummary,
        total: amount,
      });
      events.push({
        type: 'HEAL',
        sourceId: actor.id,
        targetId: target.id,
        amount,
        targetCurrentHp: target.currentHp,
      });
    }

    if (item.consumableEffect?.restoreManaFlat !== undefined || item.consumableEffect?.restoreManaDice) {
      const maxMana = computeMaxMana(this.bundle, target);
      const beforeMana = target.currentMana ?? maxMana;
      let gain = item.consumableEffect.restoreManaFlat ?? 0;
      if (item.consumableEffect.restoreManaDice) {
        const roll = rollDiceExpression(item.consumableEffect.restoreManaDice, this.rng);
        gain += Math.max(0, roll.total);
        trace.rolls.push({
          label: item.name.en,
          expression: item.consumableEffect.restoreManaDice,
          rawSummary: roll.rawSummary,
          total: roll.total,
        });
      }
      target.maxMana = maxMana;
      target.currentMana = Math.min(maxMana, beforeMana + gain);
      trace.manaAfter = target.currentMana;
      events.push({
        type: 'MANA_RESTORED',
        sourceId: actor.id,
        targetId: target.id,
        amount: target.currentMana - beforeMana,
        targetCurrentMana: target.currentMana,
        targetMaxMana: maxMana,
      });
    }

    if (item.consumableEffect?.cureStatus) {
      for (const st of item.consumableEffect.cureStatus) {
        if (target.activeStatuses.includes(st)) {
          target.activeStatuses = target.activeStatuses.filter((x) => x !== st);
          events.push({ type: 'STATUS_REMOVED', targetId: target.id, status: st });
        }
      }
    }

    this.notify();
    return { ok: true, events, trace };
  }

  previewCraft(recipeId: string, materialOrder?: string[], goldFeeOverride?: number): CraftPreview {
    return previewCraft({
      bundle: this.bundle,
      inventory: this.inventory,
      recipeId,
      materialOrder,
      goldFeeOverride,
    });
  }

  craftComponent(req: {
    recipeId: string;
    materialOrder?: string[];
    goldFeeOverride?: number;
  }): ActionOutcome {
    const res = executeCraft({
      bundle: this.bundle,
      inventory: this.inventory,
      recipeId: req.recipeId,
      materialOrder: req.materialOrder,
      goldFeeOverride: req.goldFeeOverride,
      clockMs: this.clockMs,
    });
    if (!res.ok || !res.nextInventory) {
      return {
        ok: false,
        errorCode: res.errorCode,
        message: res.message,
        messageLocalized: res.messageLocalized,
        events: [],
      };
    }
    this.inventory = res.nextInventory;
    this.notify();
    return {
      ok: true,
      events: res.events,
      trace: res.trace,
    };
  }

  rollCheck(req: { actorId: string; checkRuleId: string; dcOverride?: number }): CheckOutcome {
    const actor = this.party.find((m) => m.id === req.actorId);
    const rule = this.bundle.checkRules.find((r) => r.id === req.checkRuleId);
    if (!actor || !rule) {
      return {
        ok: false,
        errorCode: !actor ? 'ACTOR_NOT_FOUND' : 'CHECK_RULE_NOT_FOUND',
        actorId: req.actorId,
        checkRuleId: req.checkRuleId,
        formula: rule?.formula ?? '',
        dc: req.dcOverride ?? 10,
        rollTotal: 0,
        rawSummary: '0',
        success: false,
      };
    }

    const race = this.bundle.races.find((r) => r.id === actor.raceId);
    const effStats = computeEffectiveStats(actor, race);
    const maxLevel = Math.max(...Object.values(actor.levels), 1);

    const vars: Record<string, number> = {
      strMod: getStrDamageMod(effStats.STR),
      dexMod: getGenericStatMod(effStats.DEX),
      conMod: getGenericStatMod(effStats.CON),
      intMod: getGenericStatMod(effStats.INT),
      wisMod: getGenericStatMod(effStats.WIS),
      chaMod: getGenericStatMod(effStats.CHA),
      moraleMod: actor.morale - 8,
      level: maxLevel,
    };

    const result = evaluateCheckFormula(rule.formula, vars, this.rng);
    const dc = req.dcOverride ?? rule.defaultDc;

    return {
      ok: true,
      actorId: actor.id,
      checkRuleId: rule.id,
      formula: rule.formula,
      dc,
      rollTotal: result.total,
      rawSummary: result.rawSummary,
      success: result.total >= dc,
    };
  }

  awardPartyXp(baseXp: number): LevelUpOutcome[] {
    const outcomes: LevelUpOutcome[] = [];
    for (const member of this.party) {
      if (member.activeStatuses.includes('dead')) continue;
      const results = applyXpWithProgression(this.bundle, member, baseXp, this.rng);
      for (const r of results) {
        outcomes.push({
          memberId: member.id,
          memberName: member.name,
          ...r,
        });
      }
    }
    this.notify();
    return outcomes;
  }

  // 5. Persistence (Versioned Snapshot)
  serializeState(): string {
    return JSON.stringify({
      saveVersion: SAVE_STATE_VERSION,
      rulesetId: this.bundle.rulesetId,
      rulesetVersion: this.bundle.rulesetVersion ?? '1.0.0',
      clockMs: this.clockMs,
      party: this.party,
      encounter: this.encounter,
      inventory: this.inventory,
      cooldowns: this.cooldowns,
      timedEffects: this.timedEffects,
      identifiedItemIds: Array.from(this.identifiedItemIds),
    });
  }

  hydrateState(json: string): HydrateResult {
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch (err) {
      return {
        ok: false,
        versionMismatch: false,
        rulesetMismatch: false,
        error: err instanceof Error ? err.message : 'Invalid JSON',
      };
    }

    const parsed = HydrateStateSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        versionMismatch: false,
        rulesetMismatch: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid state schema',
      };
    }

    const data = parsed.data;
    const versionMismatch = Boolean(data.saveVersion && data.saveVersion !== SAVE_STATE_VERSION);
    const rulesetMismatch = Boolean(data.rulesetId && data.rulesetId !== this.bundle.rulesetId);

    if (data.party) this.party = deepClone(data.party as CharacterSheetState[]);
    if (data.encounter) this.encounter = deepClone(data.encounter as MonsterInstance[]);
    if (data.clockMs !== undefined) this.clockMs = data.clockMs;
    if (data.inventory) {
      this.inventory = {
        gold: data.inventory.gold,
        quantities: { ...data.inventory.quantities },
        lockedItemIds: [...data.inventory.lockedItemIds],
        workshopAvailable: data.inventory.workshopAvailable,
      };
    }
    if (data.cooldowns) this.cooldowns = { ...data.cooldowns };
    if (data.timedEffects) this.timedEffects = deepClone(data.timedEffects as TimedEffectInstance[]);
    if (data.identifiedItemIds) this.identifiedItemIds = new Set(data.identifiedItemIds);

    this.notify();
    return { ok: true, versionMismatch, rulesetMismatch };
  }
}
