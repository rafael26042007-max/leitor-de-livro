-- =====================================================================
-- Testes de publicadores, pedidos e fila de aprovação.
--   psql -d teste -f supabase/stubs.sql -f supabase/schema.sql -f supabase/testes-publicadores.sql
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
  begin execute cmd; insert into tst.resultados(ok, rotulo) values (false, rotulo || '  <-- PASSOU (deveria bloquear)');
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

create or replace function tst.como(uid text, email text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid, false), set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email)::text, false);
$$;
grant execute on function tst.como(text, text) to anon, authenticated;

insert into auth.users (id, email) values
 ('aaaaaaaa-0000-0000-0000-00000000000a','admin@x.com'),
 ('11111111-0000-0000-0000-000000000001','autor@x.com'),
 ('22222222-0000-0000-0000-000000000002','leitor@x.com');
update public.profiles set is_admin = true where id = 'aaaaaaaa-0000-0000-0000-00000000000a';

-- =================== AUTOR PEDE PARA PUBLICAR ===================
set role authenticated; select tst.como('11111111-0000-0000-0000-000000000001', 'autor@x.com');
select tst.falha($$insert into public.books (id, title, storage_path, is_public) values ('b1111111-0000-0000-0000-000000000001','Meu livro','11111111-0000-0000-0000-000000000001/b1111111-0000-0000-0000-000000000001.txt', true)$$, 'Autor sem aprovação NÃO publica');
select tst.linhas($$insert into public.publish_requests (user_id, email, message, status) values ('22222222-0000-0000-0000-000000000002', 'falso@x.com', 'Quero publicar meu romance', 'aprovado')$$, 1, 'Autor envia pedido (tentando forjar dono, e-mail e status)');
select tst.linhas($$select 1 from public.publish_requests where user_id = '11111111-0000-0000-0000-000000000001' and email = 'autor@x.com' and status = 'pendente'$$, 1, '...o banco gravou o dono, e-mail e status verdadeiros');
select tst.falha($$insert into public.publish_requests (message) values ('de novo')$$, 'Segundo pedido pendente é bloqueado');
select tst.linhas($$update public.publish_requests set status = 'aprovado'$$, 0, 'Autor NÃO aprova o próprio pedido (UPDATE)');
select tst.falha($$select public.decidir_pedido((select id from public.publish_requests limit 1), true)$$, 'Autor NÃO aprova o próprio pedido (função)');
select tst.linhas($$update public.profiles set is_publisher = true$$, 0, 'Autor NÃO se marca como publicador');
insert into public.books (id, title, storage_path) values ('b1111111-0000-0000-0000-000000000009','Rascunho particular','11111111-0000-0000-0000-000000000001/b1111111-0000-0000-0000-000000000009.txt');
reset role;

-- =================== LEITOR ===================
set role authenticated; select tst.como('22222222-0000-0000-0000-000000000002', 'leitor@x.com');
select tst.linhas($$select * from public.publish_requests$$, 0, 'Leitor NÃO vê pedidos dos outros');
select tst.falha($$select public.decidir_pedido((select id from public.publish_requests limit 1), true)$$, 'Leitor NÃO decide pedidos');
reset role;

-- =================== ADMIN APROVA O PEDIDO ===================
set role authenticated; select tst.como('aaaaaaaa-0000-0000-0000-00000000000a', 'admin@x.com');
select tst.linhas($$select * from public.publish_requests where status = 'pendente'$$, 1, 'Admin vê o pedido pendente');
select tst.linhas($$select * from public.books where id = 'b1111111-0000-0000-0000-000000000009'$$, 0, 'Admin NÃO vê livro particular do autor');
select public.decidir_pedido((select id from public.publish_requests where status = 'pendente'), true);
select tst.linhas($$select 1 from public.publish_requests where status = 'aprovado'$$, 1, 'Pedido ficou aprovado');
select tst.falha($$select public.decidir_pedido((select id from public.publish_requests limit 1), false)$$, 'Não dá para decidir o mesmo pedido duas vezes');
reset role;

