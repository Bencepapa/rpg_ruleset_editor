import React, { useState } from 'react';
import { Plus, RotateCcw, Settings2, Trash2, Users, Swords } from 'lucide-react';
import { RpgRuntime } from '../runtime/RpgRuntime';
import { CharacterSheetState, Locale, RulesetBundle } from '../types/ruleset.types';

interface SandboxSetupPanelProps {
  bundle: RulesetBundle;
  locale: Locale;
  runtime: RpgRuntime;
  onClose: () => void;
  onEncounterChanged: (firstTargetId: string) => void;
  onPartyChanged: (firstHeroId: string) => void;
}

export const SandboxSetupPanel: React.FC<SandboxSetupPanelProps> = ({
  bundle,
  locale,
  runtime,
  onClose,
  onEncounterChanged,
  onPartyChanged,
}) => {
  const party = runtime.getActiveParty();
  const encounter = runtime.getActiveEncounter();
  const weapons = bundle.items.filter((i) => i.category === 'weapon');

  const [draftMonsters, setDraftMonsters] = useState<string[]>(() =>
    encounter.length > 0 ? encounter.map((e) => e.monsterId) : ['orc_warrior', 'goblin_shaman']
  );

  const handleAddMember = (templateIdx: number) => {
    const template = bundle.partyPresets[0]?.members[templateIdx] ?? bundle.partyPresets[0]?.members[0];
    if (!template) return;
    const nextNum = party.length + 1;
    const clone: CharacterSheetState = {
      ...JSON.parse(JSON.stringify(template)),
      id: `char_custom_${Date.now().toString(36)}_${nextNum}`,
      name: `${template.name} #${nextNum}`,
    };
    const nextParty = [...party, clone];
    runtime.loadParty(nextParty);
    onPartyChanged(clone.id);
  };

  const handleRemoveMember = (id: string) => {
    if (party.length <= 1) return;
    const nextParty = party.filter((m) => m.id !== id);
    runtime.loadParty(nextParty);
    onPartyChanged(nextParty[0].id);
  };

  const handleApplyEncounter = (ids: string[]) => {
    const list = ids.length > 0 ? ids : ['orc_warrior'];
    const spawned = runtime.spawnEncounter(list);
    if (spawned[0]) {
      onEncounterChanged(spawned[0].instanceId);
    }
  };

  return (
    <section className="bg-[#292A28] border border-[#C6A365]/70 rounded p-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#665B48]/60 pb-2">
        <div className="flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-[#C6A365]" />
          <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
            {locale === 'hu' ? 'Csapat & Ellenségek beállítása' : 'Party & Encounter Setup'}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded border border-[#665B48] bg-[#17191B] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
        >
          {locale === 'hu' ? 'Bezárás' : 'Done'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Party Setup */}
        <div className="bg-[#17191B] border border-[#665B48]/60 rounded p-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#EEE3CA] flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#C6A365]" />
              {locale === 'hu' ? 'Csapatösszeállítás' : 'Party Roster'} ({party.length})
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleAddMember(0)}
                className="flex items-center gap-1 px-2 py-1 rounded border border-[#3C8EB8]/60 bg-[#292A28] text-[11px] text-[#3C8EB8] hover:border-[#3C8EB8] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {locale === 'hu' ? '+ Mágus' : '+ Mage'}
              </button>
              <button
                type="button"
                onClick={() => handleAddMember(1)}
                className="flex items-center gap-1 px-2 py-1 rounded border border-[#C6A365]/60 bg-[#292A28] text-[11px] text-[#C6A365] hover:border-[#C6A365] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {locale === 'hu' ? '+ Harcos' : '+ Fighter'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const defaultMembers = bundle.partyPresets[0]?.members ?? [];
                  runtime.loadParty(defaultMembers);
                  if (defaultMembers[0]) onPartyChanged(defaultMembers[0].id);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded border border-[#665B48] bg-[#292A28] text-[11px] text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {locale === 'hu' ? 'Alap' : 'Default'}
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {party.map((m) => (
              <div
                key={m.id}
                className="bg-[#292A28]/70 border border-[#665B48]/50 rounded p-2 text-xs flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  aria-label={`Name ${m.id}`}
                  value={m.name}
                  onChange={(e) => runtime.patchActiveMember(m.id, { name: e.target.value })}
                  className="w-28 px-2 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#EEE3CA]"
                />
                <select
                  aria-label={`Row ${m.id}`}
                  value={m.row}
                  onChange={(e) =>
                    runtime.patchActiveMember(m.id, { row: e.target.value as 'front' | 'back' })
                  }
                  className="px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#EEE3CA]"
                >
                  <option value="front">front</option>
                  <option value="back">back</option>
                </select>
                <label className="flex items-center gap-1 text-[11px] font-mono text-[#B2ADA0]">
                  <span>MaxHP</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={m.maxHp}
                    onChange={(e) => {
                      const nextMax = Math.max(1, Number(e.target.value) || 1);
                      runtime.patchActiveMember(m.id, {
                        maxHp: nextMax,
                        currentHp: Math.min(m.currentHp, nextMax),
                      });
                    }}
                    className="w-12 px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#EEE3CA]"
                  />
                </label>
                <label className="flex items-center gap-1 text-[11px] font-mono text-[#B2ADA0]">
                  <span>MaxMana</span>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={m.maxMana ?? 0}
                    onChange={(e) => {
                      const nextMax = Math.max(0, Number(e.target.value) || 0);
                      runtime.patchActiveMember(m.id, {
                        maxMana: nextMax,
                        currentMana: Math.min(m.currentMana ?? 0, nextMax),
                      });
                    }}
                    className="w-12 px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#3C8EB8]"
                  />
                </label>
                <select
                  aria-label={`Weapon ${m.id}`}
                  value={m.equipped.main_hand ?? ''}
                  onChange={(e) =>
                    runtime.patchActiveMember(m.id, {
                      equipped: { ...m.equipped, main_hand: e.target.value },
                    })
                  }
                  className="px-1.5 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[#EEE3CA]"
                >
                  {weapons.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name[locale]} ({w.weaponStats?.damageDice})
                    </option>
                  ))}
                </select>
                {party.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => handleRemoveMember(m.id)}
                    className="ml-auto p-1 rounded border border-[#B74541]/50 text-[#E68A86] hover:bg-red-950/50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Enemy Encounter Setup */}
        <div className="bg-[#17191B] border border-[#665B48]/60 rounded p-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#EEE3CA] flex items-center gap-1.5">
              <Swords className="w-3.5 h-3.5 text-[#E68A86]" />
              {locale === 'hu' ? 'Ellenségek összeállítása' : 'Enemy Encounter Builder'} ({draftMonsters.length})
            </span>
            <button
              type="button"
              onClick={() => handleApplyEncounter(draftMonsters)}
              className="px-2.5 py-1 rounded bg-[#C6A365] text-[#17191B] text-[11px] font-semibold hover:bg-[#d6b67c] cursor-pointer"
            >
              {locale === 'hu' ? 'Csapat generálása' : 'Spawn Encounter'}
            </button>
          </div>

          {/* Add monster catalog buttons */}
          <div className="flex flex-wrap gap-1.5">
            {bundle.monsters.map((mDef) => (
              <button
                key={mDef.id}
                type="button"
                onClick={() => setDraftMonsters((prev) => [...prev, mDef.id])}
                className="flex items-center gap-1 px-2 py-1 rounded border border-[#665B48] bg-[#292A28] text-[11px] text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
              >
                <Plus className="w-3 h-3 text-[#C6A365]" />
                <span>{mDef.name[locale]}</span>
                {mDef.spellIds && mDef.spellIds.length > 0 && (
                  <span className="text-[10px] font-mono text-[#3C8EB8]">(spell)</span>
                )}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5 min-h-[36px] bg-[#292A28]/60 border border-[#665B48]/50 rounded p-2">
            {draftMonsters.map((mId, idx) => {
              const def = bundle.monsters.find((m) => m.id === mId);
              return (
                <span
                  key={`${mId}_${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#17191B] border border-[#665B48] text-[11px] text-[#EEE3CA]"
                >
                  <span>
                    #{idx + 1} {def?.name[locale] ?? mId}
                  </span>
                  {draftMonsters.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftMonsters((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-[#E68A86] hover:text-white cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const preset = ['orc_warrior', 'goblin_shaman'];
                setDraftMonsters(preset);
                handleApplyEncounter(preset);
              }}
              className="px-2 py-0.5 rounded border border-[#665B48]/70 bg-[#292A28] text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
            >
              {locale === 'hu' ? 'Ork + Goblin sámán' : 'Orc + Goblin Shaman'}
            </button>
            <button
              type="button"
              onClick={() => {
                const preset = ['orc_warrior', 'swamp_crawler'];
                setDraftMonsters(preset);
                handleApplyEncounter(preset);
              }}
              className="px-2 py-0.5 rounded border border-[#665B48]/70 bg-[#292A28] text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
            >
              {locale === 'hu' ? 'Ork + Mocsári lény' : 'Orc + Swamp Crawler'}
            </button>
            <button
              type="button"
              onClick={() => {
                const preset = ['orc_warrior', 'orc_warrior', 'goblin_shaman'];
                setDraftMonsters(preset);
                handleApplyEncounter(preset);
              }}
              className="px-2 py-0.5 rounded border border-[#665B48]/70 bg-[#292A28] text-[#B2ADA0] hover:text-[#EEE3CA] cursor-pointer"
            >
              {locale === 'hu' ? '2× Ork + Sámán' : '2× Orc + Shaman'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
