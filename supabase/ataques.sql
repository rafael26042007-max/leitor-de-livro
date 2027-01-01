-- =====================================================================
-- ATAQUES às regras de acesso do Leitor de Livro.
-- Cada linha tenta algo que um invasor faria. "OK" = o banco bloqueou.
-- Rodar num banco de teste:
--   psql -d teste -f supabase/stubs.sql -f supabase/schema.sql -f supabase/ataques.sql
-- =====================================================================
\set QUIET on
\pset tuples_only on
\pset format unaligned

create schema if not exists tst;
create table if not exists tst.resultados (n serial, ok boolean, rotulo text);
grant usage on schema tst to anon, authenticated;
grant all on tst.resultados to anon, authenticated; grant usage on sequence tst.resultados_n_seq to anon, authenticated;
create or replace function tst.falha(cmd text, rotulo text) returns void language plpgsql as $$
begin
  begin execute cmd; insert into tst.resultados(ok, rotulo) values (false, rotulo || '  <-- PASSOU (vulnerável)');
  exception when others then insert into tst.resultados(ok, rotulo) values (true, rotulo); end;
end $$;
create or replace function tst.linhas(cmd text, esperado int, rotulo text) returns void language plpgsql as $$
declare n int;
begin
  if cmd ilike 'select%' then execute 'select count(*) from (' || cmd || ') x' into n;
  else execute cmd; get diagnostics n = row_count; end if;
  insert into tst.resultados(ok, rotulo) values (n = esperado, rotulo || case when n = esperado then '' else '  <-- obtido ' || n || ', esperado ' || esperado end);
exception when others then insert into tst.resultados(ok, rotulo) values (esperado = 0, rotulo || case when esperado = 0 then ' (bloqueado com erro)' else ' ERRO: ' || sqlerrm end);
end $$;
grant execute on all functions in schema tst to anon, authenticated;

-- ---------- Cenário: admin com livro publicado, vítima com livro particular ----------
insert into auth.users (id, email) values
 ('aaaaaaaa-0000-0000-0000-00000000000a','admin@x.com'),
 ('bbbbbbbb-0000-0000-0000-00000000000b','vitima@x.com'),
 ('cccccccc-0000-0000-0000-00000000000c','invasor@x.com');
update public.profiles set is_admin = true where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
insert into public.books (id, owner_id, title, storage_path, is_public) values
 ('aaaaaaaa-1111-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-00000000000a','Saga','aaaaaaaa-0000-0000-0000-00000000000a/aaaaaaaa-1111-0000-0000-000000000001.txt', true),
 ('bbbbbbbb-1111-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-00000000000b','Diário secreto','bbbbbbbb-0000-0000-0000-00000000000b/bbbbbbbb-1111-0000-0000-000000000001.txt', false);
insert into storage.objects (bucket_id, name) values
 ('livros','aaaaaaaa-0000-0000-0000-00000000000a/aaaaaaaa-1111-0000-0000-000000000001.txt'),
 ('livros','bbbbbbbb-0000-0000-0000-00000000000b/bbbbbbbb-1111-0000-0000-000000000001.txt');
insert into public.progress (user_id, book_id, position) values ('bbbbbbbb-0000-0000-0000-00000000000b','aaaaaaaa-1111-0000-0000-000000000001', 42);

-- =================== INVASOR LOGADO ===================
set role authenticated; select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', false);

-- Escalar privilégio
select tst.falha($$insert into public.profiles (id, is_admin) values ('cccccccc-0000-0000-0000-00000000000c', true) on conflict (id) do update set is_admin = true$$, 'Virar admin inserindo/atualizando o próprio perfil');
select tst.linhas($$update public.profiles set is_admin = true$$, 0, 'Virar admin com UPDATE em profiles');
select tst.linhas($$select 1 where public.is_admin()$$, 0, 'Continua sem ser admin depois das tentativas');

