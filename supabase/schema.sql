-- =====================================================================
-- Leitor de Livro — banco e regras de acesso (Supabase)
-- Rode este arquivo inteiro uma vez no Supabase: SQL Editor → New query → Run.
-- Pode rodar de novo sem quebrar: ele recria funções e políticas.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABELAS
-- ---------------------------------------------------------------------

-- Perfil: só guarda se a pessoa é administradora. E-mail e senha ficam no
-- sistema de login do Supabase (auth.users), nunca aqui.
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  is_admin   boolean not null default false,
  created_at timestamptz not null default now()
);

-- Livros: os publicados (is_public) aparecem para todo mundo;
-- os outros são particulares de quem enviou.
create table if not exists public.books (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 200),
  author         text check (char_length(author) <= 120),
  description    text check (char_length(description) <= 1000),
  is_public      boolean not null default false,
  storage_path   text not null unique,
  version        integer not null default 1 check (version >= 1),
  sentence_count integer check (sentence_count >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists books_owner_idx  on public.books (owner_id);
create index if not exists books_public_idx on public.books (is_public) where is_public;

-- Progresso de leitura de cada pessoa em cada livro
create table if not exists public.progress (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book_id    uuid not null references public.books(id) on delete cascade,
  position   integer not null default 0 check (position >= 0),
  sentence   text check (char_length(sentence) <= 2000),
  total      integer check (total >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

-- Publicadores e fila de aprovação (adicionados depois; "if not exists" deixa rodar de novo)
alter table public.profiles add column if not exists is_publisher boolean not null default false;
alter table public.books    add column if not exists approved     boolean not null default false;

-- Pedidos para virar publicador. O e-mail é copiado do login pelo banco
-- (a pessoa não escolhe), para o admin saber quem pediu.
create table if not exists public.publish_requests (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email      text,
  message    text not null check (char_length(message) between 1 and 1000),
  status     text not null default 'pendente' check (status in ('pendente', 'aprovado', 'recusado')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index if not exists publish_requests_um_pendente on public.publish_requests (user_id) where status = 'pendente';

-- ---------------------------------------------------------------------
-- 2. FUNÇÕES E GATILHOS
-- ---------------------------------------------------------------------

-- A pessoa logada é administradora? (security definer: lê profiles sem
-- depender das regras de acesso da própria tabela)
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false);
$$;

-- Pode publicar? (admin sempre pode; publicador só depois de aprovado pelo admin)
create or replace function public.is_publisher()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin()
      or coalesce((select p.is_publisher from public.profiles p where p.id = auth.uid()), false);
$$;

-- Cria o perfil automaticamente quando alguém se cadastra
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Mantém updated_at sempre certo (o navegador não escolhe a data)
create or replace function public.touch_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists books_touch on public.books;
create trigger books_touch before update on public.books
  for each row execute function public.touch_updated_at();
drop trigger if exists progress_touch on public.progress;
create trigger progress_touch before insert or update on public.progress
  for each row execute function public.touch_updated_at();

-- Caminho do arquivo sempre no formato <dono>/<id do livro>.txt
-- (sem "../", sem nome inventado, sem apontar para pasta de outra pessoa)
alter table public.books drop constraint if exists books_storage_path_formato;
alter table public.books add constraint books_storage_path_formato check (
  storage_path = owner_id::text || '/' || id::text || '.txt'
);

-- Impede trocar dono, id ou caminho do arquivo (trocar o caminho deixaria o
-- arquivo antigo "órfão", fora do limite) e limita quantos livros cada conta
-- tem, para ninguém encher o armazenamento grátis. Admin não tem limite.
create or replace function public.books_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.owner_id <> old.owner_id or new.id <> old.id or new.storage_path <> old.storage_path) then
    raise exception 'Não é permitido trocar o dono, o id ou o arquivo do livro.';
  end if;
  if tg_op = 'INSERT' and not public.is_admin()
     and (select count(*) from public.books b where b.owner_id = new.owner_id) >= 20 then
    raise exception 'Limite de livros por conta atingido.';
  end if;

  -- Aprovação: livro do admin entra aprovado. Livro de publicador entra em
  -- análise e volta para a análise se o texto mudar (nova versão) ou se for
  -- publicado de novo depois de tirado do ar. Ninguém além do admin aprova.
  if public.is_admin() then
    if tg_op = 'INSERT' then new.approved := true; end if;
  elsif tg_op = 'INSERT' then
    new.approved := false;
  else
    new.approved := old.approved and new.version = old.version and new.is_public = old.is_public;
  end if;
  return new;
end;
$$;
drop trigger if exists books_guard on public.books;
create trigger books_guard before insert or update on public.books
  for each row execute function public.books_guard();

-- Livros do admin criados antes da fila de aprovação já contam como aprovados
alter table public.books disable trigger books_guard;
update public.books b set approved = true
where not b.approved and exists (select 1 from public.profiles p where p.id = b.owner_id and p.is_admin);
alter table public.books enable trigger books_guard;

-- Só deixa apagar o livro depois que o arquivo foi apagado
-- (senão o arquivo ficaria órfão, ocupando espaço fora do limite)
create or replace function public.books_delete_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from storage.objects o where o.bucket_id = 'livros' and o.name = old.storage_path) then
    raise exception 'Apague o arquivo do livro antes de apagar o livro.';
  end if;
  return old;
end;
$$;
drop trigger if exists books_delete_guard on public.books;
create trigger books_delete_guard before delete on public.books
  for each row execute function public.books_delete_guard();

-- Excluir a própria conta (LGPD). Apaga o usuário; livros, progresso e perfil
-- vão junto (on delete cascade). Os arquivos são apagados pelo app antes,
-- pela API de armazenamento, porque o Supabase não deixa apagá-los por SQL.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Não autenticado.';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- Pedido: o banco preenche quem pediu, o e-mail e o status (nada vem do navegador)
-- e limita a 10 pedidos por conta, contra spam.
create or replace function public.publish_requests_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Não autenticado.'; end if;
  if (select count(*) from public.publish_requests r where r.user_id = auth.uid()) >= 10 then
    raise exception 'Limite de pedidos atingido.';
  end if;
  new.user_id    := auth.uid();
  new.email      := auth.jwt() ->> 'email';
  new.status     := 'pendente';
  new.created_at := now();
  new.decided_at := null;
  return new;
end;
$$;
drop trigger if exists publish_requests_guard on public.publish_requests;
create trigger publish_requests_guard before insert on public.publish_requests
  for each row execute function public.publish_requests_guard();

-- Admin aprova ou recusa um pedido (aprovar = a pessoa vira publicadora)
create or replace function public.decidir_pedido(p_pedido uuid, p_aprovar boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid;
begin
  if not public.is_admin() then raise exception 'Só o administrador pode decidir pedidos.'; end if;
  update public.publish_requests
     set status = case when p_aprovar then 'aprovado' else 'recusado' end, decided_at = now()
   where id = p_pedido and status = 'pendente'
  returning user_id into v_user;
  if v_user is null then raise exception 'Pedido não encontrado ou já decidido.'; end if;
  if p_aprovar then update public.profiles set is_publisher = true where id = v_user; end if;
end;
$$;

-- Admin aprova ou recusa um livro publicado por um publicador
create or replace function public.revisar_livro(p_livro uuid, p_aprovar boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Só o administrador pode aprovar livros.'; end if;
  if p_aprovar then
    update public.books set approved = true where id = p_livro and is_public;
  else
    update public.books set approved = false, is_public = false where id = p_livro;
  end if;
  if not found then raise exception 'Livro não encontrado.'; end if;
end;
$$;

-- Admin tira o acesso de publicador (os livros da pessoa saem do catálogo)
create or replace function public.remover_publicador(p_usuario uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Só o administrador pode fazer isso.'; end if;
  update public.profiles set is_publisher = false where id = p_usuario and not is_admin;
  update public.books set is_public = false, approved = false where owner_id = p_usuario;
end;
$$;

revoke all on function public.is_publisher() from public;
grant execute on function public.is_publisher() to anon, authenticated;
revoke all on function public.decidir_pedido(uuid, boolean), public.revisar_livro(uuid, boolean), public.remover_publicador(uuid) from public, anon;
grant execute on function public.decidir_pedido(uuid, boolean), public.revisar_livro(uuid, boolean), public.remover_publicador(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2b. PERMISSÕES DA API (o mínimo necessário; as regras abaixo filtram as linhas)
-- Funciona com ou sem a opção "liberar tabelas novas na API automaticamente".
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
revoke all on public.profiles, public.books, public.progress, public.publish_requests from anon, authenticated;
grant select on public.books to anon, authenticated;
grant insert, update, delete on public.books to authenticated;
grant select, insert, update, delete on public.progress to authenticated;
grant select on public.profiles to authenticated;
grant select, insert on public.publish_requests to authenticated;

-- ---------------------------------------------------------------------
-- 3. REGRAS DE ACESSO (Row Level Security)
-- O navegador fala direto com o banco, então estas regras SÃO a segurança.
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.books    enable row level security;
alter table public.progress enable row level security;
alter table public.publish_requests enable row level security;

-- Perfis: cada um vê só o próprio. Ninguém se promove a admin pelo app
-- (não há política de update; admin é definido só pelo SQL Editor).
drop policy if exists "perfil: ver o próprio" on public.profiles;
create policy "perfil: ver o próprio" on public.profiles
  for select to authenticated using (id = auth.uid());

-- Livros: todo mundo (até sem login) vê os publicados E aprovados; cada um vê
-- os seus; o admin vê também os que pediram publicação (para analisar).
-- Livros particulares de outras pessoas o admin NÃO vê.
drop policy if exists "livros: ver publicados e os próprios" on public.books;
create policy "livros: ver publicados e os próprios" on public.books
  for select to anon, authenticated
  using ((is_public and approved) or owner_id = auth.uid() or (is_public and public.is_admin()));

-- Criar: só em nome próprio, arquivo na própria pasta; publicar só se for admin ou publicador.
drop policy if exists "livros: criar os próprios" on public.books;
create policy "livros: criar os próprios" on public.books
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and storage_path like auth.uid()::text || '/%'
    and (is_public = false or public.is_publisher())
  );

-- Alterar: só os próprios; publicar só se for admin ou publicador.
drop policy if exists "livros: alterar os próprios" on public.books;
create policy "livros: alterar os próprios" on public.books
  for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and storage_path like auth.uid()::text || '/%'
    and (is_public = false or public.is_publisher())
  );

drop policy if exists "livros: apagar os próprios" on public.books;
create policy "livros: apagar os próprios" on public.books
  for delete to authenticated using (owner_id = auth.uid());

-- Progresso: cada um mexe só no seu, e só em livros que pode ver.
drop policy if exists "progresso: só o próprio" on public.progress;
create policy "progresso: só o próprio" on public.progress
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.books b where b.id = book_id)
  );

-- Pedidos: cada um vê e cria os seus; o admin vê todos. Decidir é só pela função.
drop policy if exists "pedidos: ver os próprios" on public.publish_requests;
create policy "pedidos: ver os próprios" on public.publish_requests
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "pedidos: criar os próprios" on public.publish_requests;
create policy "pedidos: criar os próprios" on public.publish_requests
  for insert to authenticated with check (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 4. ARMAZENAMENTO DOS ARQUIVOS DOS LIVROS
-- Bucket privado: nada é público por URL; o acesso segue as regras abaixo.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('livros', 'livros', false, 10485760, array['text/plain'])   -- 10 MB, só texto
on conflict (id) do update
  set public = false, file_size_limit = 10485760, allowed_mime_types = array['text/plain'];

-- Ler o arquivo: se o livro é publicado e aprovado, é da pessoa, ou é o admin analisando
drop policy if exists "arquivos: ler livros visíveis" on storage.objects;
create policy "arquivos: ler livros visíveis" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'livros'
    and exists (
      select 1 from public.books b
      where b.storage_path = storage.objects.name
        and ((b.is_public and b.approved) or b.owner_id = auth.uid() or (b.is_public and public.is_admin()))
    )
  );

-- Enviar/trocar/apagar: só na própria pasta e só de um livro que já é seu
drop policy if exists "arquivos: enviar os próprios" on storage.objects;
create policy "arquivos: enviar os próprios" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'livros'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.books b where b.storage_path = storage.objects.name and b.owner_id = auth.uid())
  );

drop policy if exists "arquivos: trocar os próprios" on storage.objects;
create policy "arquivos: trocar os próprios" on storage.objects
  for update to authenticated
  using (bucket_id = 'livros' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'livros' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "arquivos: apagar os próprios" on storage.objects;
create policy "arquivos: apagar os próprios" on storage.objects
  for delete to authenticated
  using (bucket_id = 'livros' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- 5. VIRAR ADMINISTRADOR (rode SÓ esta parte depois de criar sua conta no app,
--    trocando o e-mail pelo seu):
--
-- update public.profiles set is_admin = true
-- where id = (select id from auth.users where email = 'SEU-EMAIL@exemplo.com');
-- ---------------------------------------------------------------------
