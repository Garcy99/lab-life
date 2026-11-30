import type {Content, Poster} from './model';

function equal(a: unknown, b: unknown): boolean {
  const serialize = (value: unknown) => JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item
  );
  return serialize(a) === serialize(b);
}

const conflict = Symbol('conflict');

function mergeValue<T>(base: T, draft: T, latest: T): T | typeof conflict {
  if (equal(draft, base)) return latest;
  if (equal(latest, base) || equal(draft, latest)) return draft;
  return conflict;
}

export function mergeDraft(base: Content, draft: Content, latest: Content): Content | null {
  const merged = {...latest};
  function mergeSection<K extends keyof Content>(key: K) {
    const value = mergeValue(base[key], draft[key], latest[key]);
    if (value === conflict) return false;
    if (value === undefined) delete merged[key];
    else merged[key] = value;
    return true;
  }
  const sections = new Set([...Object.keys(base), ...Object.keys(draft), ...Object.keys(latest)] as (keyof Content)[]);
  sections.delete('posters');
  for (const section of sections) if (!mergeSection(section)) return null;

  // Keep the published rotation order and append newly drafted posters.
  // The editor does not expose poster reordering.
  const [before, edits, published] = [base, draft, latest].map(content =>
    new Map(content.posters.map(poster => [poster.id, poster]))
  );
  const ids = new Set([...published.keys(), ...edits.keys(), ...before.keys()]);
  const posters: Poster[] = [];
  for (const id of ids) {
    const poster = mergeValue(before.get(id), edits.get(id), published.get(id));
    if (poster === conflict) return null;
    if (poster) posters.push(poster);
  }
  return {...merged, posters};
}

