import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FastForward,
  FlaskConical,
  Heart,
  Pause,
  Play,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  StepForward,
  Swords,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { createSeededRng } from '../engine/dice';
import { RpgRuntime } from '../runtime/RpgRuntime';
import { ActionOutcome, ResolutionTrace } from '../runtime/events';
import { Locale, MonsterInstance, SpellDef } from '../types/ruleset.types';
import {
  BALZAALI_SCENARIOS,
  ScenarioId,
  ScenarioRunResult,
  ScenarioSession,
  StateSnapshot,
  captureSnapshot,
  createScenarioSession,
  getBalzaaliFixtureBundle,
  runAllBalzaaliScenarios,
  stepScenarioSession,
} from '../testing/balzaaliScenarios';
import { InventoryCraftView } from './InventoryCraftView';
import { SandboxSetupPanel } from './SandboxSetupPanel';
import { getComponentVisualMeta, renderSpellIcon } from './componentMeta';
import {
  SandboxLogEntry,
  TrialLabReport,
  buildTrialLabReport,
  inspectImportedReport,
} from './reportExport';

interface BalzaaliTrialLabProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLocale?: Locale;
}

function createSandboxRuntime(seed: number): RpgRuntime {
  const bundle = getBalzaaliFixtureBundle();
  const rt = new RpgRuntime(bundle, { rng: createSeededRng(seed), initialClockMs: 0 });
  rt.spawnEncounter(['orc_warrior', 'goblin_shaman']);
  return rt;
}

