# Aviso por e-mail dos pedidos de publicador

Os pedidos já funcionam sem isto: eles aparecem em **📚 Biblioteca → Pedidos** (só para o admin).
Este passo faz chegar também um e-mail a cada pedido novo. Leva uns 15 minutos.

## 1. Criar o e-mail

Crie um Gmail só para o app (sugestão: `leitordelivro.contato@gmail.com`). Use o mesmo endereço
como contato na [política de privacidade](privacidade.html) (campo `[A DEFINIR: e-mail de contato]`).

## 2. Criar a conta no Resend

1. Entre em [resend.com](https://resend.com) e crie a conta **com o e-mail do passo 1**
   (o plano grátis sem domínio próprio só envia para o e-mail da própria conta, e é isso que
   queremos).
2. Em **API Keys → Create API Key**, crie uma chave com permissão **Sending access**. Copie
   (começa com `re_`). Ela é secreta: não coloque no código nem no GitHub.

## 3. Publicar a função no Supabase

No painel do Supabase, projeto `leitor-de-livro`:

1. **Edge Functions → Deploy a new function → Via Editor**. Nome: `avisar-pedido`.
2. Cole o conteúdo de [`supabase/functions/avisar-pedido/index.ts`](supabase/functions/avisar-pedido/index.ts).
3. Desligue **Verify JWT** nas configurações da função (quem chama é o webhook, protegido pelo
   segredo abaixo). Clique **Deploy**.
4. Em **Edge Functions → Secrets**, adicione:
   - `RESEND_API_KEY` = a chave do passo 2
   - `EMAIL_DESTINO` = o e-mail do passo 1
   - `WEBHOOK_SECRET` = uma senha longa e aleatória (gere num gerenciador de senhas)

## 4. Ligar o aviso

1. **Database → Webhooks → Create a new hook**.
2. Nome: `avisar-pedido`. Tabela: `publish_requests`. Evento: **Insert**.
3. Tipo: **Supabase Edge Functions**, função `avisar-pedido`, método **POST**.
4. Em **HTTP Headers**, adicione `x-webhook-secret` com o mesmo valor do `WEBHOOK_SECRET`.
5. Salve.

## 5. Testar

Com outra conta (não admin), peça para ser publicador em **👤 Conta → Quer publicar seus livros?**.
Em alguns segundos o e-mail chega. Se não chegar: **Edge Functions → avisar-pedido → Logs**.

## Segurança

- A chave do Resend e o segredo ficam só no Supabase (nunca no navegador nem no GitHub).
- Sem o cabeçalho `x-webhook-secret` certo, a função responde "Não autorizado".
- O e-mail vai só para você e contém o e-mail de quem pediu e a mensagem dele, nada mais.