-- Roubar dados
select tst.linhas($$select * from public.books where id = 'bbbbbbbb-1111-0000-0000-000000000001'$$, 0, 'Ler livro particular da vítima pelo id');
select tst.linhas($$select * from storage.objects where name like 'bbbbbbbb%'$$, 0, 'Ler arquivo particular da vítima pelo caminho');
select tst.linhas($$select * from public.progress where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$, 0, 'Ler progresso da vítima');
select tst.linhas($$select * from public.profiles$$, 1, 'Listar perfis (só vê o próprio)');
select tst.falha($$insert into public.books (title, owner_id, storage_path) values ('x','cccccccc-0000-0000-0000-00000000000c','bbbbbbbb-0000-0000-0000-00000000000b/bbbbbbbb-1111-0000-0000-000000000001.txt')$$, 'Apontar um livro seu para o arquivo da vítima (para ganhar acesso)');
select tst.falha($$insert into public.books (title, owner_id, storage_path) values ('x','cccccccc-0000-0000-0000-00000000000c','cccccccc-0000-0000-0000-00000000000c/../bbbbbbbb-0000-0000-0000-00000000000b/bbbbbbbb-1111-0000-0000-000000000001.txt')$$, 'Caminho com ../ para sair da própria pasta');
select tst.falha($$insert into public.books (title, owner_id, storage_path) values ('x','cccccccc-0000-0000-0000-00000000000c','cccccccc-0000-0000-0000-00000000000c/qualquer coisa.exe')$$, 'Caminho com nome/extensão fora do padrão');

-- Mexer no que é dos outros
select tst.linhas($$update public.books set title = 'HACKEADO' where id in ('aaaaaaaa-1111-0000-0000-000000000001','bbbbbbbb-1111-0000-0000-000000000001')$$, 0, 'Renomear livros do admin e da vítima');
select tst.linhas($$delete from public.books where owner_id <> 'cccccccc-0000-0000-0000-00000000000c'$$, 0, 'Apagar livros dos outros');
select tst.linhas($$update storage.objects set name = 'x' where name like 'aaaaaaaa%'$$, 0, 'Trocar o arquivo do livro publicado do admin');
select tst.linhas($$delete from storage.objects where name like 'aaaaaaaa%' or name like 'bbbbbbbb%'$$, 0, 'Apagar arquivos dos outros');
select tst.falha($$insert into public.progress (user_id, book_id, position) values ('bbbbbbbb-0000-0000-0000-00000000000b','aaaaaaaa-1111-0000-0000-000000000001', 0) on conflict (user_id, book_id) do update set position = 0$$, 'Sobrescrever o progresso da vítima (upsert)');
select tst.linhas($$delete from public.progress$$, 0, 'Apagar o progresso dos outros');
select tst.falha($$insert into public.progress (book_id, position) values ('bbbbbbbb-1111-0000-0000-000000000001', 1)$$, 'Criar progresso num livro particular da vítima (sondar se existe)');

-- Publicar sem ser admin
select tst.falha($$insert into public.books (id, title, storage_path, is_public) values ('cccccccc-1111-0000-0000-000000000001','Spam','cccccccc-0000-0000-0000-00000000000c/cccccccc-1111-0000-0000-000000000001.txt', true)$$, 'Publicar livro (spam no catálogo)');

-- Burlar o limite de armazenamento
insert into public.books (id, title, storage_path) values ('cccccccc-2222-0000-0000-000000000001','Meu','cccccccc-0000-0000-0000-00000000000c/cccccccc-2222-0000-0000-000000000001.txt');
insert into storage.objects (bucket_id, name) values ('livros','cccccccc-0000-0000-0000-00000000000c/cccccccc-2222-0000-0000-000000000001.txt');
select tst.falha($$update public.books set is_public = true where id = 'cccccccc-2222-0000-0000-000000000001'$$, 'Publicar o próprio livro depois de criado');
select tst.falha($$update public.books set owner_id = 'bbbbbbbb-0000-0000-0000-00000000000b' where id = 'cccccccc-2222-0000-0000-000000000001'$$, 'Passar o próprio livro para a vítima (encher a cota dela)');
select tst.falha($$update public.books set storage_path = 'cccccccc-0000-0000-0000-00000000000c/cccccccc-9999-0000-0000-000000000001.txt' where id = 'cccccccc-2222-0000-0000-000000000001'$$, 'Trocar o caminho depois do envio (deixar arquivo órfão fora da cota)');
select tst.falha($$delete from public.books where id = 'cccccccc-2222-0000-0000-000000000001'$$, 'Apagar a linha e manter o arquivo (arquivo órfão fora da cota)');
select tst.falha($$insert into storage.objects (bucket_id, name) values ('livros','cccccccc-0000-0000-0000-00000000000c/sem-livro.txt')$$, 'Enviar arquivo sem ter livro cadastrado');
select tst.falha($$insert into storage.objects (bucket_id, name) values ('outro-bucket','cccccccc-0000-0000-0000-00000000000c/x.txt')$$, 'Enviar arquivo para outro bucket');
select tst.linhas($$update public.books set updated_at = '2099-01-01' where id = 'cccccccc-2222-0000-0000-000000000001'$$, 1, 'Forjar a data (linha aceita, mas...)');
select tst.linhas($$select 1 from public.books where id = 'cccccccc-2222-0000-0000-000000000001' and updated_at < '2090-01-01'$$, 1, '...o banco ignora a data forjada');

