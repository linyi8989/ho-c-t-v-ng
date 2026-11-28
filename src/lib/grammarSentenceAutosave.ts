export interface SentenceAutosaveState { pending: number; saving: boolean; error: string }
export interface SentenceAutosave {
  change(questionId: string, text: string): void;
  flush(): Promise<void>;
  hasPending(): boolean;
  dispose(): void;
}

/** One request at a time for the run; a newer edit replaces only queued work. */
export function createSentenceAutosave(
  send: (questionId: string, text: string) => Promise<void>,
  onState: (state: SentenceAutosaveState) => void,
  saved: Record<string, string> = {},
  delayMs = 250,
): SentenceAutosave {
  const known = new Map(Object.entries(saved)), pending = new Map<string, { text: string; revision: number }>();
  let revision = 0, saving = false, error = '', disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined, flight: Promise<void> | null = null;
  const emit = () => { if (!disposed) onState({ pending: pending.size, saving, error }); };
  const flush = (): Promise<void> => {
    clearTimeout(timer); timer = undefined;
    if (disposed) return Promise.resolve();
    if (flight) return flight.then(() => pending.size ? flush() : undefined);
    error = '';
    flight = Promise.resolve().then(async () => {
      while (!disposed && pending.size) {
        const [id, entry] = pending.entries().next().value!;
        if (known.get(id) === entry.text) { pending.delete(id); continue; }
        saving = true; emit();
        try { await send(id, entry.text); }
        catch (reason) {
          // A lost response may hide a successful write. Even restoring the old
          // text (including empty) must be sent again before leaving/submitting.
          known.delete(id);
          error = reason instanceof Error ? reason.message : 'Không lưu được câu trả lời.';
          throw reason;
        }
        known.set(id, entry.text);
        if (pending.get(id)?.revision === entry.revision) pending.delete(id);
      }
    }).finally(() => { flight = null; saving = false; emit(); });
    emit(); return flight;
  };
  return {
    change(id, text) {
      if (disposed) return;
      if (!flight && known.get(id) === text) pending.delete(id);
      else pending.set(id, { text, revision: ++revision });
      error = ''; clearTimeout(timer); emit();
      if (pending.size) timer = setTimeout(() => { void flush().catch(() => { /* Error stays visible through onState; retry/flush retains the latest edit. */ }); }, delayMs);
    },
    flush,
    hasPending: () => pending.size > 0 || Boolean(flight),
    dispose() { disposed = true; clearTimeout(timer); pending.clear(); },
  };
}
