\set QUIET on
\pset tuples_only on
\pset format unaligned
-- ---------- utilitários de teste (invoker: rodam com o papel atual) ----------
create schema if not exists tst;
create table if not exists tst.resultados (n serial, ok boolean, rotulo text);
grant usage on schema tst to anon, authenticated;
grant all on tst.resultados to anon, authenticated; grant usage on sequence tst.resultados_n_seq to anon, authenticated;
create or replace function tst.falha(cmd text, rotulo text) returns void language plpgsql as $$
begin
  begin execute cmd; insert into tst.resultados(ok, rotulo) values (false, rotulo || ' (deveria falhar e passou)');
  exception when others then insert into tst.resultados(ok, rotulo) values (true, rotulo); end;
end $$;
create or replace function tst.linhas(cmd text, esperado int, rotulo text) returns void language plpgsql as $$
declare n int;
begin
  if cmd ilike 'select%' then execute 'select count(*) from (' || cmd || ') x' into n;
  else execute cmd; get diagnostics n = row_count; end if;
  insert into tst.resultados(ok, rotulo) values (n = esperado, rotulo || ' [obtido ' || n || ', esperado ' || esperado || ']');
exception when others then insert into tst.resultados(ok, rotulo) values (esperado = 0, rotulo || case when esperado = 0 then ' (bloqueado com erro)' else ' ERRO: ' || sqlerrm end);
end $$;
grant execute on all functions in schema tst to anon, authenticated;

-- ---------- contas ----------
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a','admin@x.com'),
 ('00000000-0000-0000-0000-000000000001','r1@x.com'),
 ('00000000-0000-0000-0000-000000000002','r2@x.com');
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000a';
\set A '00000000-0000-0000-0000-00000000000a'
\set R1 '00000000-0000-0000-0000-000000000001'
\set R2 '00000000-0000-0000-0000-000000000002'

-- ========== LEITOR 1 ==========
set role authenticated; select set_config('request.jwt.claim.sub', :'R1', false);
select tst.linhas($$insert into public.books (id,title,storage_path) values ('10000000-0000-0000-0000-000000000001','Particular R1','00000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-000000000001.txt')$$, 1, 'R1 cria livro particular');
select tst.falha($$insert into public.books (title,storage_path,is_public) values ('X','00000000-0000-0000-0000-000000000001/b.txt',true)$$, 'R1 NÃO publica livro');
select tst.falha($$insert into public.books (owner_id,title,storage_path) values ('00000000-0000-0000-0000-000000000002','X','00000000-0000-0000-0000-000000000002/c.txt')$$, 'R1 NÃO cria livro em nome de R2');
select tst.falha($$insert into public.books (title,storage_path) values ('X','00000000-0000-0000-0000-000000000002/d.txt')$$, 'R1 NÃO usa pasta de R2');
select tst.falha($$update public.books set is_public = true where id='10000000-0000-0000-0000-000000000001'$$, 'R1 NÃO publica o próprio livro depois');
select tst.falha($$update public.books set owner_id='00000000-0000-0000-0000-000000000002' where id='10000000-0000-0000-0000-000000000001'$$, 'R1 NÃO troca o dono');
select tst.linhas($$update public.profiles set is_admin = true$$, 0, 'R1 NÃO vira admin');
select tst.linhas($$insert into storage.objects (bucket_id,name) values ('livros','00000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-000000000001.txt')$$, 1, 'R1 envia arquivo do próprio livro');
select tst.falha($$insert into storage.objects (bucket_id,name) values ('livros','00000000-0000-0000-0000-00000000000a/z.txt')$$, 'R1 NÃO envia arquivo na pasta do admin');
select tst.linhas($$insert into public.progress (book_id, position) values ('10000000-0000-0000-0000-000000000001', 7)$$, 1, 'R1 salva progresso no próprio livro');
reset role;

