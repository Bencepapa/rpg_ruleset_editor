import React from 'react';
import {
  Crown,
  Eye,
  Flame,
  FlaskConical,
  Gem,
  Ghost,
  Shield,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { SpellDef } from '../types/ruleset.types';

export interface ComponentVisualMeta {
  colorClass: string;
  badgeClass: string;
  dotClass: string;
  renderIcon: (className?: string) => React.ReactNode;
}

const COMPONENT_META_MAP: Record<string, ComponentVisualMeta> = {
  comp_common: {
    colorClass: 'text-emerald-300',
    badgeClass: 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300',
    dotClass: 'bg-emerald-400',
    renderIcon: (cls = 'w-3 h-3') => <FlaskConical className={cls} />,
  },
  comp_uncommon: {
    colorClass: 'text-sky-300',
    badgeClass: 'bg-sky-950/70 border-sky-500/60 text-sky-300',
    dotClass: 'bg-sky-400',
    renderIcon: (cls = 'w-3 h-3') => <Gem className={cls} />,
  },
  comp_rare: {
    colorClass: 'text-purple-300',
    badgeClass: 'bg-purple-950/70 border-purple-500/60 text-purple-300',
    dotClass: 'bg-purple-400',
    renderIcon: (cls = 'w-3 h-3') => <Crown className={cls} />,
  },
  mat_charcoal: {
    colorClass: 'text-orange-300',
    badgeClass: 'bg-orange-950/70 border-orange-500/60 text-orange-300',
    dotClass: 'bg-orange-400',
    renderIcon: (cls = 'w-3 h-3') => <Flame className={cls} />,
  },
  mat_eyeball: {
    colorClass: 'text-rose-300',
    badgeClass: 'bg-rose-950/70 border-rose-500/60 text-rose-300',
    dotClass: 'bg-rose-400',
    renderIcon: (cls = 'w-3 h-3') => <Eye className={cls} />,
  },
};

const DEFAULT_COMPONENT_META: ComponentVisualMeta = {
  colorClass: 'text-[#C6A365]',
  badgeClass: 'bg-[#292A28] border-[#C6A365]/60 text-[#C6A365]',
  dotClass: 'bg-[#C6A365]',
  renderIcon: (cls = 'w-3 h-3') => <Sparkles className={cls} />,
};

export function getComponentVisualMeta(itemId: string): ComponentVisualMeta {
  return COMPONENT_META_MAP[itemId] ?? DEFAULT_COMPONENT_META;
}

export function renderSpellIcon(spell: SpellDef, active: boolean): React.ReactNode {
  const muted = active ? '' : 'opacity-60 grayscale';
  if (spell.magicTag === 'fire') {
    return <Flame className={`w-5 h-5 ${active ? 'text-[#E68A86]' : 'text-[#8B7D74]'} ${muted}`} />;
  }
  if (spell.id === 'mystic_shield') {
    return <ShieldCheck className={`w-5 h-5 ${active ? 'text-[#C6A365]' : 'text-[#8B7D74]'} ${muted}`} />;
  }
  if (spell.formula.effectType === 'ac_override') {
    return <Shield className={`w-5 h-5 ${active ? 'text-[#C6A365]' : 'text-[#8B7D74]'} ${muted}`} />;
  }
  if (spell.magicTag === 'illusion') {
    return <Ghost className={`w-5 h-5 ${active ? 'text-purple-300' : 'text-[#8B7D74]'} ${muted}`} />;
  }
  return <Sparkles className={`w-5 h-5 ${active ? 'text-[#3C8EB8]' : 'text-[#8B7D74]'} ${muted}`} />;
}
