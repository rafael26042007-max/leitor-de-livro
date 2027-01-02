# Arquitetura — Leitor de Livro

## Visão geral
```
Navegador (GitHub Pages, arquivos estáticos)
 ├─ index.html        tela e estilos
 ├─ js/app.js         leitura, biblioteca, conta, sincronização
 ├─ js/nuvem.js       única parte que fala com o Supabase
 ├─ config.js         URL e chave pública do Supabase (vazio = modo local)
 ├─ sw.js             service worker: app offline, versão (VERSAO) e aviso de atualização
 ├─ novidades.json    o que mudou em cada versão (mostrado no aviso)
 └─ IndexedDB         livros do aparelho + cópia dos livros da nuvem + posição
        │
        ▼  HTTPS (supabase-js 2.121.0 hospedado em js/vendor/, sem CDN)
Supabase
 ├─ Auth              e-mail + senha (hash, sessões, recuperação)
 ├─ Postgres          profiles, books, progress  ← Row Level Security
 └─ Storage           bucket privado "livros" (um .txt por livro) ← políticas
```

Não existe servidor próprio: o navegador fala direto com o Supabase, então **as regras de acesso
do banco (`supabase/schema.sql`) são a segurança**. Esconder botões no app é só interface.

## Dados
| Tabela | Campos principais | Quem acessa |
|---|---|---|
| `profiles` | id, is_admin | só a própria pessoa lê; ninguém altera pelo app |
| `books` | owner_id, title, author, is_public, approved, storage_path, version | publicados **e aprovados**: todos; particulares: o dono; em análise: dono e admin. Publicar: admin ou publicador |
| `progress` | user_id, book_id, position, sentence | só a própria pessoa, e só em livros que pode ver |
| `publish_requests` | user_id, email, message, status | a pessoa vê os seus; admin vê todos; decidir só pela função `decidir_pedido` |
| `storage.objects` (bucket `livros`) | `<owner_id>/<book_id>.txt` | ler: segue o livro; gravar/apagar: só na própria pasta |

Proteções extras no banco: dono, id e caminho do arquivo não podem ser trocados; o caminho é
sempre `<dono>/<id>.txt`; o livro só pode ser apagado depois do arquivo (sem arquivos órfãos fora
da cota); limite de 20 livros por conta (admin sem limite); bucket aceita só `text/plain` até 10 MB;
`updated_at` é definido pelo banco.

## Fluxos
- **Abrir livro da nuvem:** busca metadados → se a cópia local está na mesma `version`, usa ela;
  senão baixa o arquivo → posição = a mais recente entre aparelho e nuvem → realinha pela frase.
- **Salvar posição:** aparelho a cada 2 s, nuvem a cada 5 s, e na hora ao pausar ou sair do app.
- **Atualizar livro:** sobe o arquivo novo (mesmo caminho) → `version + 1` → leitores baixam na
  próxima abertura e veem o selo "Atualizado".
- **Excluir conta:** app apaga os arquivos pela API de Storage → RPC `delete_my_account` apaga o
  usuário → `on delete cascade` leva perfil, livros e progresso.
- **Sair:** apaga do aparelho as cópias de livros particulares da nuvem.

## Segurança (medidas implementadas)
- Autorização por Row Level Security em todas as tabelas e no Storage: 33 testes de funcionamento
  (`supabase/testes.sql`) e 40 ataques bloqueados (`supabase/ataques.sql`).
- Login, hash de senha, sessão e limite de tentativas pelo Supabase Auth.
- Só a chave pública (anon/publishable) no front; nenhuma chave secreta no repositório.
- Content-Security-Policy por `<meta>`: scripts só deste site (nenhum script inline ou de CDN),
  conexões só ao Supabase.
- Biblioteca do Supabase com versão fixa e hospedada no site (sem risco de CDN trocado); `npm audit`
  sem vulnerabilidades na versão 2.121.0.
- Proteção contra clickjacking em JS (o app se recusa a rodar dentro de iframe de outro site).
- Texto dos livros e títulos inseridos com `textContent` (sem `innerHTML` com dados do usuário).
- Upload validado no app (extensão, tamanho, conteúdo de texto) e no bucket (tipo e tamanho).
- Service worker não guarda respostas da API (dados particulares não ficam no cache).

## Testes
- `supabase/testes.sql`: regras de acesso. Rodam num Postgres local com `supabase/stubs.sql`
  (imitação mínima de `auth` e `storage`):
  ```
  psql -d teste -f supabase/stubs.sql -f supabase/schema.sql -f supabase/testes.sql
  ```
- `supabase/ataques.sql`: 40 tentativas de invasão (virar admin, ler dados de outros, burlar a cota,
  injeção, dados gigantes). Mesmo comando, trocando o último arquivo. "OK" = bloqueado.
- Fluxos do app (modo local e nuvem com Supabase simulado) testados com Playwright durante o
  desenvolvimento.

## Publicadores
- Pedido: a pessoa cria uma linha em `publish_requests`; o banco preenche dono, e-mail (do login)
  e status `pendente` (um pendente por vez, 10 no total).
- Admin decide por `decidir_pedido` (aprovar liga `profiles.is_publisher`), aprova livros por
  `revisar_livro` e tira o acesso por `remover_publicador`. São funções `security definer` que
  conferem `is_admin()`.
- `books.approved`: livro do admin entra aprovado; de publicador entra em análise e volta para a
  análise se `version` mudar ou se for republicado. Só o admin aprova.
- Aviso por e-mail (opcional): Database Webhook → Edge Function `avisar-pedido` → Resend
  (`EMAIL-PEDIDOS.md`). Testes: `supabase/testes-publicadores.sql` (25).

## Atualização do app
- O service worker guarda os arquivos da versão instalada e serve deles (o app não muda no meio
  do uso). `novidades.json` sempre vem da internet.
- Uma versão nova (mudou `VERSAO` em `sw.js`) é baixada em segundo plano e **fica esperando**.
  O app mostra o aviso; ao tocar em **Atualizar**, a posição é salva, o service worker novo
  assume (`skipWaiting`) e a página recarrega.
- O app procura versão nova a cada 30 min e ao voltar para a tela. `nova-versao.py` aumenta o
  número e escreve as novidades.

## Rollback
- App: `git revert <commit>` e push (GitHub Pages republica em 1–2 min).
- Banco: `schema.sql` só cria/recria; para desfazer uma mudança de regra, rode de novo a versão
  anterior do arquivo pelo SQL Editor.
