# Como ligar a nuvem (Supabase)

Sem estes passos o app funciona só no modo local. Leva uns 15 minutos.

## 1. Criar o projeto

1. Entre em [supabase.com](https://supabase.com) e crie uma conta (pode ser com o GitHub).
2. **New project**. Dê um nome (ex.: `leitor-de-livro`), crie uma senha forte para o banco
   (guarde num gerenciador de senhas; o app não usa essa senha) e escolha a região
   **South America (São Paulo)**.

## 2. Criar o banco e as regras de acesso

1. No projeto, abra **SQL Editor → New query**.
2. Cole todo o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e clique **Run**.
   Deve aparecer "Success". Pode rodar de novo sem problema.

## 3. Endereço do app (links de e-mail)

Em **Authentication → URL Configuration**:

- **Site URL:** `https://rafael26042007-max.github.io/leitor-de-livro/`
- **Redirect URLs:** adicione o mesmo endereço.

## 4. E-mails (importante)

O e-mail que vem pronto no Supabase serve só para teste: manda no máximo 2 e-mails por hora
e só entrega para quem é da equipe do projeto. Para qualquer pessoa conseguir criar conta:

- **Para começar:** em **Authentication → Sign In / Providers → Email**, desligue
  **Confirm email**. As pessoas criam conta sem precisar confirmar o e-mail.
  O "Esqueci a senha" continua limitado até fazer o passo abaixo.
- **Para lançar de verdade:** configure um serviço de e-mail próprio (SMTP) em
  **Authentication → SMTP Settings** (Brevo e Resend têm plano grátis). Aí pode religar o
  **Confirm email**.

## 5. Colocar as chaves no app

1. Em **Project Settings → API** (ou no botão **Connect**), copie:
   - **Project URL**
   - a chave **anon** (ou **publishable**). **Nunca** a `service_role` / `secret`.
2. Cole no arquivo [`config.js`](config.js):

   ```js
   export const SUPABASE_URL = 'https://SEU-PROJETO.supabase.co';
   export const SUPABASE_ANON_KEY = 'SUA-CHAVE-ANON';
   ```

3. Faça commit e push. Em 1–2 minutos o GitHub Pages atualiza.

Essas duas chaves são públicas por natureza (todo app web mostra elas no navegador).
Quem protege os dados são as regras do passo 2.

## 6. Virar administrador

1. Abra o app, toque em **👤** e crie sua conta.
2. No **SQL Editor**, rode (trocando pelo seu e-mail):

   ```sql
   update public.profiles set is_admin = true
   where id = (select id from auth.users where email = 'SEU-EMAIL@exemplo.com');
   ```

3. Saia e entre de novo no app. Em **👤 Conta** aparece o selo **admin**, e ao enviar um livro
   aparece a opção **Publicar para todos os leitores**.

## Limites do plano grátis

- **Pausa por inatividade:** se o projeto ficar uma semana sem uso, o Supabase pausa. Para voltar:
  painel do Supabase → projeto → **Resume project**. Os dados ficam guardados.
- **Backup:** o plano grátis não deixa baixar backups. Guarde os arquivos originais dos seus livros
  (ex.: num repositório privado) e, se quiser copiar o banco, use `pg_dump` com a string de conexão
  de **Project Settings → Database**.
- **Espaço:** 1 GB de arquivos e 500 MB de banco. Um livro em texto de 2.000 páginas tem uns 4 MB.
