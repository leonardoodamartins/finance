# Junto API (Cloudflare Worker + D1)

O app (`index.html`, no GitHub Pages) continua funcionando sozinho. Quando você conecta a nuvem em
**Ajustes → Nuvem**, ele passa a salvar os lançamentos neste Worker, que guarda tudo no banco D1 `junto`.

- Banco D1: `junto` (id `2b21a5ca-a99a-4e9a-a073-543652d942d6`), já criado na conta Cloudflare.
- Senha: segredo `JUNTO_SENHA` do Worker (mínimo 12 caracteres). Sem ela, a API recusa tudo.
- Quem pode chamar: só os endereços em `ALLOWED_ORIGINS` (`wrangler.toml`).

## Publicar

A publicação é automática pelo GitHub Actions (`.github/workflows/deploy-api.yml`) a cada push em `main`
que mexa em `worker/`. Ela precisa de três segredos no GitHub (Settings → Secrets and variables → Actions):

| Segredo | O que é |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Token da Cloudflare com permissão **Workers Scripts: Edit** e **D1: Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | ID da conta (aparece na lateral direita do painel Workers & Pages) |
| `JUNTO_SENHA` | A senha que vocês vão digitar no app |

Alternativa manual, no computador: `cd worker && npm install && npx wrangler login && npx wrangler secret put JUNTO_SENHA && npm run deploy`.

## API

Todas as rotas exigem `Authorization: Bearer <JUNTO_SENHA>`.

- `GET /api/state` → `{ settings, transactions }`
- `POST /api/sync` com `{ upsert: [lançamentos], delete: [ids], settings?, settingsIfEmpty? }` → estado atualizado

O app guarda o que já sincronizou e manda só as diferenças; a nuvem é a fonte da verdade.
Lançamentos criados direto no banco (por exemplo, pelo Claude) aparecem no app na próxima sincronização
(ao abrir, ao voltar para a aba, ou a cada minuto).

## Escrever lançamentos direto no banco

Tabela `transactions` (valores em centavos). Pessoas: `a` = primeiro perfil, `b` = segundo perfil
(nomes em `SELECT value FROM settings WHERE key='app'`).

| Campo | Despesa | Receita | Acerto |
| --- | --- | --- | --- |
| `type` | `expense` | `income` | `settlement` |
| `payer` | quem pagou (`a`/`b`) | | |
| `scope` | `shared` ou `personal` | | |
| `pool` | `percent` ou `equal` (compartilhada), `personal` (pessoal) | | `percent`/`equal` |
| `split` / `percentage` | `equal`+50, ou `custom`+% do `a` | | |
| `share_a` / `share_b` | parte de cada um; soma = `amount_cents` | | |
| `category` | moradia, mercado, carro, saude, educacao, alimentacao, transporte, contas, lazer, compras, pets, outros | `salario`/`extra` | |
| `member` | | quem recebeu | |
| `from_person` / `to_person` | | | quem pagou / quem recebeu |

Exemplo: uma despesa de R$ 380 em 4× de R$ 95 (ago–nov/2026) paga pelo perfil `b`, dividida 50/50:

```sql
INSERT INTO transactions (id, type, date, amount_cents, description, category, payer, scope, pool, split, percentage, share_a, share_b) VALUES
 ('curso-2026-08', 'expense', '2026-08-15', 9500, 'Curso (1/4)', 'educacao', 'b', 'shared', 'equal', 'equal', 50, 4750, 4750),
 ('curso-2026-09', 'expense', '2026-09-15', 9500, 'Curso (2/4)', 'educacao', 'b', 'shared', 'equal', 'equal', 50, 4750, 4750),
 ('curso-2026-10', 'expense', '2026-10-15', 9500, 'Curso (3/4)', 'educacao', 'b', 'shared', 'equal', 'equal', 50, 4750, 4750),
 ('curso-2026-11', 'expense', '2026-11-15', 9500, 'Curso (4/4)', 'educacao', 'b', 'shared', 'equal', 'equal', 50, 4750, 4750);
```

Dinheiro recebido de alguém de fora do casal (por exemplo, um reembolso) é uma receita de quem recebeu:

```sql
INSERT INTO transactions (id, type, date, amount_cents, description, category, member)
VALUES ('reembolso-2026-12-07', 'income', '2026-12-07', 38000, 'Reembolso de terceiro', 'extra', 'a');
```

No painel percentual use `pool='percent', split='custom', percentage=<% do a>` e
`share_a = round(amount_cents * percentage / 100)`, `share_b = amount_cents - share_a`.
O banco recusa linhas inconsistentes (por exemplo, partes que não somam o total).

## Testar localmente

```
cd worker && npm install
echo 'JUNTO_SENHA=senha-de-teste-123' > .dev.vars
npx wrangler d1 migrations apply junto --local
npx wrangler dev            # API em http://localhost:8787
python3 -m http.server 8000 # na raiz, app em http://localhost:8000
```
