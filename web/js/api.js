// Talks to the game server. Every call degrades gracefully: the game is
// playable offline (scores are then kept locally only).

async function json(url, opts) {
  const r = await fetch(url, { credentials: 'same-origin', ...opts });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || r.statusText), { status: r.status });
  return body;
}

export const api = {
  config: () => json('api/config'),
  levels: () => json('api/levels'),
  level: (id) => json(`api/levels/${id}`),
  scores: (difficulty) => json(`api/scores?difficulty=${encodeURIComponent(difficulty)}`),
  submit: (entry) => json('api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  }),
};

const levelCache = new Map();
export async function loadLevel(id) {
  if (!levelCache.has(id)) levelCache.set(id, api.level(id).catch((e) => { levelCache.delete(id); throw e; }));
  return levelCache.get(id);
}
