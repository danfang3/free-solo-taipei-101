// Free Solo Taipei 101 — leaderboard API
//
// Two doors:
//   GET  /api/scores  -> the top scores
//   POST /api/scores  -> save a new score { id, name, score, section, meters, how }
//
// Scores live in an Upstash Redis "sorted set", which keeps them ordered by score.
// The database address and password come from environment variables that Vercel
// added when the Upstash database was connected. They are never written in code.

const KEY = 'fs101:leaderboard';
const TOP = 5;          // how many the game shows
const KEEP = 50;        // how many the database keeps
const HOWS = ['SUMMIT', 'FELL', 'CLIMBED DOWN'];

const URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

// Send one Redis command to Upstash over its REST API
async function redis(command) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  if (!res.ok) throw new Error(`Upstash responded ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function topScores() {
  // Highest scores first. The member is the entry as JSON; the sorted-set score is the game score.
  const raw = await redis(['ZRANGE', KEY, 0, TOP - 1, 'REV']);
  return (raw || []).map(m => { try { return JSON.parse(m); } catch { return null; } }).filter(Boolean);
}

function clean(body) {
  const score = Math.floor(Number(body.score));
  const section = Math.floor(Number(body.section));
  const meters = Math.floor(Number(body.meters));
  const name = String(body.name || 'CLIMBER').toUpperCase().replace(/[^\p{L}\p{N} .'\-!]/gu, '').trim().slice(0, 12) || 'CLIMBER';
  const how = HOWS.includes(body.how) ? body.how : 'CLIMBED DOWN';
  const id = String(body.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 16) || Math.random().toString(36).slice(2, 10);
  if (!Number.isFinite(score) || score <= 0 || score > 10000000) return null;
  if (!Number.isFinite(section) || section < 1 || section > 9) return null;
  if (!Number.isFinite(meters) || meters < 0 || meters > 508) return null;
  return { id, name, score, section, meters, how, at: Date.now() };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL || !TOKEN) return res.status(500).json({ error: 'Database is not connected' });
  try {
    if (req.method === 'GET') {
      return res.status(200).json({ scores: await topScores() });
    }
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const entry = clean(body || {});
      if (!entry) return res.status(400).json({ error: 'That score does not look right' });
      await redis(['ZADD', KEY, entry.score, JSON.stringify(entry)]);
      await redis(['ZREMRANGEBYRANK', KEY, 0, -(KEEP + 1)]);   // keep only the best 50
      return res.status(200).json({ saved: entry, scores: await topScores() });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Use GET or POST' });
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach the leaderboard database' });
  }
};