-- ========== ADMIN ==========
set role authenticated; select set_config('request.jwt.claim.sub', :'A', false);
select tst.linhas($$insert into public.books (id,title,storage_path,is_public) values ('20000000-0000-0000-0000-000000000001','Saga Livro 1','00000000-0000-0000-0000-00000000000a/20000000-0000-0000-0000-000000000001.txt',true)$$, 1, 'Admin publica livro');
select tst.linhas($$insert into storage.objects (bucket_id,name) values ('livros','00000000-0000-0000-0000-00000000000a/20000000-0000-0000-0000-000000000001.txt')$$, 1, 'Admin envia arquivo do livro publicado');
select tst.linhas($$select * from public.books where id='10000000-0000-0000-0000-000000000001'$$, 0, 'Admin NÃO vê livro particular de R1');
select tst.linhas($$select * from public.progress$$, 0, 'Admin NÃO vê progresso de R1');
reset role;

-- ========== LEITOR 2 ==========
set role authenticated; select set_config('request.jwt.claim.sub', :'R2', false);
select tst.linhas($$select * from public.books$$, 1, 'R2 vê só o publicado');
select tst.linhas($$select * from storage.objects$$, 1, 'R2 lê só o arquivo publicado');
select tst.linhas($$update public.books set title='hack' where id='10000000-0000-0000-0000-000000000001'$$, 0, 'R2 NÃO altera livro de R1');
select tst.linhas($$update public.books set title='hack' where id='20000000-0000-0000-0000-000000000001'$$, 0, 'R2 NÃO altera livro publicado do admin');
select tst.linhas($$delete from public.books where id='20000000-0000-0000-0000-000000000001'$$, 0, 'R2 NÃO apaga livro do admin');
select tst.linhas($$delete from storage.objects where name='00000000-0000-0000-0000-00000000000a/20000000-0000-0000-0000-000000000001.txt'$$, 0, 'R2 NÃO apaga arquivo do admin');
select tst.linhas($$select * from public.progress$$, 0, 'R2 NÃO vê progresso de R1');
select tst.falha($$insert into public.progress (book_id, position) values ('10000000-0000-0000-0000-000000000001', 1)$$, 'R2 NÃO cria progresso em livro particular de R1');
select tst.falha($$insert into public.progress (user_id, book_id, position) values ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001', 1)$$, 'R2 NÃO grava progresso em nome de R1');
select tst.linhas($$insert into public.progress (book_id, position) values ('20000000-0000-0000-0000-000000000001', 3)$$, 1, 'R2 salva progresso no livro publicado');
reset role;

-- ========== SEM LOGIN ==========
set role anon; select set_config('request.jwt.claim.sub', '', false);
select tst.linhas($$select * from public.books$$, 1, 'Visitante vê só o publicado');
select tst.linhas($$select * from storage.objects$$, 1, 'Visitante lê só o arquivo publicado');
select tst.linhas($$select * from public.profiles$$, 0, 'Visitante NÃO vê perfis');
select tst.falha($$insert into public.books (title,storage_path) values ('X','x/y.txt')$$, 'Visitante NÃO cria livro');
select tst.falha($$select public.delete_my_account()$$, 'Visitante NÃO chama excluir conta');
reset role;

-- ========== LIMITE DE 50 LIVROS ==========
set role authenticated; select set_config('request.jwt.claim.sub', :'R1', false);
do $$ declare v uuid; begin for i in 2..20 loop
  v := gen_random_uuid();
  insert into public.books (id, title, storage_path) values (v, 'L'||i, '00000000-0000-0000-0000-000000000001/' || v || '.txt');
end loop; end $$;
select tst.falha($$insert into public.books (id, title,storage_path) values ('10000000-0000-0000-0000-000000000099','L21','00000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-000000000099.txt')$$, 'R1 NÃO passa de 20 livros');
reset role;

-- ========== EXCLUIR CONTA ==========
set role authenticated; select set_config('request.jwt.claim.sub', :'R2', false);
select public.delete_my_account();
reset role;
select tst.linhas($$select * from auth.users where id='00000000-0000-0000-0000-000000000002'$$, 0, 'R2 excluiu a conta');
select tst.linhas($$select * from public.progress where user_id='00000000-0000-0000-0000-000000000002'$$, 0, 'Progresso de R2 apagado junto');
select tst.linhas($$select * from public.books where id='20000000-0000-0000-0000-000000000001'$$, 1, 'Livro do admin continua');

\echo
select case when ok then 'OK    ' else 'FALHOU' end || ' ' || rotulo from tst.resultados order by n;
select '---- ' || count(*) filter (where ok) || ' ok / ' || count(*) filter (where not ok) || ' falhas' from tst.resultados;
