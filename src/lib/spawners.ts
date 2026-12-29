import type { EntityType } from '../types';

export interface GenericSpawnerPreset {
  entity_type: EntityType;
  icon_key: string;
  label: string;
  color: string;
}

export const GENERIC_SPAWNERS: readonly GenericSpawnerPreset[] = [
  { entity_type: 'npc', icon_key: 'civil', label: 'Civil', color: '#38bdf8' },
  { entity_type: 'enemy', icon_key: 'ameaca', label: 'Ameaça', color: '#ef4444' },
  { entity_type: 'prop', icon_key: 'objeto', label: 'Objeto', color: '#a1a1aa' },
  { entity_type: 'item', icon_key: 'item', label: 'Item Pegável', color: '#10b981' },
  { entity_type: 'area', icon_key: 'perigo', label: 'Área / Perigo', color: '#f97316' },
];
