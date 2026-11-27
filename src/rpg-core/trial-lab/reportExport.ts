import { ActionOutcome, ResolutionTrace } from '../runtime/events';
import { RulesetBundle } from '../types/ruleset.types';
import {
  SCENARIO_RUNNER_VERSION,
  ScenarioRunResult,
  StateSnapshot,
} from '../testing/balzaaliScenarios';

export const REPORT_SCHEMA_VERSION = '1.0.0';

export interface SandboxLogEntry {
  index: number;
  clockMs: number;
  label: string;
  outcome: ActionOutcome;
  beforeSnapshot?: StateSnapshot;
  afterSnapshot?: StateSnapshot;
}

export interface TrialLabReport {
  reportSchemaVersion: string;
  generatedAtIso: string;
  rulesetId: string;
  rulesetVersion: string;
  scenarioRunnerVersion: string;
  mode: 'guided' | 'sandbox';
  seed: number;
  scenarioResults?: ScenarioRunResult[];
  sandboxLog?: Array<{
    index: number;
    clockMs: number;
    label: string;
    ok: boolean;
    errorCode?: string;
    message?: string;
    trace?: ResolutionTrace;
  }>;
  stateDiff?: {
    beforeMana?: number;
    afterMana?: number;
    inventoryDiff: Array<{ itemId: string; before: number; after: number; delta: number }>;
  };
}

export function buildTrialLabReport(params: {
  bundle: RulesetBundle;
  mode: 'guided' | 'sandbox';
  seed: number;
  scenarioResults?: ScenarioRunResult[];
  sandboxLog?: SandboxLogEntry[];
  initialSnapshot?: StateSnapshot;
  currentSnapshot?: StateSnapshot;
}): TrialLabReport {
  const inventoryDiff: Array<{ itemId: string; before: number; after: number; delta: number }> = [];
  if (params.initialSnapshot && params.currentSnapshot) {
    const allKeys = new Set([
      ...Object.keys(params.initialSnapshot.inventory.quantities),
      ...Object.keys(params.currentSnapshot.inventory.quantities),
    ]);
    for (const key of allKeys) {
      const before = params.initialSnapshot.inventory.quantities[key] ?? 0;
      const after = params.currentSnapshot.inventory.quantities[key] ?? 0;
      if (before !== after) {
        inventoryDiff.push({ itemId: key, before, after, delta: after - before });
      }
    }
  }

  return {
    reportSchemaVersion: REPORT_SCHEMA_VERSION,
    generatedAtIso: new Date().toISOString(),
    rulesetId: params.bundle.rulesetId,
    rulesetVersion: params.bundle.rulesetVersion ?? '1.0.0',
    scenarioRunnerVersion: SCENARIO_RUNNER_VERSION,
    mode: params.mode,
    seed: params.seed,
    scenarioResults: params.scenarioResults,
    sandboxLog: params.sandboxLog?.map((e) => ({
      index: e.index,
      clockMs: e.clockMs,
      label: e.label,
      ok: e.outcome.ok,
      errorCode: e.outcome.errorCode,
      message: e.outcome.messageLocalized?.hu ?? e.outcome.message,
      trace: e.outcome.trace,
    })),
    stateDiff: params.initialSnapshot && params.currentSnapshot
      ? {
          beforeMana: params.initialSnapshot.party[0]?.mana,
          afterMana: params.currentSnapshot.party[0]?.mana,
          inventoryDiff,
        }
      : undefined,
  };
}

export function inspectImportedReport(
  json: string,
  currentBundle: RulesetBundle
): {
  ok: boolean;
  report?: TrialLabReport;
  warnings: string[];
  error?: string;
} {
  try {
    const parsed = JSON.parse(json) as Partial<TrialLabReport>;
    if (!parsed || typeof parsed !== 'object' || !parsed.rulesetId) {
      return { ok: false, warnings: [], error: 'Érvénytelen jelentés formátum.' };
    }
    const warnings: string[] = [];
    if (parsed.rulesetId !== currentBundle.rulesetId) {
      warnings.push(
        `Ruleset eltérés: jelentés=${parsed.rulesetId}, jelenlegi=${currentBundle.rulesetId}`
      );
    }
    const curVer = currentBundle.rulesetVersion ?? '1.0.0';
    if (parsed.rulesetVersion && parsed.rulesetVersion !== curVer) {
      warnings.push(
        `Ruleset verzióeltérés: jelentés=${parsed.rulesetVersion}, jelenlegi=${curVer}`
      );
    }
    if (parsed.scenarioRunnerVersion && parsed.scenarioRunnerVersion !== SCENARIO_RUNNER_VERSION) {
      warnings.push(
        `Forgatókönyv-runner verzióeltérés: jelentés=${parsed.scenarioRunnerVersion}, jelenlegi=${SCENARIO_RUNNER_VERSION}`
      );
    }
    return { ok: true, report: parsed as TrialLabReport, warnings };
  } catch (err) {
    return {
      ok: false,
      warnings: [],
      error: err instanceof Error ? err.message : 'JSON parse error',
    };
  }
}
