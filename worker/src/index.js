// Junto API: guarda os lançamentos no Cloudflare D1.
// Rotas (todas exigem "Authorization: Bearer <JUNTO_SENHA>"):
//   GET  /api/state  -> { settings, transactions }
//   POST /api/sync   -> { settings?, settingsIfEmpty?, upsert?: [...], delete?: [ids] } e devolve o estado atualizado

const CATEGORIES = ['moradia', 'mercado', 'carro', 'saude', 'educacao', 'alimentacao', 'transporte', 'contas', 'lazer', 'compras', 'pets', 'outros'];
const MAX_MONEY = 100000000000;
const MAX_BATCH = 500;

const validMoney = (x) => Number.isSafeInteger(x) && x >= 0 && x <= MAX_MONEY;
const isAB = (x) => x === 'a' || x === 'b';

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function authorized(request, env) {
  const secret = env.JUNTO_SENHA;
  if (!secret || secret.length < 12) return false; // sem senha configurada, ninguém entra
  const header = request.headers.get('Authorization') || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [a, b] = await Promise.all([sha256(given), sha256(secret)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// Converte um lançamento do app (camelCase) para colunas do D1. Lança erro se inválido.
function toRow(e) {
  if (!e || typeof e !== 'object') throw Error('lançamento vazio');
  if (typeof e.id !== 'string' || !e.id || e.id.length > 100) throw Error('id inválido');
  if (!['expense', 'income', 'settlement'].includes(e.type)) throw Error('tipo inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) throw Error('data inválida');
  if (!Number.isSafeInteger(e.amountCents) || e.amountCents <= 0 || e.amountCents > MAX_MONEY) throw Error('valor inválido');
  const row = {
    id: e.id, type: e.type, date: e.date, amount_cents: e.amountCents,
    description: String(e.description || '').slice(0, 140),
    category: null, payer: null, scope: null, pool: null, split: null, percentage: null,
    share_a: null, share_b: null, member: null, from_person: null, to_person: null,
    created_at: Number.isSafeInteger(e.createdAt) && e.createdAt > 0 ? e.createdAt : Date.now(),
  };
  if (e.type === 'expense') {
    if (!isAB(e.payer) || !['shared', 'personal'].includes(e.scope) || !CATEGORIES.includes(e.category)) throw Error('despesa inválida');
    if (!e.shares || !validMoney(e.shares.a) || !validMoney(e.shares.b) || e.shares.a + e.shares.b !== e.amountCents) throw Error('divisão inválida');
    row.payer = e.payer; row.scope = e.scope; row.category = e.category;
    row.split = ['equal', 'income', 'custom'].includes(e.split) ? e.split : 'equal';
    row.percentage = Math.max(0, Math.min(100, Number(e.percentage) || 0));
    row.pool = e.scope === 'shared' ? (['percent', 'equal'].includes(e.pool) ? e.pool : 'percent') : 'personal';
    row.share_a = e.shares.a; row.share_b = e.shares.b;
  } else if (e.type === 'income') {
    if (!isAB(e.member)) throw Error('receita inválida');
    row.member = e.member;
    row.category = ['salario', 'extra'].includes(e.category) ? e.category : 'extra';
  } else {
    if (!isAB(e.from) || !isAB(e.to) || e.from === e.to) throw Error('acerto inválido');
    row.from_person = e.from; row.to_person = e.to;
    row.pool = ['percent', 'equal'].includes(e.pool) ? e.pool : 'percent';
  }
  return row;
}

// Converte uma linha do D1 para o formato do app.
function fromRow(r) {
  const x = { id: r.id, type: r.type, date: r.date, amountCents: r.amount_cents, description: r.description || '', createdAt: r.created_at || 0, updatedAt: r.updated_at || 0 };
  if (r.type === 'expense') {
    Object.assign(x, {
      payer: r.payer, scope: r.scope, category: r.category,
      split: r.split || (r.pool === 'equal' ? 'equal' : 'custom'),
      percentage: r.percentage ?? (r.amount_cents ? Math.round((r.share_a / r.amount_cents) * 1000) / 10 : 0),
      pool: r.scope === 'shared' ? (r.pool || 'percent') : 'personal',
      shares: { a: r.share_a, b: r.share_b },
    });
  } else if (r.type === 'income') {
    Object.assign(x, { member: r.member, category: r.category || 'extra' });
  } else {
    Object.assign(x, { from: r.from_person, to: r.to_person, pool: r.pool || 'percent' });
  }
  return x;
}

function cleanSettings(s) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.people)) throw Error('ajustes inválidos');
  const people = ['a', 'b'].map((id, i) => {
    const p = s.people.find((p) => p && p.id === id);
    if (!p || typeof p.name !== 'string' || !validMoney(p.incomeCents)) throw Error('participantes inválidos');
    return { id, name: p.name.slice(0, 40) || `Pessoa ${i + 1}`, incomeCents: p.incomeCents };
  });
  const pct = Number(s.percentA);
  return {
    people,
    percentA: Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : 60,
    monthlyBudgetCents: validMoney(s.monthlyBudgetCents) ? s.monthlyBudgetCents : 0,
    personalBudgetCents: validMoney(s.personalBudgetCents) ? s.personalBudgetCents : 0,
  };
}

async function readState(env) {
  const [settingsRes, txRes] = await env.DB.batch([
    env.DB.prepare("SELECT value FROM settings WHERE key = 'app'"),
    env.DB.prepare('SELECT * FROM transactions ORDER BY date, created_at'),
  ]);
  let settings = null;
  const raw = settingsRes.results?.[0]?.value;
  if (raw) { try { settings = JSON.parse(raw); } catch { settings = null; } }
  return { settings, transactions: (txRes.results || []).map(fromRow), serverTime: Date.now() };
}

const UPSERT_SQL = `INSERT INTO transactions (id, type, date, amount_cents, description, category, payer, scope, pool, split, percentage, share_a, share_b, member, from_person, to_person, created_at, updated_at)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
ON CONFLICT(id) DO UPDATE SET type = excluded.type, date = excluded.date, amount_cents = excluded.amount_cents, description = excluded.description,
  category = excluded.category, payer = excluded.payer, scope = excluded.scope, pool = excluded.pool, split = excluded.split, percentage = excluded.percentage,
  share_a = excluded.share_a, share_b = excluded.share_b, member = excluded.member, from_person = excluded.from_person, to_person = excluded.to_person,
  updated_at = excluded.updated_at`;

async function sync(request, env) {
  let body;
  try { body = await request.json(); } catch { return { status: 400, body: { error: 'JSON inválido' } }; }
  const upsert = Array.isArray(body.upsert) ? body.upsert : [];
  const del = Array.isArray(body.delete) ? body.delete.filter((id) => typeof id === 'string' && id.length <= 100) : [];
  if (upsert.length + del.length > MAX_BATCH) return { status: 413, body: { error: `Envie no máximo ${MAX_BATCH} alterações por vez` } };

  const now = Date.now();
  const statements = [];
  const rejected = [];
  for (const e of upsert) {
    try {
      const r = toRow(e);
      statements.push(env.DB.prepare(UPSERT_SQL).bind(r.id, r.type, r.date, r.amount_cents, r.description, r.category, r.payer, r.scope, r.pool, r.split, r.percentage, r.share_a, r.share_b, r.member, r.from_person, r.to_person, r.created_at, now));
    } catch (err) {
      rejected.push({ id: typeof e?.id === 'string' ? e.id : null, reason: err.message });
    }
  }
  for (const id of del) statements.push(env.DB.prepare('DELETE FROM transactions WHERE id = ?1').bind(id));
  if (body.settings) {
    let s;
    try { s = cleanSettings(body.settings); } catch (err) { return { status: 400, body: { error: err.message } }; }
    const sql = body.settingsIfEmpty
      ? "INSERT INTO settings (key, value, updated_at) VALUES ('app', ?1, ?2) ON CONFLICT(key) DO NOTHING"
      : "INSERT INTO settings (key, value, updated_at) VALUES ('app', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
    statements.push(env.DB.prepare(sql).bind(JSON.stringify(s), now));
  }
  if (statements.length) await env.DB.batch(statements);
  return { status: 200, body: { ...(await readState(env)), rejected } };
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (url.pathname === '/' || url.pathname === '/api/health') return json({ ok: true, app: 'junto-api' }, 200, cors);
    if (!url.pathname.startsWith('/api/')) return json({ error: 'Não encontrado' }, 404, cors);
    if (!(await authorized(request, env))) return json({ error: 'Senha incorreta' }, 401, cors);
    try {
      if (url.pathname === '/api/state' && request.method === 'GET') return json(await readState(env), 200, cors);
      if (url.pathname === '/api/sync' && request.method === 'POST') {
        const res = await sync(request, env);
        return json(res.body, res.status, cors);
      }
      return json({ error: 'Não encontrado' }, 404, cors);
    } catch (err) {
      console.error(err);
      return json({ error: 'Erro no servidor', detail: String(err?.message || err).slice(0, 300) }, 500, cors);
    }
  },
};
