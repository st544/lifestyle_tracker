/**
 * Copy of storage.ts's uid() (web-created records need ids, but
 * the web app must not import storage.ts — it's RN-bound). Timestamp-base36
 * + random-base36 suffix; collision-safe enough for a single-user app.
 */
export function uid(): string {
  return (
    Date.now().toString(36) +
    '_' +
    Math.random().toString(36).slice(2, 10)
  );
}
