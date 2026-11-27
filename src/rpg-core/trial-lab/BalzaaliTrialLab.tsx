import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FastForward,
  Flame,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  StepForward,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { createSeededRng } from '../engine/dice';
import { RpgRuntime } from '../runtime/RpgRuntime';
import { ActionOutcome, ResolutionTrace } from '../runtime/events';
import { Locale, SpellDef } from '../types/ruleset.types';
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
  rt.spawnEncounter(['orc_warrior', 'swamp_crawler']);
  return rt;
}

export const BalzaaliTrialLab: React.FC<BalzaaliTrialLabProps> = ({
  isOpen,
  onClose,
  defaultLocale = 'hu',
}) => {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [mode, setMode] = useState<'guided' | 'sandbox'>('guided');
  const [showHelp, setShowHelp] = useState(false);

  // Guided mode state
  const [selectedScenarioId, setSelectedScenarioId] = useState<ScenarioId>('T01');
  const [session, setSession] = useState<ScenarioSession>(() => createScenarioSession('T01'));
  const [allResults, setAllResults] = useState<Record<string, ScenarioRunResult>>({});
  const [autoPlay, setAutoPlay] = useState(false);

  // Sandbox mode state
  const [sandboxSeed, setSandboxSeed] = useState<number>(4242);
  const [sandboxTick, setSandboxTick] = useState(0);
  const [clockPaused, setClockPaused] = useState<boolean>(true);
  const sandboxRuntimeRef = useRef<RpgRuntime | null>(null);
  if (!sandboxRuntimeRef.current) {
    sandboxRuntimeRef.current = createSandboxRuntime(sandboxSeed);
  }
  const [sandboxInitialSnap, setSandboxInitialSnap] = useState<StateSnapshot>(() =>
    captureSnapshot(sandboxRuntimeRef.current!)
  );
  const [prevQuantities, setPrevQuantities] = useState<Record<string, number> | undefined>(undefined);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('orc_warrior_1');
  const [sandboxLog, setSandboxLog] = useState<SandboxLogEntry[]>([]);
  const [lastRejection, setLastRejection] = useState<string | null>(null);
  const [savedJsonSnapshot, setSavedJsonSnapshot] = useState<string | null>(null);

  // Report export / import inspection
  const [reportPreview, setReportPreview] = useState<TrialLabReport | null>(null);
  const [importStatus, setImportStatus] = useState<{ warnings: string[]; error?: string; ok?: boolean } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const rt = sandboxRuntimeRef.current;
    if (!rt) return;
    return rt.subscribe(() => setSandboxTick((n) => n + 1));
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

  // Optional unpaused sandbox simulation tick (explicitly toggleable, paused by default)
  useEffect(() => {
    if (!isOpen || mode !== 'sandbox' || clockPaused) return;
    const id = window.setInterval(() => {
      sandboxRuntimeRef.current?.advanceTime(250);
    }, 250);
    return () => window.clearInterval(id);
  }, [isOpen, mode, clockPaused]);

  const fixtureBundle = useMemo(() => getBalzaaliFixtureBundle(), []);
  const helpEntry = fixtureBundle.helpEntries?.[0];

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
  const mage = party.find((m) => m.id === 'char_balzaali_mage') ?? party[0];
  const mageSheet = rt.getCharacterSheet(mage.id);
  const sandboxSnap = captureSnapshot(rt);

  const resetSandbox = (newSeed: number) => {
    const fresh = createSandboxRuntime(newSeed);
    sandboxRuntimeRef.current = fresh;
    setSandboxSeed(newSeed);
    setSandboxInitialSnap(captureSnapshot(fresh));
    setPrevQuantities(undefined);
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
      ...prev.slice(0, 29),
    ]);
  };

  const handleSandboxCast = (spell: SpellDef) => {
    const targetIds =
      spell.targetScope === 'self'
        ? [mage.id]
        : spell.targetScope === 'single_ally'
        ? [selectedTargetId.startsWith('char_') ? selectedTargetId : 'char_balzaali_guard']
        : spell.targetScope === 'all_allies'
        ? party.map((p) => p.id)
        : spell.targetScope === 'all_enemies'
        ? encounter.map((e) => e.instanceId)
        : [selectedTargetId.startsWith('char_') ? encounter[0]?.instanceId ?? '' : selectedTargetId];

    recordSandboxAction(`${spell.name[locale]}`, () =>
      rt.castSpell({
        casterId: mage.id,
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
              <div className="bg-[#292A28] border border-[#C6A365]/60 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <Sparkles className="w-4 h-4 text-[#C6A365]" />
                  <span className="font-semibold text-[#EEE3CA]">
                    {locale === 'hu'
                      ? 'Szabad kísérletezés mód · Nincs automatikus elvárt kimenet'
                      : 'Free Sandbox Mode · No automated expected outcome'}
                  </span>
                </div>

                {/* Deterministic Seed & Clock Controls */}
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
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    {clockPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    <span>{clockPaused ? (locale === 'hu' ? 'Indítás' : 'Play') : (locale === 'hu' ? 'Szünet' : 'Pause')}</span>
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
                    <span>{locale === 'hu' ? 'Következő eseményhez' : 'Skip Next Event'}</span>
                  </button>
                </div>
              </div>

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

              {/* Characters & Targets */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#665B48]/50 pb-2">
                    <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                      {locale === 'hu' ? 'Csapattagok (Mana & Állapot)' : 'Party Cards (Mana & Statuses)'}
                    </h3>
                    <div className="flex items-center gap-2 text-xs">
                      <label className="flex items-center gap-1 text-[#B2ADA0]">
                        <span>{locale === 'hu' ? 'Mana beállítás' : 'Set Mana'}:</span>
                        <input
                          type="number"
                          min={0}
                          max={mageSheet.maxMana}
                          value={mageSheet.currentMana}
                          onChange={(e) =>
                            rt.patchActiveMember(mage.id, {
                              currentMana: Math.max(0, Math.min(mageSheet.maxMana, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-16 px-2 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#3C8EB8] font-mono"
                        />
                      </label>
                    </div>
                  </div>

                  {party.map((member) => {
                    const sheet = rt.getCharacterSheet(member.id);
                    const effects = rt.getActiveTimedEffects(member.id);
                    const isTarget = selectedTargetId === member.id;
                    return (
                      <div
                        key={member.id}
                        className={`bg-[#17191B] border rounded p-3 flex flex-col gap-2 ${
                          isTarget ? 'border-[#C6A365]' : 'border-[#665B48]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#EEE3CA]">{member.name}</span>
                            <span className="text-[11px] font-mono text-[#B2ADA0]">
                              AC {sheet.effectiveAc} · {member.row}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedTargetId(member.id)}
                            className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                              isTarget
                                ? 'bg-[#C6A365] text-[#17191B] border-[#C6A365] font-semibold'
                                : 'bg-[#292A28] text-[#B2ADA0] border-[#665B48]'
                            }`}
                          >
                            {isTarget
                              ? locale === 'hu'
                                ? 'Kijelölt célpont'
                                : 'Selected Target'
                              : locale === 'hu'
                              ? 'Célpontnak jelöl'
                              : 'Select Target'}
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                          <div>
                            <div className="flex justify-between text-[#B2ADA0] mb-0.5">
                              <span>HP</span>
                              <span className="text-[#EEE3CA]">
                                {member.currentHp}/{member.maxHp}
                              </span>
                            </div>
                            <div className="h-2 rounded bg-[#292A28] overflow-hidden">
                              <div
                                className="h-full bg-[#B74541]"
                                style={{ width: `${Math.round((member.currentHp / member.maxHp) * 100)}%` }}
                              />
                            </div>
                          </div>

                          {sheet.maxMana > 0 && (
                            <div>
                              <div className="flex justify-between text-[#B2ADA0] mb-0.5">
                                <span>Mana</span>
                                <span className="text-[#3C8EB8]">
                                  {sheet.currentMana}/{sheet.maxMana}
                                </span>
                              </div>
                              <div className="h-2 rounded bg-[#292A28] overflow-hidden">
                                <div
                                  className="h-full bg-[#3C8EB8]"
                                  style={{ width: `${Math.round((sheet.currentMana / sheet.maxMana) * 100)}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {(member.activeStatuses.length > 0 || effects.length > 0) && (
                          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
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
                </section>

                {/* Target Cards */}
                <section className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between border-b border-[#665B48]/50 pb-2">
                    <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                      {locale === 'hu' ? 'Célpont kártyák (Ellenségek)' : 'Enemy Target Cards'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        rt.spawnEncounter(['orc_warrior', 'swamp_crawler']);
                        setSelectedTargetId('orc_warrior_1');
                      }}
                      className="px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-[11px] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Ellenségek visszaállítása' : 'Respawn Enemies'}
                    </button>
                  </div>

                  {encounter.map((mon) => {
                    const isSelected = selectedTargetId === mon.instanceId;
                    const resEntries = Object.entries(mon.resistances).filter(([, v]) => (v ?? 0) > 0);
                    return (
                      <div
                        key={mon.instanceId}
                        className={`bg-[#17191B] border rounded p-3 flex flex-col gap-1.5 ${
                          isSelected ? 'border-[#C6A365]' : 'border-[#665B48]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-sm font-semibold text-[#EEE3CA]">
                              {mon.name[locale]}
                            </span>
                            <span className="text-[11px] font-mono text-[#B2ADA0] ml-2">
                              {mon.instanceId} · AC {mon.ac}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedTargetId(mon.instanceId)}
                            className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                              isSelected
                                ? 'bg-[#C6A365] text-[#17191B] border-[#C6A365] font-semibold'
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

                        <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#B2ADA0]">
                          <span>
                            HP:{' '}
                            <strong className={mon.currentHp === 0 ? 'text-[#B74541]' : 'text-[#EEE3CA]'}>
                              {mon.currentHp}/{mon.maxHp}
                            </strong>
                          </span>
                          <span>
                            {locale === 'hu' ? 'Ellenállás' : 'Resists'}:{' '}
                            {resEntries.length > 0
                              ? resEntries.map(([k, v]) => `${k} ${Math.round((v ?? 0) * 100)}%`).join(', ')
                              : locale === 'hu'
                              ? 'nincs'
                              : 'none'}
                          </span>
                        </div>

                        {mon.activeStatuses.length > 0 && (
                          <div className="flex flex-wrap gap-1 text-[11px] font-mono">
                            {mon.activeStatuses.map((s) => (
                              <span key={s} className="px-1.5 py-0.5 rounded bg-red-950/60 text-[#E68A86]">
                                {s}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Quick Item, Rest & Persistence Controls */}
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#665B48]/50">
                    <button
                      type="button"
                      onClick={() =>
                        recordSandboxAction(locale === 'hu' ? 'Manaital' : 'Mana Potion', () =>
                          rt.useItem({ actorId: mage.id, itemId: 'potion_mana', targetId: mage.id })
                        )
                      }
                      className="px-2.5 py-1.5 rounded border border-[#3C8EB8]/70 bg-[#17191B] text-xs text-[#3C8EB8] hover:bg-[#1e262c] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Manaital' : 'Mana Potion'} ({inventory.quantities.potion_mana ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        recordSandboxAction(locale === 'hu' ? 'Tűzlövedék tekercs' : 'Flame Scroll', () =>
                          rt.useItem({
                            actorId: mage.id,
                            itemId: 'scroll_fire_spell',
                            targetId: selectedTargetId.startsWith('char_')
                              ? encounter[0]?.instanceId
                              : selectedTargetId,
                          })
                        )
                      }
                      className="px-2.5 py-1.5 rounded border border-[#C6A365]/70 bg-[#17191B] text-xs text-[#C6A365] hover:bg-[#23201b] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Tűz tekercs' : 'Fire Scroll'} ({inventory.quantities.scroll_fire_spell ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const outcomes = rt.restParty();
                        const m = outcomes.find((o) => o.memberId === mage.id);
                        setLastRejection(null);
                        setSandboxLog((prev) => [
                          {
                            index: prev.length + 1,
                            clockMs: rt.getClockMs(),
                            label: locale === 'hu' ? 'Pihenés' : 'Party Rest',
                            outcome: {
                              ok: true,
                              events: [],
                              trace: {
                                action: 'rest',
                                actorId: 'party',
                                targetIds: [mage.id],
                                clockMs: rt.getClockMs(),
                                formula: '50% maxMana',
                                requiresHitRoll: false,
                                rolls: [],
                                modifiers: [{ label: 'Mana Recovered', value: m?.manaRecovered ?? 0 }],
                                manaAfter: m?.currentMana,
                                inventoryDiff: [],
                              },
                            },
                          },
                          ...prev.slice(0, 29),
                        ]);
                      }}
                      className="px-2.5 py-1.5 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      {locale === 'hu' ? 'Pihenés (+Mana)' : 'Rest (+Mana)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedJsonSnapshot(rt.serializeState())}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      <span>{locale === 'hu' ? 'Állapot mentése' : 'Save State'}</span>
                    </button>
                    {savedJsonSnapshot && (
                      <button
                        type="button"
                        onClick={() => rt.hydrateState(savedJsonSnapshot)}
                        className="px-2.5 py-1.5 rounded border border-emerald-700/70 bg-emerald-950/40 text-xs text-emerald-300 cursor-pointer"
                      >
                        {locale === 'hu' ? 'Mentés betöltése' : 'Load Saved'}
                      </button>
                    )}
                  </div>
                </section>
              </div>

              {/* Spell Cards with Mana, Component & Left-to-Right Cooldown Progress (B04) */}
              <section className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
                <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                  {locale === 'hu' ? 'Varázslatkártyák (Költség, Komponens, Visszatöltődés)' : 'Spell Cards (Cost, Components, Cooldown)'}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {fixtureBundle.spells.map((spell) => {
                    const totalCd = spell.cooldownMs ?? (spell.cooldownSec ?? 0) * 1000;
                    const remCd = rt.getCooldownRemainingMs(mage.id, spell.id);
                    // B04: Left-to-right progress fills as cooldown recovers (0% -> 100% ready)
                    const readyPct = totalCd > 0 ? Math.max(0, Math.min(100, Math.round(((totalCd - remCd) / totalCd) * 100))) : 100;
                    const tierMap = fixtureBundle.globalRules.tierComponentMap as Record<string, string | undefined> | undefined;
                    const tierCompId =
                      spell.componentTier && spell.componentTier !== 'none'
                        ? tierMap?.[String(spell.tier)]
                        : undefined;
                    const missingReasons: string[] = [];
                    if ((spell.manaCost ?? 0) > mageSheet.currentMana) {
                      missingReasons.push(locale === 'hu' ? `Kevés mana (${mageSheet.currentMana}/${spell.manaCost})` : `Low mana`);
                    }
                    if (remCd > 0) {
                      missingReasons.push(`${(remCd / 1000).toFixed(1)}s cooldown`);
                    }
                    if (tierCompId && (inventory.quantities[tierCompId] ?? 0) < 1) {
                      const def = fixtureBundle.items.find((i) => i.id === tierCompId);
                      missingReasons.push(
                        locale === 'hu' ? `Hiányzik 1 ${def?.name.hu ?? tierCompId}` : `Missing 1 ${def?.name.en ?? tierCompId}`
                      );
                    }
                    for (const extra of spell.extraComponents ?? []) {
                      if ((inventory.quantities[extra.itemId] ?? 0) < extra.quantity) {
                        const def = fixtureBundle.items.find((i) => i.id === extra.itemId);
                        missingReasons.push(
                          locale === 'hu' ? `Hiányzik ${extra.quantity} ${def?.name.hu ?? extra.itemId}` : `Missing ${extra.quantity} ${def?.name.en ?? extra.itemId}`
                        );
                      }
                    }

                    return (
                      <div
                        key={spell.id}
                        className="bg-[#17191B] border border-[#665B48]/70 rounded p-3 flex flex-col justify-between gap-2 relative overflow-hidden"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[#EEE3CA] flex items-center gap-1.5">
                              {spell.magicTag === 'fire' ? (
                                <Flame className="w-3.5 h-3.5 text-[#E68A86]" />
                              ) : spell.formula.effectType === 'ac_override' ? (
                                <Shield className="w-3.5 h-3.5 text-[#C6A365]" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5 text-[#3C8EB8]" />
                              )}
                              <span>{spell.name[locale]}</span>
                            </span>
                            <span className="text-xs font-mono text-[#3C8EB8] font-bold">
                              {spell.manaCost ?? 0} Mana
                            </span>
                          </div>

                          <div className="text-[11px] text-[#B2ADA0] mt-1">
                            {spell.description[locale]}
                          </div>

                          <div className="mt-2 flex flex-wrap gap-1 text-[11px] font-mono">
                            {tierCompId && (
                              <span className="px-1.5 py-0.5 rounded bg-[#292A28] border border-[#665B48]/60 text-[#EEE3CA]">
                                1× {fixtureBundle.items.find((i) => i.id === tierCompId)?.name[locale]}
                              </span>
                            )}
                            {(spell.extraComponents ?? []).map((ex) => (
                              <span
                                key={ex.itemId}
                                className="px-1.5 py-0.5 rounded bg-[#292A28] border border-[#C6A365]/60 text-[#C6A365]"
                              >
                                {ex.quantity}× {fixtureBundle.items.find((i) => i.id === ex.itemId)?.name[locale]}
                              </span>
                            ))}
                            {!tierCompId && (!spell.extraComponents || spell.extraComponents.length === 0) && (
                              <span className="text-[#B2ADA0]">
                                {locale === 'hu' ? 'Csak mana' : 'Mana only'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* B04 Left-to-right Cooldown Illuminating Bar */}
                        <div className="space-y-1.5">
                          <div className="h-1.5 rounded bg-[#292A28] overflow-hidden">
                            <div
                              className={`h-full transition-all duration-150 ${
                                remCd > 0 ? 'bg-[#C6A365]/70' : 'bg-[#3C8EB8]'
                              }`}
                              style={{ width: `${readyPct}%` }}
                            />
                          </div>

                          {missingReasons.length > 0 && (
                            <div className="text-[11px] text-[#E68A86] leading-tight">
                              {missingReasons[0]}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => handleSandboxCast(spell)}
                            className={`w-full py-1.5 rounded text-xs font-semibold cursor-pointer ${
                              missingReasons.length === 0
                                ? 'bg-[#C6A365] text-[#17191B] hover:bg-[#d6b67c]'
                                : 'bg-[#292A28] text-[#EEE3CA] border border-[#B74541]/60 hover:border-[#B74541]'
                            }`}
                          >
                            {locale === 'hu' ? 'Varázslás' : 'Cast Spell'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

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

              {/* Readable Core Resolution Trace Action Log */}
              <section className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-2">
                <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
                  {locale === 'hu' ? 'Akciónapló (Core Resolution Trace)' : 'Action Log (Core Resolution Trace)'}
                </h3>
                {sandboxLog.length === 0 ? (
                  <div className="text-xs text-[#B2ADA0] bg-[#17191B] border border-[#665B48]/40 rounded p-3">
                    {locale === 'hu'
                      ? 'Válassz egy varázslatot, italt vagy craft receptet a napló és dobásrészletek megtekintéséhez.'
                      : 'Cast a spell, drink a potion, or craft a component to inspect core resolution traces.'}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {sandboxLog.map((entry) => (
                      <div
                        key={entry.index}
                        className="bg-[#17191B]/80 border border-[#665B48]/60 rounded p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#EEE3CA]">
                            #{entry.index} [{(entry.clockMs / 1000).toFixed(1)}s] {entry.label}
                          </span>
                          <span className={entry.outcome.ok ? 'text-emerald-300 font-mono' : 'text-[#E68A86] font-mono'}>
                            {entry.outcome.ok
                              ? 'OK'
                              : `${entry.outcome.errorCode}: ${entry.outcome.messageLocalized?.[locale] ?? entry.outcome.message}`}
                          </span>
                        </div>
                        {renderTraceBlock(entry.outcome.trace)}
                      </div>
                    ))}
                  </div>
                )}
              </section>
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