-- =================== AUTOR PUBLICA → FILA DE ANÁLISE ===================
set role authenticated; select tst.como('11111111-0000-0000-0000-000000000001', 'autor@x.com');
select tst.linhas($$insert into public.books (id, title, storage_path, is_public, approved) values ('b1111111-0000-0000-0000-000000000001','Meu livro','11111111-0000-0000-0000-000000000001/b1111111-0000-0000-0000-000000000001.txt', true, true)$$, 1, 'Publicador publica (tentando já vir aprovado)');
select tst.linhas($$select 1 from public.books where id = 'b1111111-0000-0000-0000-000000000001' and not approved$$, 1, '...entrou em análise, não aprovado');
select tst.linhas($$update public.books set approved = true where id = 'b1111111-0000-0000-0000-000000000001'$$, 1, 'Publicador tenta se aprovar (linha aceita, mas...)');
select tst.linhas($$select 1 from public.books where id = 'b1111111-0000-0000-0000-000000000001' and not approved$$, 1, '...continua em análise');
reset role;

set role authenticated; select tst.como('22222222-0000-0000-0000-000000000002', 'leitor@x.com');
select tst.linhas($$select * from public.books$$, 0, 'Leitor NÃO vê livro em análise');
reset role;
set role anon; select tst.como('', '');
select tst.linhas($$select * from public.books$$, 0, 'Visitante NÃO vê livro em análise');
reset role;

-- =================== ADMIN APROVA O LIVRO ===================
set role authenticated; select tst.como('aaaaaaaa-0000-0000-0000-00000000000a', 'admin@x.com');
select tst.linhas($$select * from public.books where is_public and not approved$$, 1, 'Admin vê o livro na fila de análise');
select public.revisar_livro('b1111111-0000-0000-0000-000000000001', true);
reset role;
set role authenticated; select tst.como('22222222-0000-0000-0000-000000000002', 'leitor@x.com');
select tst.linhas($$select * from public.books$$, 1, 'Leitor vê o livro depois de aprovado');
reset role;

-- =================== AUTOR TROCA O TEXTO → VOLTA PARA ANÁLISE ===================
set role authenticated; select tst.como('11111111-0000-0000-0000-000000000001', 'autor@x.com');
select tst.linhas($$update public.books set version = version + 1 where id = 'b1111111-0000-0000-0000-000000000001'$$, 1, 'Publicador envia nova versão');
reset role;
set role authenticated; select tst.como('22222222-0000-0000-0000-000000000002', 'leitor@x.com');
select tst.linhas($$select * from public.books$$, 0, 'Nova versão sai do catálogo até ser aprovada de novo');
reset role;

-- =================== ADMIN RECUSA E DEPOIS REMOVE O PUBLICADOR ===================
set role authenticated; select tst.como('aaaaaaaa-0000-0000-0000-00000000000a', 'admin@x.com');
select public.revisar_livro('b1111111-0000-0000-0000-000000000001', false);
select tst.linhas($$select * from public.books where id = 'b1111111-0000-0000-0000-000000000001'$$, 0, 'Livro recusado sai da fila do admin (volta a ser particular)');
select public.remover_publicador('11111111-0000-0000-0000-000000000001');
reset role;
set role authenticated; select tst.como('11111111-0000-0000-0000-000000000001', 'autor@x.com');
select tst.falha($$update public.books set is_public = true where id = 'b1111111-0000-0000-0000-000000000001'$$, 'Ex-publicador NÃO publica mais');
reset role;

\echo
select case when ok then 'OK    ' else 'FALHOU' end || ' ' || rotulo from tst.resultados order by n;
select '---- ' || count(*) filter (where ok) || ' ok / ' || count(*) filter (where not ok) || ' falhas' from tst.resultados;
