// =====================================================================
// Função do Supabase: manda um e-mail para o admin a cada pedido novo de
// publicador. É chamada por um "Database Webhook" (INSERT em publish_requests).
//
// Segredos (Supabase → Edge Functions → avisar-pedido → Secrets):
//   RESEND_API_KEY  chave da API do Resend (resend.com)
//   EMAIL_DESTINO   o e-mail que recebe os avisos (o mesmo da conta no Resend)
//   WEBHOOK_SECRET  uma senha longa qualquer; o webhook manda no cabeçalho
//                   "x-webhook-secret" para ninguém mais conseguir chamar a função
// Veja o passo a passo em EMAIL-PEDIDOS.md.
// =====================================================================

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const EMAIL_DESTINO = Deno.env.get('EMAIL_DESTINO') ?? '';
const WEBHOOK_SECRET = Deno.env.get('WEBHOOK_SECRET') ?? '';
const APP_URL = 'https://rafael26042007-max.github.io/leitor-de-livro/';

// Compara sem vazar o tamanho pelo tempo de resposta
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Método não permitido', { status: 405 });
  if (!iguais(req.headers.get('x-webhook-secret') ?? '', WEBHOOK_SECRET)) {
    return new Response('Não autorizado', { status: 401 });
  }
  if (!RESEND_API_KEY || !EMAIL_DESTINO) return new Response('Função não configurada', { status: 500 });

  let pedido: { email?: string; message?: string; created_at?: string; status?: string } = {};
  try {
    const corpo = await req.json();
    if (corpo?.type !== 'INSERT' || corpo?.table !== 'publish_requests') return new Response('Ignorado', { status: 200 });
    pedido = corpo.record ?? {};
  } catch {
    return new Response('Corpo inválido', { status: 400 });
  }

  // Texto puro (sem HTML), cortado para não virar e-mail gigante
  const quem = String(pedido.email ?? 'sem e-mail').slice(0, 200);
  const mensagem = String(pedido.message ?? '').slice(0, 1000);
  const quando = pedido.created_at ? new Date(pedido.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';

  const resposta = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'Leitor de Livro <onboarding@resend.dev>',
      to: [EMAIL_DESTINO],
      subject: `Novo pedido de publicador: ${quem}`,
      text: `Novo pedido para virar publicador no Leitor de Livro.\n\n` +
            `Quem: ${quem}\nQuando: ${quando}\n\nMensagem:\n${mensagem}\n\n` +
            `Para aprovar ou recusar: abra o app, entre como admin e vá em 📚 Biblioteca → Pedidos.\n${APP_URL}\n`,
    }),
  });

  if (!resposta.ok) {
    console.error('Resend recusou o envio', resposta.status); // sem dados pessoais no log
    return new Response('Falha ao enviar e-mail', { status: 502 });
  }
  return new Response('ok', { status: 200 });
});
