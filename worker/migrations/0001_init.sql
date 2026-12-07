-- Junto: esquema do banco D1.
-- Pessoas: 'a' = primeiro perfil (Leonardo), 'b' = segundo perfil (Georgia). Nomes ficam em settings.
-- Valores sempre em centavos (R$ 95,00 = 9500).

CREATE TABLE IF NOT EXISTS transactions (
  id           TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 100),
  type         TEXT NOT NULL CHECK (type IN ('expense','income','settlement')),
  date         TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  description  TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 140),
  category     TEXT CHECK (category IS NULL OR category IN ('moradia','mercado','carro','saude','educacao','alimentacao','transporte','contas','lazer','compras','pets','outros','salario','extra')),
  -- despesa
  payer        TEXT CHECK (payer IS NULL OR payer IN ('a','b')),
  scope        TEXT CHECK (scope IS NULL OR scope IN ('shared','personal')),
  pool         TEXT CHECK (pool IS NULL OR pool IN ('percent','equal','personal')),
  split        TEXT CHECK (split IS NULL OR split IN ('equal','income','custom')),
  percentage   REAL CHECK (percentage IS NULL OR percentage BETWEEN 0 AND 100),
  share_a      INTEGER CHECK (share_a IS NULL OR share_a >= 0),
  share_b      INTEGER CHECK (share_b IS NULL OR share_b >= 0),
  -- receita
  member       TEXT CHECK (member IS NULL OR member IN ('a','b')),
  -- acerto
  from_person  TEXT CHECK (from_person IS NULL OR from_person IN ('a','b')),
  to_person    TEXT CHECK (to_person IS NULL OR to_person IN ('a','b')),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  CHECK (type <> 'expense' OR (
    payer IS NOT NULL AND scope IS NOT NULL AND category IN ('moradia','mercado','carro','saude','educacao','alimentacao','transporte','contas','lazer','compras','pets','outros')
    AND share_a IS NOT NULL AND share_b IS NOT NULL AND share_a + share_b = amount_cents
    AND (scope = 'personal' OR pool IN ('percent','equal'))
  )),
  CHECK (type <> 'income' OR member IS NOT NULL),
  CHECK (type <> 'settlement' OR (from_person IS NOT NULL AND to_person IS NOT NULL AND from_person <> to_person))
);

CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);

-- Uma linha 'app' com JSON: {"people":[{"id":"a","name":"...","incomeCents":0},...],"percentA":60,"monthlyBudgetCents":0,"personalBudgetCents":0}
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
