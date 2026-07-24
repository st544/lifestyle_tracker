/**
 * ltw-sync — the sync mailbox for the companion web app.
 *
 * Single JSON blob (the phone's `exportAllAsJson()` payload) behind a bearer
 * token, with a server-managed `rev` + `If-Match` compare-and-swap so the
 * phone (push-only, Phase 2) and — later — the web app (Phase 3, write-back)
 * can't silently clobber each other. No per-record resources, no realtime,
 * no CRDTs — deliberately the simplest thing that works for one user on two
 * devices.
 */

export interface Env {
  STORE: KVNamespace;
  SYNC_TOKEN: string;
}

const CORS = {
  'Access-Control-Allow-Origin': '*', // single-user hobby deploy; tighten later if desired
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match',
  'Access-Control-Expose-Headers': 'ETag',
  'Access-Control-Max-Age': '86400',
};

interface StoredEnvelope {
  rev: number;
  store: unknown;
  updatedAt: string;
}

const worker: ExportedHandler<Env> = {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const url = new URL(req.url);
    if (url.pathname !== '/store') return json({ error: 'not found' }, 404);

    const auth = req.headers.get('Authorization') ?? '';
    if (auth !== `Bearer ${env.SYNC_TOKEN}`) return json({ error: 'unauthorized' }, 401);

    if (req.method === 'GET') {
      const raw = await env.STORE.get('store');
      if (!raw) return json({ rev: 0, store: null }, 200, { ETag: '0' });
      // updatedAt is echoed back (not just rev/store) — the web dashboard's
      // pull UI shows it next to the loader chip.
      const { rev, store, updatedAt } = JSON.parse(raw) as StoredEnvelope;
      return json({ rev, store, updatedAt }, 200, { ETag: String(rev) });
    }

    if (req.method === 'PUT') {
      const body = await req.text();
      if (body.length > 4_000_000) return json({ error: 'too large' }, 413);
      let store: unknown;
      try {
        store = JSON.parse(body);
      } catch {
        return json({ error: 'invalid json' }, 400);
      }

      const raw = await env.STORE.get('store');
      const currentRev = raw ? (JSON.parse(raw) as StoredEnvelope).rev : 0;
      const ifMatch = req.headers.get('If-Match');
      // If-Match is required once a blob exists; a first-ever PUT (raw is
      // null) always succeeds regardless of what If-Match was sent ('0'/'*'
      // are both fine — there is nothing to conflict with yet).
      if (raw && ifMatch !== String(currentRev)) {
        return json({ error: 'conflict', rev: currentRev }, 409);
      }

      const rev = currentRev + 1;
      const envelope: StoredEnvelope = { rev, store, updatedAt: new Date().toISOString() };
      await env.STORE.put('store', JSON.stringify(envelope));
      return json({ rev }, 200, { ETag: String(rev) });
    }

    return json({ error: 'method' }, 405);
  },
};

export default worker;

function json(obj: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  });
}