export const BalzaaliTrialLab: React.FC<BalzaaliTrialLabProps> = ({
  isOpen,
  onClose,
  defaultLocale = 'hu',
}) => {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [mode, setMode] = useState<'guided' | 'sandbox'>('sandbox');
  const [showHelp, setShowHelp] = useState(false);
  const [showSetup, setShowSetup] = useState(false);

  // Guided mode state
  const [selectedScenarioId, setSelectedScenarioId] = useState<ScenarioId>('T01');
  const [session, setSession] = useState<ScenarioSession>(() => createScenarioSession('T01'));
  const [allResults, setAllResults] = useState<Record<string, ScenarioRunResult>>({});
  const [autoPlay, setAutoPlay] = useState(false);

  // Sandbox mode state
  const [sandboxSeed, setSandboxSeed] = useState<number>(4242);
  const [sandboxTick, setSandboxTick] = useState(0);
  const [clockPaused, setClockPaused] = useState<boolean>(true);
  const [enemiesAutoAttack, setEnemiesAutoAttack] = useState<boolean>(true);
  const sandboxRuntimeRef = useRef<RpgRuntime | null>(null);
  if (!sandboxRuntimeRef.current) {
    sandboxRuntimeRef.current = createSandboxRuntime(sandboxSeed);
  }
  const enemyNextAttackAtRef = useRef<Record<string, number>>({});
  const [sandboxInitialSnap, setSandboxInitialSnap] = useState<StateSnapshot>(() =>
    captureSnapshot(sandboxRuntimeRef.current!)
  );
  const [prevQuantities, setPrevQuantities] = useState<Record<string, number> | undefined>(undefined);
  const [selectedActorId, setSelectedActorId] = useState<string>('char_balzaali_mage');
  const [selectedTargetId, setSelectedTargetId] = useState<string>('orc_warrior_1');
  const [sandboxLog, setSandboxLog] = useState<SandboxLogEntry[]>([]);
  const [lastRejection, setLastRejection] = useState<string | null>(null);
  const [savedJsonSnapshot, setSavedJsonSnapshot] = useState<string | null>(null);
  const prevStatsRef = useRef<Record<string, { hp: number; mana: number }>>({});
  const statAnimSeqRef = useRef(0);
  const [statAnims, setStatAnims] = useState<
    Record<
      string,
      {
        hp?: { dir: 'gain' | 'loss'; delta: number; seq: number };
        mana?: { dir: 'gain' | 'loss'; delta: number; seq: number };
      }
    >
  >({});

  // Report export / import inspection
  const [reportPreview, setReportPreview] = useState<TrialLabReport | null>(null);
  const [importStatus, setImportStatus] = useState<{ warnings: string[]; error?: string; ok?: boolean } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const rt = sandboxRuntimeRef.current;
    if (!rt) return;

    const snapshotStats = () => {
      const map: Record<string, { hp: number; mana: number }> = {};
      for (const p of rt.getActiveParty()) {
        map[p.id] = { hp: p.currentHp, mana: rt.getCharacterSheet(p.id).currentMana };
      }
      for (const m of rt.getActiveEncounter()) {
        map[m.instanceId] = { hp: m.currentHp, mana: 0 };
      }
      return map;
    };

    prevStatsRef.current = snapshotStats();
    setStatAnims({});
    let active = true;

    const unsubscribe = rt.subscribe(() => {
      setSandboxTick((n) => n + 1);

      const nextPrev: Record<string, { hp: number; mana: number }> = {};
      const updates: Record<
        string,
        {
          hp?: { dir: 'gain' | 'loss'; delta: number; seq: number };
          mana?: { dir: 'gain' | 'loss'; delta: number; seq: number };
        }
      > = {};
      const clearTimers: Array<{ id: string; field: 'hp' | 'mana'; seq: number }> = [];

      for (const p of rt.getActiveParty()) {
        const currentMana = rt.getCharacterSheet(p.id).currentMana;
        const prev = prevStatsRef.current[p.id];
        if (prev) {
          if (p.currentHp !== prev.hp) {
            const seq = ++statAnimSeqRef.current;
            updates[p.id] = {
              ...(updates[p.id] ?? {}),
              hp: { dir: p.currentHp > prev.hp ? 'gain' : 'loss', delta: p.currentHp - prev.hp, seq },
            };
            clearTimers.push({ id: p.id, field: 'hp', seq });
          }
          if (currentMana !== prev.mana) {
            const seq = ++statAnimSeqRef.current;
            updates[p.id] = {
              ...(updates[p.id] ?? {}),
              mana: { dir: currentMana > prev.mana ? 'gain' : 'loss', delta: currentMana - prev.mana, seq },
            };
            clearTimers.push({ id: p.id, field: 'mana', seq });
          }
        }
        nextPrev[p.id] = { hp: p.currentHp, mana: currentMana };
      }

      for (const m of rt.getActiveEncounter()) {
        const prev = prevStatsRef.current[m.instanceId];
        if (prev && m.currentHp !== prev.hp) {
          const seq = ++statAnimSeqRef.current;
          updates[m.instanceId] = {
            ...(updates[m.instanceId] ?? {}),
            hp: { dir: m.currentHp > prev.hp ? 'gain' : 'loss', delta: m.currentHp - prev.hp, seq },
          };
          clearTimers.push({ id: m.instanceId, field: 'hp', seq });
        }
        nextPrev[m.instanceId] = { hp: m.currentHp, mana: 0 };
      }

      prevStatsRef.current = nextPrev;
      if (Object.keys(updates).length > 0) {
        setStatAnims((prev) => {
          const merged = { ...prev };
          for (const [id, entry] of Object.entries(updates)) {
            merged[id] = { ...(merged[id] ?? {}), ...entry };
          }
          return merged;
        });
        for (const item of clearTimers) {
          window.setTimeout(() => {
            if (!active) return;
            setStatAnims((prev) => {
              const cur = prev[item.id];
              if (!cur || cur[item.field]?.seq !== item.seq) return prev;
              const nextEntry = { ...cur };
              delete nextEntry[item.field];
              return { ...prev, [item.id]: nextEntry };
            });
          }, 900);
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [sandboxSeed]);

  // Auto-play timer for Guided Mode
  useEffect(() => {
    if (!isOpen || mode !== 'guided' || !autoPlay) return;
    if (session.finished) {
      setAutoPlay(false);
      return;
    }
    const timer = window.setTimeout(() => {
      handleGuidedStep();
    }, 650);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, autoPlay, session.nextStepIndex, session.finished]);

  const fixtureBundle = useMemo(() => getBalzaaliFixtureBundle(), []);
  const helpEntry = fixtureBundle.helpEntries?.[0];

  const runSingleEnemyAction = (rt: RpgRuntime, mon: MonsterInstance) => {
    const party = rt.getActiveParty();
    const livingFront = party.filter((p) => p.currentHp > 0 && p.row === 'front');
    const livingAny = party.filter((p) => p.currentHp > 0);
    const targetHero = livingFront[0] ?? livingAny[0];
    if (!targetHero) return;

    const useSpell = mon.spellIds && mon.spellIds.length > 0 && (rt.getClockMs() / 1000) % 2 === 0;
    const spellId = useSpell ? mon.spellIds![0] : undefined;
    const spellDef = spellId ? fixtureBundle.spells.find((s) => s.id === spellId) : undefined;

    const outcome =
      spellDef && spellId
        ? rt.performMonsterCast({
            monsterInstanceId: mon.instanceId,
            spellId,
            targetIds: [targetHero.id],
          })
        : rt.performAttack({ attackerId: mon.instanceId, targetId: targetHero.id });

    const label = spellDef
      ? `${mon.name[locale]} → ${spellDef.name[locale]} (${targetHero.name})`
      : `${mon.name[locale]} → ${mon.attacks[0]?.name[locale] ?? (locale === 'hu' ? 'Támadás' : 'Attack')} (${targetHero.name})`;

    setSandboxLog((prev) => [
      {
        index: prev.length + 1,
        clockMs: rt.getClockMs(),
        label,
        outcome,
      },
      ...prev.slice(0, 39),
    ]);
  };

  // Optional unpaused sandbox simulation tick (explicitly toggleable, paused by default)
  useEffect(() => {
    if (!isOpen || mode !== 'sandbox' || clockPaused) return;
    const id = window.setInterval(() => {
      const rt = sandboxRuntimeRef.current;
      if (!rt) return;
      rt.advanceTime(250);
      if (!enemiesAutoAttack) return;

      const now = rt.getClockMs();
      for (const mon of rt.getActiveEncounter()) {
        if (mon.currentHp <= 0 || mon.moraleBroken) continue;
        const speedMs = Math.max(1200, mon.attacks[0]?.attackSpeedMs ?? 2000);
        const nextAt = enemyNextAttackAtRef.current[mon.instanceId] ?? speedMs;
        if (now >= nextAt) {
          enemyNextAttackAtRef.current[mon.instanceId] = now + speedMs;
          runSingleEnemyAction(rt, mon);
        }
      }
    }, 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, clockPaused, enemiesAutoAttack, locale]);

  if (!isOpen) return null;

  // --- Guided Mode Handlers ---
  const handleSelectScenario = (id: ScenarioId) => {
    setAutoPlay(false);
    setSelectedScenarioId(id);
    setSession(createScenarioSession(id));
  };

  const handleGuidedReset = () => {
    setAutoPlay(false);
    setSession(createScenarioSession(selectedScenarioId));
  };

  const handleGuidedStep = () => {
    setSession((prev) => {
      const cloned: ScenarioSession = {
        ...prev,
        completedSteps: [...prev.completedSteps],
      };
      stepScenarioSession(cloned);
      if (cloned.finished) {
        const result: ScenarioRunResult = {
          scenarioId: cloned.scenario.id,
          title: cloned.scenario.title,
          requirementRefs: cloned.scenario.requirementRefs,
          description: cloned.scenario.description,
          seed: cloned.seed,
          rulesetId: cloned.bundle.rulesetId,
          rulesetVersion: cloned.bundle.rulesetVersion ?? '1.0.0',
          runnerVersion: '1.0.0',
          steps: cloned.completedSteps,
          passed: cloned.passed,
          initialSnapshot: cloned.initialSnapshot,
          finalSnapshot:
            cloned.completedSteps[cloned.completedSteps.length - 1]?.after ?? cloned.initialSnapshot,
        };
        setAllResults((map) => ({ ...map, [cloned.scenario.id]: result }));
      }
      return cloned;
    });
  };

  const handleRunAll = () => {
    setAutoPlay(false);
    const results = runAllBalzaaliScenarios();
    const map: Record<string, ScenarioRunResult> = {};
    for (const r of results) map[r.scenarioId] = r;
    setAllResults(map);

    // Sync currently selected scenario to its completed run
    const active = createScenarioSession(selectedScenarioId);
    while (!active.finished) {
      stepScenarioSession(active);
    }
    setSession(active);
  };

  // --- Sandbox Mode Handlers ---
  const rt = sandboxRuntimeRef.current!;
  void sandboxTick;
  const party = rt.getActiveParty();
  const encounter = rt.getActiveEncounter();
  const inventory = rt.getInventory();
  const activeActor = party.find((m) => m.id === selectedActorId) ?? party[0];
  const activeActorSheet = rt.getCharacterSheet(activeActor.id);
  const mage = party.find((m) => (m.learnedSpellIds ?? m.spellbookIds).length > 0) ?? activeActor;
  const sandboxSnap = captureSnapshot(rt);

  const resetSandbox = (newSeed: number) => {
    const fresh = createSandboxRuntime(newSeed);
    sandboxRuntimeRef.current = fresh;
    enemyNextAttackAtRef.current = {};
    setSandboxSeed(newSeed);
    setSandboxInitialSnap(captureSnapshot(fresh));
    setPrevQuantities(undefined);
    setSelectedActorId(fresh.getActiveParty()[0]?.id ?? 'char_balzaali_mage');
    setSelectedTargetId(fresh.getActiveEncounter()[0]?.instanceId ?? 'orc_warrior_1');
    setSandboxLog([]);
    setLastRejection(null);
    setSandboxTick((n) => n + 1);
  };

  const recordSandboxAction = (label: string, fn: () => ActionOutcome) => {
    const before = captureSnapshot(rt);
    setPrevQuantities({ ...before.inventory.quantities });
    const outcome = fn();
    const after = captureSnapshot(rt);
    setLastRejection(
      outcome.ok ? null : outcome.messageLocalized?.[locale] ?? outcome.message ?? outcome.errorCode ?? 'Error'
    );
    setSandboxLog((prev) => [
      {
        index: prev.length + 1,
        clockMs: rt.getClockMs(),
        label,
        outcome,
        beforeSnapshot: before,
        afterSnapshot: after,
      },
      ...prev.slice(0, 39),
    ]);
  };

  const resolveEnemyTargetId = () =>
    selectedTargetId && encounter.some((e) => e.instanceId === selectedTargetId)
      ? selectedTargetId
      : encounter.find((e) => e.currentHp > 0)?.instanceId ?? encounter[0]?.instanceId ?? '';

  const resolveAllyTargetId = () => {
    if (selectedTargetId && party.some((p) => p.id === selectedTargetId)) return selectedTargetId;
    const wounded = [...party]
      .filter((p) => p.currentHp < p.maxHp)
      .sort((a, b) => a.currentHp / a.maxHp - b.currentHp / b.maxHp);
    return wounded[0]?.id ?? activeActor.id;
  };

  const handleSandboxCast = (spell: SpellDef) => {
    const caster = (activeActor.learnedSpellIds ?? activeActor.spellbookIds).includes(spell.id)
      ? activeActor
      : mage;
    const targetIds =
      spell.targetScope === 'self'
        ? [caster.id]
        : spell.targetScope === 'single_ally'
        ? [selectedTargetId.startsWith('char_') ? selectedTargetId : party[1]?.id ?? caster.id]
        : spell.targetScope === 'all_allies'
        ? party.map((p) => p.id)
        : spell.targetScope === 'all_enemies'
        ? encounter.map((e) => e.instanceId)
        : [resolveEnemyTargetId()];

    recordSandboxAction(`${caster.name}: ${spell.name[locale]}`, () =>
      rt.castSpell({
        casterId: caster.id,
        spellId: spell.id,
        targetIds: targetIds.filter(Boolean),
      })
    );
  };

  const handleExportReport = () => {
    const report = buildTrialLabReport({
      bundle: fixtureBundle,
      mode,
      seed: mode === 'guided' ? session.seed : sandboxSeed,
      scenarioResults:
        mode === 'guided'
          ? Object.values(allResults).length > 0
            ? Object.values(allResults)
            : runAllBalzaaliScenarios()
          : undefined,
      sandboxLog: mode === 'sandbox' ? [...sandboxLog].reverse() : undefined,
      initialSnapshot: mode === 'guided' ? session.initialSnapshot : sandboxInitialSnap,
      currentSnapshot:
        mode === 'guided'
          ? session.completedSteps[session.completedSteps.length - 1]?.after ?? session.initialSnapshot
          : sandboxSnap,
    });
    setReportPreview(report);
    try {
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `balzaali-report-${report.mode}-${report.seed}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Clipboard/preview remains visible in UI
    }
  };

  const handleImportReportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const check = inspectImportedReport(text, fixtureBundle);
      setImportStatus({ ok: check.ok, warnings: check.warnings, error: check.error });
    };
    reader.readAsText(file);
  };

  const renderTraceBlock = (trace?: ResolutionTrace) => {
    if (!trace) return null;
    return (
      <div className="mt-1.5 text-[11px] font-mono text-[#B2ADA0] space-y-1 bg-[#17191B] border border-[#665B48]/40 rounded p-2">
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[#EEE3CA]">
          <span>
            {locale === 'hu' ? 'Képlet' : 'Formula'}: <strong className="text-[#C6A365]">{trace.formula}</strong>
          </span>
          <span>
            {locale === 'hu' ? 'Találati dobás' : 'Hit Roll'}:{' '}
            {trace.requiresHitRoll
              ? locale === 'hu'
                ? 'Igen (THAC0)'
                : 'Yes (THAC0)'
              : locale === 'hu'
              ? 'Nem szükséges (auto)'
              : 'Not required'}
          </span>
          {trace.manaBefore !== undefined && trace.manaAfter !== undefined && (
            <span>
              Mana: {trace.manaBefore} → <strong className="text-[#3C8EB8]">{trace.manaAfter}</strong>
            </span>
          )}
          {trace.cooldownSetMs && (
            <span>Cooldown: {(trace.cooldownSetMs / 1000).toFixed(1)}s</span>
          )}
        </div>
        {trace.rolls.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {trace.rolls.map((r, i) => (
              <span key={i} className="bg-[#292A28] px-1.5 py-0.5 rounded border border-[#665B48]/50">
                {r.label}: {r.rawSummary} = <strong className="text-[#EEE3CA]">{r.total}</strong>
              </span>
            ))}
          </div>
        )}
        {trace.saveRoll && (
          <div>
            {locale === 'hu' ? 'Mentődobás' : 'Save Roll'} ({trace.saveRoll.targetId}): {trace.saveRoll.roll} vs DC{' '}
            {trace.saveRoll.targetDc} →{' '}
            <strong className={trace.saveRoll.negated ? 'text-[#E68A86]' : 'text-emerald-300'}>
              {trace.saveRoll.negated
                ? locale === 'hu'
                  ? 'KIVÉDVE'
                  : 'NEGATED'
                : locale === 'hu'
                ? 'SIKERTELEN MENTŐ'
                : 'FAILED SAVE'}
            </strong>
          </div>
        )}
        {trace.inventoryDiff.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {trace.inventoryDiff.map((d, i) => (
              <span
                key={i}
                className={d.delta < 0 ? 'text-[#E68A86]' : 'text-emerald-300'}
              >
                {d.itemId}: {d.before} → {d.after} ({d.delta > 0 ? `+${d.delta}` : d.delta})
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const allPassCount = Object.values(allResults).filter((r) => r.passed).length;

  return (
    <div
      role="dialog"
      aria-label="Balzaali próbalabor"
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2 md:p-4"
    >
      <div className="w-full max-w-7xl h-[94vh] bg-[#17191B] border border-[#665B48] rounded flex flex-col overflow-hidden shadow-2xl">
        {/* Top Bar */}
        <header className="bg-[#292A28] border-b border-[#665B48] px-3 md:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="w-5 h-5 text-[#C6A365]" />
            <div>
              <h2 className="font-display text-sm md:text-base font-bold text-[#EEE3CA]">
                {locale === 'hu' ? 'Balzaali próbalabor' : 'Balzaali Trial Lab'}
              </h2>
              <div className="text-[11px] font-mono text-[#B2ADA0]">
                {fixtureBundle.rulesetId} · v{fixtureBundle.rulesetVersion}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode tabs */}
            <div className="flex rounded border border-[#665B48] overflow-hidden">
              <button
                type="button"
                onClick={() => setMode('guided')}
                className={`px-3 py-1 text-xs font-semibold cursor-pointer ${
                  mode === 'guided'
                    ? 'bg-[#C6A365] text-[#17191B]'
                    : 'bg-[#17191B] text-[#EEE3CA] hover:bg-[#292A28]'
                }`}
              >
                {locale === 'hu' ? 'Vezetett (T01–T12)' : 'Guided (T01–T12)'}
              </button>
              <button
                type="button"
                onClick={() => setMode('sandbox')}
                className={`px-3 py-1 text-xs font-semibold cursor-pointer ${
                  mode === 'sandbox'
                    ? 'bg-[#C6A365] text-[#17191B]'
                    : 'bg-[#17191B] text-[#EEE3CA] hover:bg-[#292A28]'
                }`}
              >
                {locale === 'hu' ? 'Szabad kísérletezés' : 'Free Sandbox'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#C6A365]" />
              <span>{helpEntry?.title[locale] ?? 'Balzaali Emlékezete'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportReport}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#C6A365]" />
              <span>{locale === 'hu' ? 'JSON jelentés' : 'Export JSON'}</span>
            </button>

            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#B2ADA0]" />
              <span>{locale === 'hu' ? 'Import ellenőrzés' : 'Check Import'}</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => handleImportReportFile(e.target.files?.[0])}
            />

            <button
              type="button"
              onClick={() => setLocale((l) => (l === 'hu' ? 'en' : 'hu'))}
              className="px-2 py-1 rounded border border-[#665B48] bg-[#17191B] text-xs font-mono text-[#C6A365] cursor-pointer"
            >
              {locale.toUpperCase()}
            </button>

            <button
              type="button"
              aria-label={locale === 'hu' ? 'Próbalabor bezárása' : 'Close Trial Lab'}
              onClick={onClose}
              className="p-1.5 rounded border border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#B74541] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Help & Import Alerts */}
        {showHelp && helpEntry && (
          <div className="bg-[#292A28] border-b border-[#C6A365]/60 px-4 py-2.5 flex items-start justify-between gap-4 text-xs">
            <div>
              <strong className="text-[#C6A365]">{helpEntry.title[locale]}: </strong>
              <span className="text-[#EEE3CA]">{helpEntry.body[locale]}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer shrink-0"
            >
              {locale === 'hu' ? 'Elrejt' : 'Hide'}
            </button>
          </div>
        )}

        {importStatus && (
          <div className="bg-[#292A28] border-b border-[#665B48] px-4 py-2 text-xs flex items-center justify-between gap-2">
            <div>
              {importStatus.error ? (
                <span className="text-[#E68A86]">{importStatus.error}</span>
              ) : importStatus.warnings.length > 0 ? (
                <span className="text-[#C6A365] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{importStatus.warnings.join(' · ')}</span>
                </span>
              ) : (
                <span className="text-emerald-300">
                  {locale === 'hu' ? 'Jelentés verziója egyezik a jelenlegi motorral.' : 'Report version matches current engine.'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setImportStatus(null)}
              className="text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 md:p-5">
          {mode === 'guided' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Scenario list */}
              <aside className="lg:col-span-4 bg-[#292A28] border border-[#665B48]/70 rounded p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#665B48]/50">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#C6A365]">
                    {locale === 'hu' ? 'Elfogadási próbák' : 'Acceptance Matrix'}
                  </span>
                  <button
                    type="button"
                    onClick={handleRunAll}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#C6A365] text-[#17191B] text-xs font-semibold hover:bg-[#d6b67c] cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>{locale === 'hu' ? 'Összes futtatása' : 'Run All T01–T12'}</span>
                  </button>
                </div>

                {Object.keys(allResults).length > 0 && (
                  <div className="text-xs font-mono px-2 py-1 rounded bg-[#17191B] border border-[#665B48]/50 text-[#EEE3CA]">
                    {locale === 'hu' ? 'Eredmény' : 'Summary'}:{' '}
                    <strong className="text-emerald-300">{allPassCount}</strong> / {BALZAALI_SCENARIOS.length}{' '}
                    {locale === 'hu' ? 'sikeres' : 'passed'}
                  </div>
                )}

                <div className="flex flex-col gap-1.5 max-h-[58vh] overflow-y-auto pr-1">
                  {BALZAALI_SCENARIOS.map((sc) => {
                    const res = allResults[sc.id];
                    const selected = sc.id === selectedScenarioId;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => handleSelectScenario(sc.id)}
                        className={`text-left p-2.5 rounded border transition cursor-pointer ${
                          selected
                            ? 'bg-[#17191B] border-[#C6A365]'
                            : 'bg-[#17191B]/60 border-[#665B48]/50 hover:border-[#C6A365]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#EEE3CA]">{sc.title[locale]}</span>
                          {res ? (
                            res.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-4 h-4 text-[#B74541] shrink-0" />
                            )
                          ) : null}
                        </div>
                        <div className="text-[11px] font-mono text-[#B2ADA0] mt-0.5">
                          {sc.requirementRefs.join(' · ')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Active Scenario Runner */}
              <section className="lg:col-span-8 flex flex-col gap-4">
                <div className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#EEE3CA]">
                        {session.scenario.title[locale]}
                      </h3>
                      <p className="text-xs text-[#B2ADA0] mt-0.5">
                        {session.scenario.description[locale]}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={session.finished}
                        onClick={handleGuidedStep}
                        className="flex items-center gap-1 px-3 py-1.5 rounded bg-[#C6A365] text-[#17191B] text-xs font-semibold hover:bg-[#d6b67c] disabled:opacity-40 cursor-pointer"
                      >
                        <StepForward className="w-3.5 h-3.5" />
                        <span>{locale === 'hu' ? 'Következő lépés' : 'Next Step'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={session.finished}
                        onClick={() => setAutoPlay((v) => !v)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] disabled:opacity-40 cursor-pointer"
                      >
                        {autoPlay ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>
                          {autoPlay
                            ? locale === 'hu'
                              ? 'Szünet'
                              : 'Pause'
                            : locale === 'hu'
                            ? 'Automatikus lejátszás'
                            : 'Auto Play'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleGuidedReset}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{locale === 'hu' ? 'Újrakezdés' : 'Reset'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Snapshot summary bar */}
                  {(() => {
                    const currentSnap =
                      session.completedSteps[session.completedSteps.length - 1]?.after ??
                      session.initialSnapshot;
                    const mageSnap = currentSnap.party[0];
                    const guardSnap = currentSnap.party[1];
                    const orcSnap = currentSnap.encounter[0];
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                        <div className="bg-[#17191B] border border-[#665B48]/50 rounded p-2">
                          <div className="text-[#B2ADA0]">{mageSnap?.name} Mana</div>
                          <div className="text-sm font-bold text-[#3C8EB8]">
                            {mageSnap?.mana}/{mageSnap?.maxMana}
                          </div>
                        </div>
                        <div className="bg-[#17191B] border border-[#665B48]/50 rounded p-2">
                          <div className="text-[#B2ADA0]">{guardSnap?.name ?? mageSnap?.name} AC</div>
                          <div className="text-sm font-bold text-[#C6A365]">
                            {guardSnap?.ac ?? mageSnap?.ac}
                          </div>
                        </div>
                        <div className="bg-[#17191B] border border-[#665B48]/50 rounded p-2">
                          <div className="text-[#B2ADA0]">{locale === 'hu' ? 'Célpont HP' : 'Target HP'}</div>
                          <div className="text-sm font-bold text-[#EEE3CA]">
                            {orcSnap ? `${orcSnap.hp}/${orcSnap.maxHp}` : '—'}
                          </div>
                        </div>
                        <div className="bg-[#17191B] border border-[#665B48]/50 rounded p-2">
                          <div className="text-[#B2ADA0]">{locale === 'hu' ? 'Tesztidő' : 'Sim Clock'}</div>
                          <div className="text-sm font-bold text-[#EEE3CA]">
                            {(currentSnap.clockMs / 1000).toFixed(1)}s
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Step Results & Expected vs Actual Table */}
                <div className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#C6A365]">
                      {locale === 'hu'
                        ? `Lépések és ellenőrzések (${session.completedSteps.length}/${session.scenario.steps.length})`
                        : `Steps & Assertions (${session.completedSteps.length}/${session.scenario.steps.length})`}
                    </h4>
                    {session.finished && (
                      <span
                        className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${
                          session.passed
                            ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700'
                            : 'bg-red-950/70 text-[#E68A86] border border-[#B74541]'
                        }`}
                      >
                        {session.passed
                          ? locale === 'hu'
                            ? 'SIKERES'
                            : 'PASSED'
                          : locale === 'hu'
                          ? 'HIBA'
                          : 'FAILED'}
                      </span>
                    )}
                  </div>

                  {session.completedSteps.length === 0 ? (
                    <div className="text-xs text-[#B2ADA0] bg-[#17191B] border border-[#665B48]/40 rounded p-4">
                      {locale === 'hu'
                        ? 'Kattints a „Következő lépés” vagy az „Automatikus lejátszás” gombra a próba futtatásához.'
                        : 'Click Next Step or Auto Play to execute this scenario against the RPG core.'}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {session.completedSteps.map((step) => (
                        <div
                          key={step.stepIndex}
                          className="bg-[#17191B]/80 border border-[#665B48]/60 rounded p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span className="text-[#EEE3CA]">
                              #{step.stepIndex + 1} · {step.label[locale]}
                            </span>
                            <span className={step.passed ? 'text-emerald-300' : 'text-[#E68A86]'}>
                              {step.passed
                                ? locale === 'hu'
                                  ? 'MEGFELELT'
                                  : 'PASS'
                                : locale === 'hu'
                                ? 'ELTÉRÉS'
                                : 'FAIL'}
                            </span>
                          </div>

                          {step.outcome && !step.outcome.ok && (
                            <div className="text-xs text-[#E68A86] bg-red-950/40 border border-[#B74541]/50 rounded px-2.5 py-1.5">
                              {step.outcome.errorCode}: {step.outcome.messageLocalized?.[locale] ?? step.outcome.message}
                            </div>
                          )}

                          <div className="grid grid-cols-1 gap-1">
                            {step.assertions.map((a, idx) => (
                              <div
                                key={idx}
                                className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono bg-[#292A28]/70 rounded px-2.5 py-1"
                              >
                                <span className="font-sans text-[#EEE3CA]">{a.label[locale]}</span>
                                <span className={a.passed ? 'text-emerald-300' : 'text-[#E68A86]'}>
                                  {locale === 'hu' ? 'Elvárt' : 'Exp'}: {a.expected} ·{' '}
                                  {locale === 'hu' ? 'Tényleges' : 'Act'}: {a.actual}
                                </span>
                              </div>
                            ))}
                          </div>

                          {renderTraceBlock(step.outcome?.trace)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : (
            /* Free Sandbox Mode */
            <div className="flex flex-col gap-4">
              <div className="bg-[#292A28] border border-[#C6A365]/60 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 text-xs">
                  <Sparkles className="w-4 h-4 text-[#C6A365]" />
                  <span className="font-semibold text-[#EEE3CA]">
                    {locale === 'hu'
                      ? 'Szabad kísérletezés mód · Nincs automatikus elvárt kimenet'
                      : 'Free Sandbox Mode · No automated expected outcome'}
                  </span>
                </div>

                {/* Deterministic Seed, Clock, Enemy Pause & Setup Controls */}
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <label className="flex items-center gap-1.5 text-[#B2ADA0]">
                    <span>Seed:</span>
                    <input
                      type="number"
                      aria-label="Sandbox seed"
                      value={sandboxSeed}
                      onChange={(e) => resetSandbox(Number(e.target.value) || 1)}
                      className="w-20 px-2 py-1 rounded bg-[#17191B] border border-[#665B48] text-[#EEE3CA]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => resetSandbox(Math.floor(Math.random() * 90000) + 1000)}
                    className="px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    {locale === 'hu' ? 'Új seed' : 'New Seed'}
                  </button>

                  <span className="flex items-center gap-1 px-2 py-1 rounded bg-[#17191B] border border-[#665B48] text-[#C6A365]">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{(rt.getClockMs() / 1000).toFixed(2)}s</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setClockPaused((p) => !p)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer ${
                      !clockPaused
                        ? 'border-emerald-600 bg-emerald-950/50 text-emerald-300'
                        : 'border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365]'
                    }`}
                  >
                    {clockPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    <span>{clockPaused ? (locale === 'hu' ? 'Indítás' : 'Play') : (locale === 'hu' ? 'Szünet' : 'Pause')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setEnemiesAutoAttack((v) => !v)}
                    title={
                      locale === 'hu'
                        ? 'Csak az ellenségek automatikus támadásainak szüneteltetése kísérletezéshez'
                        : 'Pause only enemy auto-attacks while letting cooldown time tick'
                    }
                    className={`flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer ${
                      enemiesAutoAttack
                        ? 'border-[#B74541]/70 bg-red-950/30 text-[#E68A86]'
                        : 'border-[#665B48] bg-[#17191B] text-[#B2ADA0] hover:border-[#C6A365]'
                    }`}
                  >
                    <Swords className="w-3 h-3" />
                    <span>
                      {enemiesAutoAttack
                        ? locale === 'hu'
                          ? 'Ellenségek: Aktív'
                          : 'Enemies: Active'
                        : locale === 'hu'
                        ? 'Ellenségek: Szünet'
                        : 'Enemies: Paused'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const prevQ = { ...rt.getInventory().quantities };
                      setPrevQuantities(prevQ);
                      rt.advanceTime(1000);
                    }}
                    className="px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    +1s
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const nextMs = rt.getNextScheduledEventMs();
                      if (nextMs !== null) {
                        rt.advanceTime(nextMs);
                      }
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    <FastForward className="w-3 h-3 text-[#C6A365]" />
                    <span>{locale === 'hu' ? 'Következő esemény' : 'Skip Event'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSetup((s) => !s)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer ${
                      showSetup
                        ? 'border-[#C6A365] bg-[#C6A365] text-[#17191B] font-semibold'
                        : 'border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365]'
                    }`}
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>{locale === 'hu' ? 'Csapat/Ellenség beállítás' : 'Setup'}</span>
                  </button>
                </div>
              </div>

              {showSetup && (
                <SandboxSetupPanel
                  bundle={fixtureBundle}
                  locale={locale}
                  runtime={rt}
                  onClose={() => setShowSetup(false)}
                  onEncounterChanged={(firstId) => {
                    enemyNextAttackAtRef.current = {};
                    setSelectedTargetId(firstId);
                  }}
                  onPartyChanged={(firstHeroId) => setSelectedActorId(firstHeroId)}
                />
              )}

              {lastRejection && (
                <div
                  role="alert"
                  className="bg-red-950/60 border border-[#B74541] rounded px-4 py-2.5 text-xs text-[#E68A86] flex items-center justify-between gap-2"
                >
                  <span>
                    <strong>{locale === 'hu' ? 'Akció elutasítva' : 'Action Rejected'}: </strong>
                    {lastRejection}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLastRejection(null)}
                    className="text-[#EEE3CA] cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              )}

              {/* Desktop 3-Column Row: Party | Enemies | Live Action Log */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Col 1: Party Cards + Party Items & Actions */}
                <section className="lg:col-span-4 bg-[#292A28] border border-[#665B48]/70 rounded p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#665B48]/50 pb-2">
                    <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                      {locale === 'hu' ? 'Csapattagok & Akciók' : 'Party & Actions'}
                    </h3>
                    <select
                      aria-label={locale === 'hu' ? 'Aktív karakter' : 'Active character'}
                      value={activeActor.id}
                      onChange={(e) => setSelectedActorId(e.target.value)}
                      className="px-2 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[11px] text-[#EEE3CA]"
                    >
                      {party.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* HP set & Mana set side-by-side for the selected actor */}
                  <div className="flex flex-wrap items-center gap-3 text-xs bg-[#17191B]/60 border border-[#665B48]/40 rounded px-2.5 py-1.5">
                    <label className="flex items-center gap-1.5 text-[#B2ADA0]">
                      <span>{locale === 'hu' ? 'HP beállítás' : 'Set HP'}:</span>
                      <input
                        type="number"
                        aria-label="Set HP"
                        min={0}
                        max={activeActor.maxHp}
                        value={activeActor.currentHp}
                        onChange={(e) => {
                          const nextHp = Math.max(0, Math.min(activeActor.maxHp, Number(e.target.value) || 0));
                          const nextStatuses =
                            nextHp > 0
                              ? activeActor.activeStatuses.filter((s) => s !== 'downed' && s !== 'dead')
                              : activeActor.activeStatuses.includes('downed')
                              ? activeActor.activeStatuses
                              : [...activeActor.activeStatuses, 'downed' as const];
                          rt.patchActiveMember(activeActor.id, {
                            currentHp: nextHp,
                            activeStatuses: nextStatuses,
                          });
                        }}
                        className="w-14 px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#E68A86] font-mono"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[#B2ADA0]">
                      <span>{locale === 'hu' ? 'Mana beállítás' : 'Set Mana'}:</span>
                      <input
                        type="number"
                        aria-label="Set Mana"
                        min={0}
                        max={activeActorSheet.maxMana}
                        disabled={activeActorSheet.maxMana === 0}
                        value={activeActorSheet.currentMana}
                        onChange={(e) =>
                          rt.patchActiveMember(activeActor.id, {
                            currentMana: Math.max(
                              0,
                              Math.min(activeActorSheet.maxMana, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-14 px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#3C8EB8] font-mono disabled:opacity-40"
                      />
                    </label>
                  </div>

                  {party.map((member) => {
                    const sheet = rt.getCharacterSheet(member.id);
                    const effects = rt.getActiveTimedEffects(member.id);
                    const isTarget = selectedTargetId === member.id;
                    const isActor = activeActor.id === member.id;
                    const isFallen =
                      member.currentHp <= 0 ||
                      member.activeStatuses.includes('dead') ||
                      member.activeStatuses.includes('downed');
                    const memberAnim = statAnims[member.id];
                    const hpAnim = memberAnim?.hp;
                    const manaAnim = memberAnim?.mana;
                    const weaponDef = member.equipped.main_hand
                      ? fixtureBundle.items.find((i) => i.id === member.equipped.main_hand)
                      : undefined;
                    return (
                      <div
                        key={member.id}
                        onClick={() => setSelectedActorId(member.id)}
                        className={`border rounded p-2.5 flex flex-col gap-2 cursor-pointer transition-colors ${
                          isFallen
                            ? 'bg-[#111214] border-[#3F3A31]/55 opacity-65'
                            : isTarget
                            ? 'bg-[#17191B] border-[#C6A365]'
                            : isActor
                            ? 'bg-[#17191B] border-[#3C8EB8]/80'
                            : 'bg-[#17191B] border-[#665B48]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-sm font-semibold ${
                                  isFallen
                                    ? 'text-[#6E6A61] line-through decoration-[#5C5850]'
                                    : 'text-[#EEE3CA]'
                                }`}
                              >
                                {member.name}
                              </span>
                              <span className={`text-[11px] font-mono ${isFallen ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                                AC {sheet.effectiveAc} · {member.row}
                              </span>
                              {isFallen && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1616] border border-[#5B3533]/60 text-[#8F6562]">
                                  {member.activeStatuses.includes('dead')
                                    ? locale === 'hu'
                                      ? 'Halott'
                                      : 'Dead'
                                    : locale === 'hu'
                                    ? 'Harcképtelen'
                                    : 'Downed'}
                                </span>
                              )}
                            </div>
                            <div className={`text-[10px] font-mono ${isFallen ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                              THAC0 {sheet.modifiedThac0} ·{' '}
                              {weaponDef
                                ? `${weaponDef.name[locale]} (${weaponDef.weaponStats?.damageDice})`
                                : '1d4'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={isFallen}
                              onClick={() => {
                                const targetId = resolveEnemyTargetId();
                                recordSandboxAction(
                                  `${member.name}: ${locale === 'hu' ? 'Támadás' : 'Attack'}`,
                                  () => rt.performAttack({ attackerId: member.id, targetId })
                                );
                              }}
                              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                                isFallen
                                  ? 'bg-[#252523] text-[#6E6A61] border border-[#3F3A31]/50 cursor-not-allowed'
                                  : 'bg-[#C6A365] text-[#17191B] hover:bg-[#d6b67c] cursor-pointer'
                              }`}
                            >
                              <Swords className="w-3 h-3" />
                              <span>{locale === 'hu' ? 'Támadás' : 'Attack'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedTargetId(member.id)}
                              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                                isTarget
                                  ? 'bg-[#C6A365]/20 text-[#C6A365] border-[#C6A365] font-semibold'
                                  : isFallen
                                  ? 'bg-[#1D1E1D] text-[#6E6A61] border-[#4A4439]/60'
                                  : 'bg-[#292A28] text-[#B2ADA0] border-[#665B48]'
                              }`}
                            >
                              {isTarget
                                ? locale === 'hu'
                                  ? 'Célpont'
                                  : 'Target'
                                : locale === 'hu'
                                ? 'Célzás'
                                : 'Select'}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                          <div>
                            <div className={`flex justify-between mb-0.5 ${isFallen ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                              <span>HP</span>
                              <span
                                key={`hp-${member.id}-${hpAnim?.seq ?? 0}`}
                                className={
                                  hpAnim?.dir === 'loss'
                                    ? 'animate-stat-shake text-[#FF7B76] font-bold'
                                    : hpAnim?.dir === 'gain'
                                    ? 'animate-stat-glow-hp text-emerald-300 font-bold'
                                    : isFallen
                                    ? 'text-[#6E6A61]'
                                    : 'text-[#EEE3CA]'
                                }
                              >
                                {member.currentHp}/{member.maxHp}
                                {hpAnim && (
                                  <span className="ml-1 text-[10px]">
                                    ({hpAnim.delta > 0 ? `+${hpAnim.delta}` : hpAnim.delta})
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="h-2 rounded bg-[#292A28] overflow-hidden">
                              <div
                                className={`h-full transition-all duration-300 ${
                                  hpAnim?.dir === 'gain'
                                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                                    : hpAnim?.dir === 'loss'
                                    ? 'bg-[#FF5E57]'
                                    : isFallen
                                    ? 'bg-[#5A3231]'
                                    : 'bg-[#B74541]'
                                }`}
                                style={{ width: `${Math.round((member.currentHp / member.maxHp) * 100)}%` }}
                              />
                            </div>
                          </div>

                          {sheet.maxMana > 0 ? (
                            <div>
                              <div className={`flex justify-between mb-0.5 ${isFallen ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                                <span>Mana</span>
                                <span
                                  key={`mana-${member.id}-${manaAnim?.seq ?? 0}`}
                                  className={
                                    manaAnim?.dir === 'loss'
                                      ? 'animate-stat-shake text-[#7CC4E8] font-bold'
                                      : manaAnim?.dir === 'gain'
                                      ? 'animate-stat-glow-mana text-sky-300 font-bold'
                                      : isFallen
                                      ? 'text-[#4E636E]'
                                      : 'text-[#3C8EB8]'
                                  }
                                >
                                  {sheet.currentMana}/{sheet.maxMana}
                                  {manaAnim && (
                                    <span className="ml-1 text-[10px]">
                                      ({manaAnim.delta > 0 ? `+${manaAnim.delta}` : manaAnim.delta})
                                    </span>
                                  )}
                                </span>
                              </div>
                              <div className="h-2 rounded bg-[#292A28] overflow-hidden">
                                <div
                                  className={`h-full transition-all duration-300 ${
                                    manaAnim?.dir === 'gain'
                                      ? 'bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.75)]'
                                      : isFallen
                                      ? 'bg-[#2C4B5C]'
                                      : 'bg-[#3C8EB8]'
                                  }`}
                                  style={{ width: `${Math.round((sheet.currentMana / sheet.maxMana) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <div className={`flex items-end text-[10px] ${isFallen ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                              {locale === 'hu' ? 'Harci erőforrás nélkül' : 'Martial (no mana)'}
                            </div>
                          )}
                        </div>

                        {(member.activeStatuses.length > 0 || effects.length > 0) && (
                          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                            {member.activeStatuses
                              .filter((st) => !effects.some((ef) => ef.applyStatus === st))
                              .map((st) => (
                                <span
                                  key={st}
                                  className="px-1.5 py-0.5 rounded bg-red-950/60 border border-[#B74541]/60 text-[#E68A86]"
                                >
                                  {st}
                                </span>
                              ))}
                            {effects.map((eff) => (
                              <span
                                key={eff.id}
                                className="px-2 py-0.5 rounded bg-[#292A28] border border-[#C6A365]/60 text-[#C6A365]"
                              >
                                {eff.sourceSpellId} ({((eff.expiresAtMs - rt.getClockMs()) / 1000).toFixed(1)}s)
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Party Items, Rest & Persistence Controls (moved from Enemies card) */}
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#665B48]/50">
                    <button
                      type="button"
                      onClick={() => {
                        const targetAlly = activeActorSheet.maxMana > 0 ? activeActor.id : mage.id;
                        recordSandboxAction(locale === 'hu' ? 'Manaital' : 'Mana Potion', () =>
                          rt.useItem({ actorId: targetAlly, itemId: 'potion_mana', targetId: targetAlly })
                        );
                      }}
                      className="px-2 py-1 rounded border border-[#3C8EB8]/70 bg-[#17191B] text-[11px] text-[#3C8EB8] hover:bg-[#1e262c] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Manaital' : 'Mana Potion'} ({inventory.quantities.potion_mana ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const allyTarget = resolveAllyTargetId();
                        const giver = party.find((p) => p.currentHp > 0) ?? activeActor;
                        recordSandboxAction(locale === 'hu' ? 'Gyógyital' : 'Healing Potion', () =>
                          rt.useItem({ actorId: giver.id, itemId: 'potion_healing', targetId: allyTarget })
                        );
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded border border-[#B74541]/70 bg-[#17191B] text-[11px] text-[#E68A86] hover:bg-red-950/30 cursor-pointer"
                    >
                      <Heart className="w-3 h-3" />
                      <span>
                        {locale === 'hu' ? 'Gyógyital' : 'Heal Potion'} ({inventory.quantities.potion_healing ?? 0})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        recordSandboxAction(locale === 'hu' ? 'Tűzlövedék tekercs' : 'Flame Scroll', () =>
                          rt.useItem({
                            actorId: activeActor.currentHp > 0 ? activeActor.id : mage.id,
                            itemId: 'scroll_fire_spell',
                            targetId: resolveEnemyTargetId(),
                          })
                        )
                      }
                      className="px-2 py-1 rounded border border-[#C6A365]/70 bg-[#17191B] text-[11px] text-[#C6A365] hover:bg-[#23201b] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Tűz tekercs' : 'Fire Scroll'} ({inventory.quantities.scroll_fire_spell ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const outcomes = rt.restParty();
                        const m = outcomes.find((o) => o.memberId === mage.id);
                        const totalHp = outcomes.reduce((sum, o) => sum + o.hpRecovered, 0);
                        setLastRejection(null);
                        setSandboxLog((prev) => [
                          {
                            index: prev.length + 1,
                            clockMs: rt.getClockMs(),
                            label: locale === 'hu' ? 'Pihenés (+HP/Mana)' : 'Party Rest (+HP/Mana)',
                            outcome: {
                              ok: true,
                              events: [],
                              trace: {
                                action: 'rest',
                                actorId: 'party',
                                targetIds: party.map((p) => p.id),
                                clockMs: rt.getClockMs(),
                                formula: '+25% maxHP · +50% maxMana',
                                requiresHitRoll: false,
                                rolls: [],
                                modifiers: [
                                  { label: 'HP Recovered', value: totalHp },
                                  { label: 'Mana Recovered', value: m?.manaRecovered ?? 0 },
                                ],
                                manaAfter: m?.currentMana,
                                inventoryDiff: [],
                              },
                            },
                          },
                          ...prev.slice(0, 39),
                        ]);
                      }}
                      className="px-2 py-1 rounded border border-[#665B48] bg-[#17191B] text-[11px] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Pihenés (+HP/Mana)' : 'Rest (+HP/Mana)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedJsonSnapshot(rt.serializeState())}
                      className="flex items-center gap-1 px-2 py-1 rounded border border-[#665B48] bg-[#17191B] text-[11px] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      <span>{locale === 'hu' ? 'Mentés' : 'Save'}</span>
                    </button>
                    {savedJsonSnapshot && (
                      <button
                        type="button"
                        onClick={() => rt.hydrateState(savedJsonSnapshot)}
                        className="px-2 py-1 rounded border border-emerald-700/70 bg-emerald-950/40 text-[11px] text-emerald-300 cursor-pointer"
                      >
                        {locale === 'hu' ? 'Betöltés' : 'Load'}
                      </button>
                    )}
                  </div>

                  {/* Compact Square Spell Tiles inside Party Card */}
                  <div className="pt-2 border-t border-[#665B48]/50 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-display uppercase tracking-wider font-bold text-[#C6A365] whitespace-nowrap">
                        {locale === 'hu' ? `Varázslatok · ${mage.name}` : `Spells · ${mage.name}`}
                      </span>
                      <span className="text-[10px] text-[#B2ADA0] whitespace-nowrap">
                        {locale === 'hu' ? 'Kattintás: varázslás' : 'Click to cast'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                      {fixtureBundle.spells.map((spell, idx) => {
                        const caster = (activeActor.learnedSpellIds ?? activeActor.spellbookIds).includes(spell.id)
                          ? activeActor
                          : mage;
                        const casterSheet = rt.getCharacterSheet(caster.id);
                        const totalCd = spell.cooldownMs ?? (spell.cooldownSec ?? 0) * 1000;
                        const remCd = rt.getCooldownRemainingMs(caster.id, spell.id);
                        const readyPct =
                          totalCd > 0
                            ? Math.max(0, Math.min(100, Math.round(((totalCd - remCd) / totalCd) * 100)))
                            : 100;
                        const tierMap = fixtureBundle.globalRules.tierComponentMap as
                          | Record<string, string | undefined>
                          | undefined;
                        const tierCompId =
                          spell.componentTier && spell.componentTier !== 'none'
                            ? tierMap?.[String(spell.tier)]
                            : undefined;

                        const manaCost = spell.manaCost ?? 0;
                        const hasMana = manaCost <= casterSheet.currentMana;
                        const hasTierComp = !tierCompId || (inventory.quantities[tierCompId] ?? 0) >= 1;
                        const missingReasons: string[] = [];
                        if (!hasMana) {
                          missingReasons.push(
                            locale === 'hu'
                              ? `Kevés mana (${casterSheet.currentMana}/${manaCost})`
                              : `Low mana (${casterSheet.currentMana}/${manaCost})`
                          );
                        }
                        if (remCd > 0) {
                          missingReasons.push(`${(remCd / 1000).toFixed(1)}s cooldown`);
                        }
                        if (tierCompId && !hasTierComp) {
                          const def = fixtureBundle.items.find((i) => i.id === tierCompId);
                          missingReasons.push(
                            locale === 'hu'
                              ? `Hiányzik 1× ${def?.name.hu ?? tierCompId}`
                              : `Missing 1× ${def?.name.en ?? tierCompId}`
                          );
                        }
                        for (const extra of spell.extraComponents ?? []) {
                          if ((inventory.quantities[extra.itemId] ?? 0) < extra.quantity) {
                            const def = fixtureBundle.items.find((i) => i.id === extra.itemId);
                            missingReasons.push(
                              locale === 'hu'
                                ? `Hiányzik ${extra.quantity}× ${def?.name.hu ?? extra.itemId}`
                                : `Missing ${extra.quantity}× ${def?.name.en ?? extra.itemId}`
                            );
                          }
                        }

                        const isReady = missingReasons.length === 0;
                        const tooltipAnchor =
                          idx === 0 ? 'left-0' : idx >= 3 ? 'right-0' : 'left-1/2 -translate-x-1/2';

                        return (
                          <div key={spell.id} className="relative group">
                            <button
                              type="button"
                              aria-label={spell.name[locale]}
                              onClick={() => handleSandboxCast(spell)}
                              className={`w-full aspect-square p-1.5 rounded border flex flex-col items-center justify-between relative overflow-hidden transition cursor-pointer ${
                                isReady
                                  ? 'bg-[#17191B] border-[#C6A365]/75 hover:border-[#C6A365] hover:bg-[#232018] text-[#EEE3CA]'
                                  : 'bg-[#131416] border-[#4A4439]/45 text-[#757168] opacity-60 hover:opacity-85 hover:border-[#B74541]/60'
                              }`}
                            >
                              {remCd > 0 && (
                                <span className="absolute top-0.5 right-1 text-[9px] font-mono font-bold text-[#C6A365]">
                                  {(remCd / 1000).toFixed(0)}s
                                </span>
                              )}

                              <div className="flex-1 flex items-center justify-center">
                                {renderSpellIcon(spell, isReady)}
                              </div>

                              <div className="w-full flex items-center justify-center gap-1 text-[10px] font-mono leading-none pb-1">
                                <span
                                  className={
                                    hasMana
                                      ? isReady
                                        ? 'text-[#3C8EB8] font-bold'
                                        : 'text-[#3C8EB8]/75 font-bold'
                                      : 'text-[#B74541] font-bold'
                                  }
                                >
                                  {manaCost}M
                                </span>

                                {tierCompId && (
                                  <span
                                    className={`inline-flex items-center ${
                                      hasTierComp
                                        ? getComponentVisualMeta(tierCompId).colorClass
                                        : 'text-[#6F6B61] opacity-60'
                                    }`}
                                  >
                                    {getComponentVisualMeta(tierCompId).renderIcon('w-2.5 h-2.5')}
                                  </span>
                                )}

                                {(spell.extraComponents ?? []).map((ex) => {
                                  const hasEx = (inventory.quantities[ex.itemId] ?? 0) >= ex.quantity;
                                  const meta = getComponentVisualMeta(ex.itemId);
                                  return (
                                    <span
                                      key={ex.itemId}
                                      className={`inline-flex items-center ${
                                        hasEx ? meta.colorClass : 'text-[#6F6B61] opacity-60'
                                      }`}
                                    >
                                      {meta.renderIcon('w-2.5 h-2.5')}
                                    </span>
                                  );
                                })}
                              </div>

                              {/* B04 Left-to-right Cooldown Illuminating Bar */}
                              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-[#292A28]">
                                <div
                                  className={`h-full transition-all duration-150 ${
                                    remCd > 0
                                      ? 'bg-[#C6A365]/80'
                                      : isReady
                                      ? 'bg-[#3C8EB8]'
                                      : 'bg-[#4A4439]'
                                  }`}
                                  style={{ width: `${readyPct}%` }}
                                />
                              </div>
                            </button>

                            {/* Rich Hover / Focus Tooltip */}
                            <div
                              role="tooltip"
                              className={`hidden group-hover:block group-focus-within:block absolute bottom-full mb-2 w-60 p-2.5 rounded bg-[#111214] border border-[#C6A365]/85 shadow-2xl z-40 pointer-events-none text-left space-y-1.5 ${tooltipAnchor}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#EEE3CA]">{spell.name[locale]}</span>
                                <span className="text-[10px] font-mono text-[#3C8EB8] font-semibold shrink-0">
                                  {manaCost} Mana · {spell.cooldownSec ?? 0}s CD
                                </span>
                              </div>
                              <p className="text-[11px] text-[#B2ADA0] leading-snug">
                                {spell.description[locale]}
                              </p>
                              <div className="flex flex-wrap gap-1 pt-0.5 text-[10px] font-mono">
                                {tierCompId && (
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                                      getComponentVisualMeta(tierCompId).badgeClass
                                    }`}
                                  >
                                    {getComponentVisualMeta(tierCompId).renderIcon('w-2.5 h-2.5')}
                                    <span>
                                      1× {fixtureBundle.items.find((i) => i.id === tierCompId)?.name[locale]}
                                    </span>
                                  </span>
                                )}
                                {(spell.extraComponents ?? []).map((ex) => {
                                  const meta = getComponentVisualMeta(ex.itemId);
                                  return (
                                    <span
                                      key={ex.itemId}
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${meta.badgeClass}`}
                                    >
                                      {meta.renderIcon('w-2.5 h-2.5')}
                                      <span>
                                        {ex.quantity}×{' '}
                                        {fixtureBundle.items.find((i) => i.id === ex.itemId)?.name[locale]}
                                      </span>
                                    </span>
                                  );
                                })}
                                {!tierCompId &&
                                  (!spell.extraComponents || spell.extraComponents.length === 0) && (
                                    <span className="text-[#B2ADA0]">
                                      {locale === 'hu' ? 'Csak mana költség' : 'Mana cost only'}
                                    </span>
                                  )}
                              </div>
                              {missingReasons.length > 0 && (
                                <div className="text-[10px] font-mono text-[#E68A86] pt-0.5 border-t border-[#665B48]/40">
                                  {missingReasons.join(' · ')}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Col 2: Enemy Cards with Target, Attack & Cast */}
                <section className="lg:col-span-4 bg-[#292A28] border border-[#665B48]/70 rounded p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 border-b border-[#665B48]/50 pb-2">
                    <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                      {locale === 'hu' ? 'Ellenségek & Támadások' : 'Enemies & Actions'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        const currentIds = encounter.map((e) => e.monsterId);
                        const spawned = rt.spawnEncounter(
                          currentIds.length > 0 ? currentIds : ['orc_warrior', 'goblin_shaman']
                        );
                        enemyNextAttackAtRef.current = {};
                        if (spawned[0]) setSelectedTargetId(spawned[0].instanceId);
                      }}
                      className="px-2 py-1 rounded border border-[#665B48] bg-[#17191B] text-[11px] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Ellenségek visszaállítása' : 'Respawn Enemies'}
                    </button>
                  </div>

                  {encounter.map((mon) => {
                    const isSelected = selectedTargetId === mon.instanceId;
                    const isDefeated = mon.currentHp <= 0 || mon.moraleBroken;
                    const monHpAnim = statAnims[mon.instanceId]?.hp;
                    const resEntries = Object.entries(mon.resistances).filter(([, v]) => (v ?? 0) > 0);
                    const primaryAttack = mon.attacks[0];
                    const livingHeroTarget =
                      party.find((p) => p.currentHp > 0 && p.row === 'front') ??
                      party.find((p) => p.currentHp > 0);
                    return (
                      <div
                        key={mon.instanceId}
                        className={`border rounded p-2.5 flex flex-col gap-2 transition-colors ${
                          isDefeated
                            ? 'bg-[#111214] border-[#3F3A31]/55 opacity-55'
                            : isSelected
                            ? 'bg-[#17191B] border-[#C6A365]'
                            : 'bg-[#17191B] border-[#665B48]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-sm font-semibold ${
                                  isDefeated
                                    ? 'text-[#6E6A61] line-through decoration-[#5C5850]'
                                    : 'text-[#EEE3CA]'
                                }`}
                              >
                                {mon.name[locale]}
                              </span>
                              {isDefeated && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1616] border border-[#5B3533]/60 text-[#8F6562]">
                                  {mon.moraleBroken
                                    ? locale === 'hu'
                                      ? 'Megfutamodott'
                                      : 'Routed'
                                    : locale === 'hu'
                                    ? 'Legyőzve'
                                    : 'Defeated'}
                                </span>
                              )}
                            </div>
                            <div className={`text-[11px] font-mono ${isDefeated ? 'text-[#545049]' : 'text-[#B2ADA0]'}`}>
                              AC {mon.ac} · THAC0 {mon.thac0} · {mon.row}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedTargetId(mon.instanceId)}
                            className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer shrink-0 ${
                              isSelected
                                ? isDefeated
                                  ? 'bg-[#4A4439]/40 text-[#8E877A] border-[#665B48]'
                                  : 'bg-[#C6A365] text-[#17191B] border-[#C6A365] font-semibold'
                                : isDefeated
                                ? 'bg-[#1D1E1D] text-[#6E6A61] border-[#4A4439]/60'
                                : 'bg-[#292A28] text-[#B2ADA0] border-[#665B48]'
                            }`}
                          >
                            {isSelected
                              ? locale === 'hu'
                                ? 'Aktív célpont'
                                : 'Active Target'
                              : locale === 'hu'
                              ? 'Célzás'
                              : 'Target'}
                          </button>
                        </div>

                        <div
                          className={`space-y-1 text-xs font-mono tabular-nums ${
                            isDefeated ? 'text-[#545049]' : 'text-[#B2ADA0]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span>
                              HP:{' '}
                              <strong
                                key={`hp-${mon.instanceId}-${monHpAnim?.seq ?? 0}`}
                                className={
                                  monHpAnim?.dir === 'loss'
                                    ? 'animate-stat-shake text-[#FF7B76]'
                                    : monHpAnim?.dir === 'gain'
                                    ? 'animate-stat-glow-hp text-emerald-300'
                                    : isDefeated
                                    ? 'text-[#6E6A61]'
                                    : 'text-[#EEE3CA]'
                                }
                              >
                                {mon.currentHp}/{mon.maxHp}
                                {monHpAnim && (
                                  <span className="ml-1 text-[10px]">
                                    ({monHpAnim.delta > 0 ? `+${monHpAnim.delta}` : monHpAnim.delta})
                                  </span>
                                )}
                              </strong>
                            </span>
                            <span className="text-[11px]">
                              {locale === 'hu' ? 'Ellenállás' : 'Res'}:{' '}
                              {resEntries.length > 0
                                ? resEntries.map(([k, v]) => `${k} ${Math.round((v ?? 0) * 100)}%`).join(', ')
                                : locale === 'hu'
                                ? 'nincs'
                                : 'none'}
                            </span>
                          </div>
                          <div className="h-1.5 rounded bg-[#292A28] overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                monHpAnim?.dir === 'gain'
                                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                                  : monHpAnim?.dir === 'loss'
                                  ? 'bg-[#FF5E57]'
                                  : isDefeated
                                  ? 'bg-[#5A3231]'
                                  : 'bg-[#B74541]'
                              }`}
                              style={{ width: `${Math.round((mon.currentHp / Math.max(1, mon.maxHp)) * 100)}%` }}
                            />
                          </div>
                        </div>

                        {mon.activeStatuses.length > 0 && (
                          <div className="flex flex-wrap gap-1 text-[11px] font-mono">
                            {mon.activeStatuses.map((s) => (
                              <span
                                key={s}
                                className={`px-1.5 py-0.5 rounded ${
                                  isDefeated ? 'bg-[#1D1616] text-[#7D5B58]' : 'bg-red-950/60 text-[#E68A86]'
                                }`}
                              >
                                {s}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Enemy Manual Melee Attack & Spells */}
                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#665B48]/40">
                          <button
                            type="button"
                            disabled={isDefeated}
                            onClick={() => {
                              const targetId =
                                selectedTargetId.startsWith('char_')
                                  ? selectedTargetId
                                  : livingHeroTarget?.id ?? party[0]?.id ?? '';
                              const targetHero = party.find((p) => p.id === targetId);
                              recordSandboxAction(
                                `${mon.name[locale]} → ${primaryAttack?.name[locale] ?? 'Attack'} (${targetHero?.name ?? targetId})`,
                                () => rt.performAttack({ attackerId: mon.instanceId, targetId })
                              );
                            }}
                            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] ${
                              isDefeated
                                ? 'border-[#3F3A31]/50 bg-[#1B1C1B] text-[#6E6A61] cursor-not-allowed'
                                : 'border-[#B74541]/70 bg-[#292A28] text-[#E68A86] hover:bg-red-950/40 cursor-pointer'
                            }`}
                          >
                            <Swords className="w-3 h-3" />
                            <span>
                              {primaryAttack?.name[locale] ?? (locale === 'hu' ? 'Támadás' : 'Attack')} ({primaryAttack?.damageDice ?? '1d6'})
                            </span>
                          </button>

                          {(mon.spellIds ?? []).map((spId) => {
                            const sp = fixtureBundle.spells.find((s) => s.id === spId);
                            if (!sp) return null;
                            return (
                              <button
                                key={spId}
                                type="button"
                                disabled={isDefeated}
                                onClick={() => {
                                  const targetId =
                                    selectedTargetId.startsWith('char_')
                                      ? selectedTargetId
                                      : livingHeroTarget?.id ?? party[0]?.id ?? '';
                                  const targetHero = party.find((p) => p.id === targetId);
                                  recordSandboxAction(
                                    `${mon.name[locale]} → ${sp.name[locale]} (${targetHero?.name ?? targetId})`,
                                    () =>
                                      rt.performMonsterCast({
                                        monsterInstanceId: mon.instanceId,
                                        spellId: sp.id,
                                        targetIds: [targetId],
                                      })
                                  );
                                }}
                                className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] ${
                                  isDefeated
                                    ? 'border-[#3F3A31]/50 bg-[#1B1C1B] text-[#6E6A61] cursor-not-allowed'
                                    : 'border-[#3C8EB8]/70 bg-[#292A28] text-[#3C8EB8] hover:bg-[#1e262c] cursor-pointer'
                                }`}
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>{sp.name[locale]}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </section>

                {/* Col 3: Readable Core Resolution Trace Action Log (Always Visible Next to Party & Enemies) */}
                <section className="lg:col-span-4 bg-[#292A28] border border-[#665B48]/70 rounded p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 border-b border-[#665B48]/50 pb-2">
                    <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                      {locale === 'hu' ? 'Akciónapló (Képlet & Dobások)' : 'Action Log (Formulas & Rolls)'}
                    </h3>
                    {sandboxLog.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSandboxLog([])}
                        className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#665B48] bg-[#17191B] text-[11px] text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{locale === 'hu' ? 'Töröl' : 'Clear'}</span>
                      </button>
                    )}
                  </div>
                  {sandboxLog.length === 0 ? (
                    <div className="text-xs text-[#B2ADA0] bg-[#17191B] border border-[#665B48]/40 rounded p-3">
                      {locale === 'hu'
                        ? 'Indíts támadást, varázslatot, italt vagy craftot; minden dobás, képlet és állapotváltozás itt látszik valós időben.'
                        : 'Trigger an attack, spell, item, or craft to inspect formulas, dice rolls, and state diffs live.'}
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                      {sandboxLog.map((entry) => {
                        const missEvt = entry.outcome.events.find((e) => e.type === 'MISS');
                        const dmgEvt = entry.outcome.events.find((e) => e.type === 'DAMAGE');
                        return (
                          <div
                            key={entry.index}
                            className="bg-[#17191B]/90 border border-[#665B48]/60 rounded p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-semibold text-[#EEE3CA]">
                                #{entry.index} [{(entry.clockMs / 1000).toFixed(1)}s] {entry.label}
                              </span>
                              <span
                                className={
                                  !entry.outcome.ok
                                    ? 'text-[#E68A86] font-mono text-[11px]'
                                    : missEvt
                                    ? 'text-[#B2ADA0] font-mono text-[11px]'
                                    : 'text-emerald-300 font-mono text-[11px]'
                                }
                              >
                                {!entry.outcome.ok
                                  ? `${entry.outcome.errorCode}: ${entry.outcome.messageLocalized?.[locale] ?? entry.outcome.message}`
                                  : missEvt
                                  ? 'MISS'
                                  : dmgEvt && 'amount' in dmgEvt
                                  ? `HIT (${dmgEvt.amount})`
                                  : 'OK'}
                              </span>
                            </div>
                            {renderTraceBlock(entry.outcome.trace)}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Inventory & Craft Grid */}
              <InventoryCraftView
                bundle={fixtureBundle}
                locale={locale}
                inventory={inventory}
                previousQuantities={prevQuantities}
                sandboxEditable
                onAdjustQty={(itemId, delta) => {
                  setPrevQuantities({ ...rt.getInventory().quantities });
                  rt.addItem(itemId, delta);
                }}
                onToggleLock={(itemId, locked) => rt.toggleItemLock(itemId, locked)}
                onToggleWorkshop={(avail) => rt.setWorkshopAvailable(avail)}
                onCraft={(recipeId) =>
                  recordSandboxAction(`Craft: ${recipeId}`, () => rt.craftComponent({ recipeId }))
                }
              />
            </div>
          )}

          {/* Exported Report Preview */}
          {reportPreview && (
            <section className="mt-4 bg-[#292A28] border border-[#C6A365]/60 rounded p-3">
              <div className="flex items-center justify-between text-xs mb-2">
                <strong className="text-[#C6A365]">
                  {locale === 'hu' ? 'Exportált JSON jelentés előnézet' : 'Exported JSON Report Preview'}
                </strong>
                <button
                  type="button"
                  onClick={() => setReportPreview(null)}
                  className="text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
                >
                  {locale === 'hu' ? 'Bezár' : 'Dismiss'}
                </button>
              </div>
              <pre className="bg-[#17191B] border border-[#665B48]/50 rounded p-2.5 text-[11px] font-mono text-[#EEE3CA] max-h-48 overflow-auto">
                {JSON.stringify(reportPreview, null, 2)}
              </pre>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
