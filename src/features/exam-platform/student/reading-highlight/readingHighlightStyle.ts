export const READING_HIGHLIGHT_STYLE_STORAGE_KEY = 'msdieu_reading_highlight_last_style_v1';

export type ReadingHighlightStyle = 1 | 2 | 3 | 4;

export interface ReadingHighlightStyleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface AllocatorOptions {
  storage?: () => ReadingHighlightStyleStorage | null;
  random?: () => number;
}

function savedStyle(value: unknown): ReadingHighlightStyle | undefined {
  if (value === 1 || value === '1') return 1;
  if (value === 2 || value === '2') return 2;
  if (value === 3 || value === '3') return 3;
  if (value === 4 || value === '4') return 4;
  return undefined;
}

/** Start at a random brush, then use every brush once per four active runs. */
export function nextReadingHighlightStyle(previous: unknown, random: () => number = Math.random): ReadingHighlightStyle {
  const last = savedStyle(previous);
  if (last !== undefined) return (last % 4 + 1) as ReadingHighlightStyle;
  let sample = 0;
  try { sample = random(); } catch { /* A deterministic brush remains usable. */ }
  const index = Number.isFinite(sample) ? Math.max(0, Math.min(3, Math.floor(sample * 4))) : 0;
  return (index + 1) as ReadingHighlightStyle;
}

/**
 * Stores only the last brush number. Never pass run, owner, source text or mark
 * data here. The in-memory value also rotates when session storage is blocked.
 */
export function createReadingHighlightStyleAllocator({ storage, random = Math.random }: AllocatorOptions = {}) {
  let last: ReadingHighlightStyle | undefined;
  return (): ReadingHighlightStyle => {
    let store: ReadingHighlightStyleStorage | null = null;
    try {
      store = storage?.() || null;
      if (last === undefined) last = savedStyle(store?.getItem(READING_HIGHLIGHT_STYLE_STORAGE_KEY));
    } catch { /* Privacy settings must not prevent marking text. */ }
    last = nextReadingHighlightStyle(last, random);
    try { store?.setItem(READING_HIGHLIGHT_STYLE_STORAGE_KEY, String(last)); } catch { /* Keep rotating in memory. */ }
    return last;
  };
}

/** Call once from an effect guarded by a ref, not from a replayable state initializer. */
export const allocateReadingHighlightStyle = createReadingHighlightStyleAllocator({
  storage: () => typeof window === 'undefined' ? null : window.sessionStorage,
});

/** Preserve a run's brush across internal player remounts, without persisting run identities. */
export function createReadingHighlightRunStyleResolver(allocate: () => ReadingHighlightStyle) {
  const styles = new Map<string, ReadingHighlightStyle>();
  return (sessionKey?: string): ReadingHighlightStyle => {
    if (!sessionKey?.trim()) return allocate();
    const previous = styles.get(sessionKey);
    if (previous !== undefined) {
      // Refresh recency so the currently active run survives a long-lived tab.
      styles.delete(sessionKey);
      styles.set(sessionKey, previous);
      return previous;
    }
    const style = allocate();
    styles.set(sessionKey, style);
    if (styles.size > 32) styles.delete(styles.keys().next().value!);
    return style;
  };
}

/** A browser reload recreates this memory cache and advances the stored brush number. */
export const resolveReadingHighlightRunStyle = createReadingHighlightRunStyleResolver(allocateReadingHighlightStyle);
