# Junto

App de finanças do casal em pt-BR: um único `index.html` (GitHub Pages), sem build e sem testes.
Os dados ficam no navegador e, se conectado, na nuvem: Cloudflare Worker em `worker/` + banco D1 `junto`.

Para registrar lançamentos pedidos pelo usuário, escreva direto na tabela `transactions` do D1 `junto`
(id `2b21a5ca-a99a-4e9a-a073-543652d942d6`). Esquema, regras e exemplo de parcelas em `worker/README.md`.
Confira os nomes dos perfis `a`/`b` em `settings` antes de escolher quem pagou, e valores sempre em centavos.