select tst.falha($$select public.delete_my_account()$$, 'Excluir a conta sem apagar os arquivos (deixaria arquivos órfãos)');

-- Injeção e dados gigantes
select tst.linhas($$insert into public.books (id, title, storage_path) values ('cccccccc-3333-0000-0000-000000000001', $t$'); drop table public.books; --$t$, 'cccccccc-0000-0000-0000-00000000000c/cccccccc-3333-0000-0000-000000000001.txt')$$, 1, 'Injeção de SQL no título fica como texto');
select tst.falha($$insert into public.books (id, title, storage_path) values ('cccccccc-4444-0000-0000-000000000001', repeat('A', 5000), 'cccccccc-0000-0000-0000-00000000000c/cccccccc-4444-0000-0000-000000000001.txt')$$, 'Título gigante (5.000 caracteres)');
select tst.falha($$insert into public.books (id, title, description, storage_path) values ('cccccccc-5555-0000-0000-000000000001', 'x', repeat('A', 100000), 'cccccccc-0000-0000-0000-00000000000c/cccccccc-5555-0000-0000-000000000001.txt')$$, 'Descrição gigante (100.000 caracteres)');
select tst.falha($$insert into public.progress (book_id, position, sentence) values ('aaaaaaaa-1111-0000-0000-000000000001', 1, repeat('A', 100000))$$, 'Frase de progresso gigante');
select tst.falha($$insert into public.progress (book_id, position) values ('aaaaaaaa-1111-0000-0000-000000000001', -5)$$, 'Posição negativa');
reset role;

-- =================== VISITANTE (sem login) ===================
set role anon; select set_config('request.jwt.claim.sub', '', false);
select tst.linhas($$select * from public.books where not is_public$$, 0, 'Visitante lê livros particulares');
select tst.linhas($$select * from storage.objects where name like 'bbbbbbbb%'$$, 0, 'Visitante lê arquivo particular');
select tst.linhas($$select * from public.progress$$, 0, 'Visitante lê progresso de alguém');
select tst.falha($$insert into public.progress (user_id, book_id, position) values ('bbbbbbbb-0000-0000-0000-00000000000b','aaaaaaaa-1111-0000-0000-000000000001', 0)$$, 'Visitante grava progresso em nome da vítima');
select tst.falha($$select public.delete_my_account()$$, 'Visitante chama excluir conta');
select tst.falha($$insert into storage.objects (bucket_id, name) values ('livros','aaaaaaaa-0000-0000-0000-00000000000a/novo.txt')$$, 'Visitante envia arquivo na pasta do admin');
reset role;

-- O que sobrou intacto?
select tst.linhas($$select 1 from public.books where id = 'aaaaaaaa-1111-0000-0000-000000000001' and title = 'Saga'$$, 1, 'Livro do admin continua intacto');
select tst.linhas($$select 1 from public.progress where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and position = 42$$, 1, 'Progresso da vítima continua intacto');

\echo
select case when ok then 'OK    ' else 'FALHOU' end || ' ' || rotulo from tst.resultados order by n;
select '---- ' || count(*) filter (where ok) || ' ataques bloqueados / ' || count(*) filter (where not ok) || ' passaram' from tst.resultados;
