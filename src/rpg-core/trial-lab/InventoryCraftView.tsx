import React from 'react';
import { Hammer, Lock, Unlock } from 'lucide-react';
import { previewCraft } from '../engine/crafting';
import { InventoryState } from '../runtime/events';
import { Locale, RulesetBundle } from '../types/ruleset.types';
import { getComponentVisualMeta } from './componentMeta';

interface InventoryCraftViewProps {
  bundle: RulesetBundle;
  locale: Locale;
  inventory: InventoryState;
  previousQuantities?: Record<string, number>;
  sandboxEditable: boolean;
  onAdjustQty?: (itemId: string, delta: number) => void;
  onToggleLock?: (itemId: string, locked: boolean) => void;
  onToggleWorkshop?: (available: boolean) => void;
  onCraft?: (recipeId: string) => void;
}

export const InventoryCraftView: React.FC<InventoryCraftViewProps> = ({
  bundle,
  locale,
  inventory,
  previousQuantities,
  sandboxEditable,
  onAdjustQty,
  onToggleLock,
  onToggleWorkshop,
  onCraft,
}) => {
  const craftedIds = ['comp_common', 'comp_uncommon', 'comp_rare'];
  const rawAndExtraItems = bundle.items.filter(
    (item) => item.category === 'resource' && !craftedIds.includes(item.id)
  );
  const recipes = bundle.craftRecipes ?? [];
  const lockedSet = new Set(inventory.lockedItemIds);

  const renderDeltaBadge = (itemId: string) => {
    if (!previousQuantities) return null;
    const prev = previousQuantities[itemId] ?? 0;
    const curr = inventory.quantities[itemId] ?? 0;
    const diff = curr - prev;
    if (diff === 0) return null;
    return (
      <span
        className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded ${
          diff > 0
            ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/60'
            : 'bg-red-950/70 text-[#E68A86] border border-[#B74541]/60'
        }`}
      >
        {prev} → {curr} ({diff > 0 ? `+${diff}` : diff})
      </span>
    );
  };

  return (
    <section className="bg-[#292A28] border border-[#665B48]/70 rounded p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#665B48]/50 pb-2">
        <div>
          <h3 className="font-display text-xs uppercase tracking-wider font-bold text-[#C6A365]">
            {locale === 'hu' ? 'Komponens készlet & Műhely' : 'Component Inventory & Workshop'}
          </h3>
          <p className="text-[11px] text-[#B2ADA0]">
            {locale === 'hu'
              ? 'B05–B07: 3 kész komponens összesítő + alapanyag rács egységértékekkel'
              : 'B05–B07: 3 component tier totals + raw material grid with craft units'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-[#C6A365] font-semibold">
            {inventory.gold} {locale === 'hu' ? 'arany' : 'gold'}
          </span>
          {sandboxEditable && onToggleWorkshop ? (
            <button
              type="button"
              onClick={() => onToggleWorkshop(!inventory.workshopAvailable)}
              className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                inventory.workshopAvailable
                  ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300'
                  : 'border-[#B74541]/70 bg-red-950/40 text-[#E68A86]'
              }`}
            >
              {inventory.workshopAvailable
                ? locale === 'hu'
                  ? 'Műhely: Elérhető'
                  : 'Workshop: Open'
                : locale === 'hu'
                ? 'Műhely: Zárva'
                : 'Workshop: Closed'}
            </button>
          ) : (
            <span className="text-xs font-mono text-[#B2ADA0]">
              {inventory.workshopAvailable
                ? locale === 'hu'
                  ? 'Műhely: Elérhető'
                  : 'Workshop: Open'
                : locale === 'hu'
                ? 'Műhely: Zárva'
                : 'Workshop: Closed'}
            </span>
          )}
        </div>
      </div>

      {/* Top 3 Crafted Component Totals (B07) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {craftedIds.map((cid) => {
          const item = bundle.items.find((i) => i.id === cid);
          const qty = inventory.quantities[cid] ?? 0;
          const meta = getComponentVisualMeta(cid);
          return (
            <div
              key={cid}
              className="bg-[#17191B] border border-[#665B48]/70 rounded p-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#EEE3CA] truncate flex items-center gap-1.5">
                  <span className={`inline-flex items-center justify-center p-0.5 rounded border shrink-0 ${meta.badgeClass}`}>
                    {meta.renderIcon('w-3 h-3')}
                  </span>
                  <span className="truncate">{item?.name[locale] ?? cid}</span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                  <span className="text-base font-mono tabular-nums font-bold text-[#C6A365]">
                    {qty}
                  </span>
                  {renderDeltaBadge(cid)}
                </div>
              </div>
              {sandboxEditable && onAdjustQty && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Decrease ${item?.name[locale] ?? cid}`}
                    onClick={() => onAdjustQty(cid, -1)}
                    className="w-6 h-6 rounded border border-[#665B48] bg-[#292A28] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    aria-label={`Increase ${item?.name[locale] ?? cid}`}
                    onClick={() => onAdjustQty(cid, 1)}
                    className="w-6 h-6 rounded border border-[#665B48] bg-[#292A28] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Raw & Special Material Grid (B06, B07) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {rawAndExtraItems.map((item) => {
          const qty = inventory.quantities[item.id] ?? 0;
          const isLocked = lockedSet.has(item.id);
          const unitInfo = item.craftUnitValue;
          return (
            <div
              key={item.id}
              className={`bg-[#17191B] border rounded p-2.5 flex flex-col justify-between gap-1.5 ${
                isLocked ? 'border-[#C6A365]/80' : 'border-[#665B48]/60'
              }`}
            >
              <div className="flex items-start justify-between gap-1">
                <span className="text-xs font-medium text-[#EEE3CA] leading-tight flex items-center gap-1">
                  {!unitInfo && (
                    <span className={`inline-flex items-center justify-center p-0.5 rounded border shrink-0 ${getComponentVisualMeta(item.id).badgeClass}`}>
                      {getComponentVisualMeta(item.id).renderIcon('w-2.5 h-2.5')}
                    </span>
                  )}
                  <span>{item.name[locale]}</span>
                </span>
                {sandboxEditable && onToggleLock && (
                  <button
                    type="button"
                    aria-label={`${isLocked ? 'Unlock' : 'Lock'} ${item.name[locale]}`}
                    onClick={() => onToggleLock(item.id, !isLocked)}
                    className="text-[#B2ADA0] hover:text-[#C6A365] shrink-0 cursor-pointer"
                    title={locale === 'hu' ? 'Zárolás / feloldás' : 'Lock / unlock'}
                  >
                    {isLocked ? <Lock className="w-3.5 h-3.5 text-[#C6A365]" /> : <Unlock className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#B2ADA0]">
                <span>
                  <strong className="text-[#EEE3CA] text-sm">{qty}</strong>/{item.maxStack}
                </span>
                <span>
                  {unitInfo
                    ? `${unitInfo.consumesQty}→${unitInfo.givesUnits}u`
                    : locale === 'hu'
                    ? 'extra'
                    : 'extra'}
                </span>
              </div>

              {renderDeltaBadge(item.id)}

              {sandboxEditable && onAdjustQty && (
                <div className="flex items-center gap-1 pt-0.5">
                  <button
                    type="button"
                    aria-label={`Decrease ${item.name[locale]}`}
                    onClick={() => onAdjustQty(item.id, -1)}
                    className="flex-1 py-0.5 rounded border border-[#665B48]/80 bg-[#292A28] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    -1
                  </button>
                  <button
                    type="button"
                    aria-label={`Increase ${item.name[locale]}`}
                    onClick={() => onAdjustQty(item.id, 1)}
                    className="flex-1 py-0.5 rounded border border-[#665B48]/80 bg-[#292A28] text-xs text-[#EEE3CA] hover:border-[#C6A365] cursor-pointer"
                  >
                    +1
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Craft Action Bar with Live Preview */}
      {recipes.length > 0 && onCraft && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
          {recipes.map((recipe) => {
            const preview = previewCraft({
              bundle,
              inventory,
              recipeId: recipe.id,
            });
            return (
              <button
                key={recipe.id}
                type="button"
                onClick={() => onCraft(recipe.id)}
                className={`text-left p-2.5 rounded border transition cursor-pointer ${
                  preview.ok
                    ? 'bg-[#17191B] border-[#C6A365]/70 hover:bg-[#1f2124]'
                    : 'bg-[#17191B]/60 border-[#665B48]/50 opacity-85 hover:border-[#B74541]'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-semibold text-[#EEE3CA]">
                  <span className="flex items-center gap-1.5">
                    <Hammer className="w-3.5 h-3.5 text-[#C6A365]" />
                    <span>{recipe.name[locale]}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#C6A365]">{recipe.unitCost}u</span>
                </div>
                <div className="mt-1 text-[11px] leading-snug">
                  {preview.ok ? (
                    <span className="text-emerald-300 font-mono">
                      {preview.consumptions
                        .map((c) => `${c.quantity}× ${c.itemName[locale]}`)
                        .join(' + ')}
                    </span>
                  ) : (
                    <span className="text-[#E68A86]">
                      {preview.messageLocalized?.[locale] ?? preview.message}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
