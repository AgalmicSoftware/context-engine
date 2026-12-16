import { hasDefaultGroupTags } from '../../utilities/session/workerGroupTags';
import type { WorkerGroup } from '../../domains/worker/workerGroupPorts';
import { tr } from '../../utilities/i18n/translate';

export type WorkerGroupEntry = { group: WorkerGroup; isMember: boolean };
export type WorkerGroupCategory = { key: string; name: string; entries: WorkerGroupEntry[] };

const OTHER_KEY = '';
// "Another country", "Other role": the catch-all goes last in its category.
const CATCH_ALL = /^(another|other)\b/i;

// "ai-agents" reads "Ai agents"; a tag keeps its own case otherwise, so a host can write "AI agents".
const categoryName = (tag: string): string => {
  const words = tag.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const byName = (a: WorkerGroupEntry, b: WorkerGroupEntry): number =>
  Number(CATCH_ALL.test(a.group.label)) - Number(CATCH_ALL.test(b.group.label)) ||
  a.group.label.localeCompare(b.group.label, undefined, { numeric: true, sensitivity: 'base' });

/**
 * The one place that decides categories, their names and their order.
 * A session's groups by the first tag each carries, A–Z by name, untagged groups last as "Other groups".
 * None when that makes fewer than two categories, as when no group carries a tag: the list then shows as it
 * always has, since one heading over every group sorts nothing.
 */
export const groupWorkerGroupsByCategory = (entries: WorkerGroupEntry[]): WorkerGroupCategory[] => {
  const categories = new Map<string, WorkerGroupCategory>();
  entries.forEach((entry) => {
    const tags = (entry.group.tags || []).map((value) => value.trim()).filter(Boolean);
    const tag = hasDefaultGroupTags(tags) ? '' : tags[0] || '';
    const key = tag.toLowerCase();
    const category = categories.get(key) || { key, name: tag ? categoryName(tag) : tr('Other groups'), entries: [] };
    category.entries.push(entry);
    categories.set(key, category);
  });
  if (categories.size < 2) return [];
  return [...categories.values()]
    .map((category) => ({ ...category, entries: [...category.entries].sort(byName) }))
    .sort(
      (a, b) =>
        Number(a.key === OTHER_KEY) - Number(b.key === OTHER_KEY) ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
};
