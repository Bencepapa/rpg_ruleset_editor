import { DamageType, LocalizedText, StatusEffectId } from '../types/ruleset.types';

export type ActionErrorCode =
  | 'ACTOR_NOT_FOUND'
  | 'TARGET_NOT_FOUND'
  | 'ACTOR_UNABLE'
  | 'SPELL_NOT_FOUND'
  | 'SPELL_NOT_MEMORIZED'
  | 'SPELL_NOT_LEARNED'
  | 'INVALID_ROW'
  | 'INVALID_TARGET_SCOPE'
  | 'DUPLICATE_TARGET'
  | 'INSUFFICIENT_MANA'
  | 'MISSING_COMPONENTS'
  | 'ON_COOLDOWN'
  | 'ITEM_NOT_FOUND'
  | 'ITEM_NOT_OWNED'
  | 'INSUFFICIENT_CHARGES'
  | 'CHECK_RULE_NOT_FOUND'
  | 'WORKSHOP_UNAVAILABLE'
  | 'CRAFT_RECIPE_NOT_FOUND'
  | 'INSUFFICIENT_GOLD'
  | 'INSUFFICIENT_CRAFT_UNITS'
  | 'INVALID_STATE_VERSION';

export interface InventoryState {
  gold: number;
  quantities: Record<string, number>;
  lockedItemIds: string[];
  workshopAvailable: boolean;
}

export interface TimedEffectInstance {
  id: string;
  sourceSpellId: string;
  sourceCasterId: string;
  targetId: string;
  effectType: 'ac_override' | 'buff' | 'debuff';
  applyStatus?: StatusEffectId;
  setBaseAc?: number;
  nonStackingGroup?: string;
  startedAtMs: number;
  expiresAtMs: number;
  durationSec: number;
}

export interface TraceRollEntry {
  label: string;
  expression: string;
  rawSummary: string;
  total: number;
}

export interface TraceModifierEntry {
  label: string;
  value: number | string;
}

export interface InventoryDiffEntry {
  itemId: string;
  before: number;
  after: number;
  delta: number;
}

export interface ResolutionTrace {
  action: 'attack' | 'cast_spell' | 'use_item' | 'craft' | 'rest';
  actorId: string;
  targetIds: string[];
  clockMs: number;
  formula?: string;
  requiresHitRoll: boolean;
  rolls: TraceRollEntry[];
  modifiers: TraceModifierEntry[];
  saveRoll?: {
    targetId: string;
    roll: number;
    targetDc: number;
    negated: boolean;
  };
  manaBefore?: number;
  manaAfter?: number;
  inventoryDiff: InventoryDiffEntry[];
  goldDiff?: {
    before: number;
    after: number;
    delta: number;
  };
  cooldownSetMs?: number;
}

export interface CombatDamageEvent {
  type: 'DAMAGE';
  sourceId: string;
  targetId: string;
  amount: number;
  damageType: DamageType;
  isCrit: boolean;
  targetRemainingHp: number;
  targetDefeated: boolean;
}

export interface CombatMissEvent {
  type: 'MISS';
  sourceId: string;
  targetId: string;
  d20Roll: number;
  requiredRoll: number;
  isCritMiss: boolean;
}

export interface HealEvent {
  type: 'HEAL';
  sourceId: string;
  targetId: string;
  amount: number;
  targetCurrentHp: number;
}

export interface ManaRestoredEvent {
  type: 'MANA_RESTORED';
  sourceId: string;
  targetId: string;
  amount: number;
  targetCurrentMana: number;
  targetMaxMana: number;
}

export interface StatusAppliedEvent {
  type: 'STATUS_APPLIED';
  targetId: string;
  status: StatusEffectId;
  immune?: boolean;
  resisted?: boolean;
  durationSec?: number;
}

export interface StatusRemovedEvent {
  type: 'STATUS_REMOVED';
  targetId: string;
  status: StatusEffectId;
  expired?: boolean;
}

export interface MoraleCheckEvent {
  type: 'MORALE_CHECK' | 'MORALE_BROKEN';
  targetId: string;
  roll2d6: number;
  moraleThreshold: number;
  broken: boolean;
}

export interface SpellCastEvent {
  type: 'SPELL_CAST';
  casterId: string;
  spellId: string;
  spellName: LocalizedText;
  source: 'memorized' | 'balzaali' | 'scroll';
  targetIds: string[];
  manaSpent?: number;
  componentsSpent?: Array<{ itemId: string; quantity: number }>;
  cooldownMs?: number;
}

export interface CraftCompletedEvent {
  type: 'CRAFT_COMPLETED';
  recipeId: string;
  outputItemId: string;
  outputQty: number;
  goldSpent: number;
  materialsConsumed: Array<{ itemId: string; quantity: number; units: number }>;
}

export type RpgEvent =
  | CombatDamageEvent
  | CombatMissEvent
  | HealEvent
  | ManaRestoredEvent
  | StatusAppliedEvent
  | StatusRemovedEvent
  | MoraleCheckEvent
  | SpellCastEvent
  | CraftCompletedEvent;

export interface ActionOutcome {
  ok: boolean;
  errorCode?: ActionErrorCode;
  message?: string;
  messageLocalized?: LocalizedText;
  events: RpgEvent[];
  trace?: ResolutionTrace;
}

export interface CheckOutcome {
  ok: boolean;
  errorCode?: ActionErrorCode;
  actorId: string;
  checkRuleId: string;
  formula: string;
  dc: number;
  rollTotal: number;
  rawSummary: string;
  success: boolean;
}

export interface LevelUpOutcome {
  memberId: string;
  memberName: string;
  classId: string;
  awardedXp: number;
  primeRequisiteBonusApplied: boolean;
  previousLevel: number;
  newLevel: number;
  hpGained: number;
}

export interface RestOutcomeEvent {
  memberId: string;
  memberName: string;
  hpRecovered: number;
  manaRecovered: number;
  currentMana: number;
  maxMana: number;
  memorizedCount: number;
}

