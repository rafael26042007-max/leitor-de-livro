// =====================================================================
// NUVEM — tudo que fala com o Supabase fica aqui.
// A segurança de verdade está nas regras do banco (supabase/schema.sql);
// este arquivo só organiza as chamadas.
// =====================================================================
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const BUCKET = 'livros';
export const TAMANHO_MAXIMO = 10 * 1024 * 1024; // igual ao limite do bucket

let sb = null;          // cliente do Supabase
let usuario = null;     // usuário logado (ou null)
let admin = false;
let publicador = false;

export const configurada = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const usuarioAtual = () => usuario;
export const ehAdmin = () => admin;
export const ehPublicador = () => admin || publicador; // pode publicar (livro de publicador passa por análise)

// Carrega a biblioteca do Supabase só quando a nuvem está configurada
export async function iniciar(aoMudarLogin) {
  if (!configurada()) return false;
  // Biblioteca hospedada no próprio site, versão fixa (sem depender de CDN externo)
  const { createClient } = await import('./vendor/supabase-2.121.0.js');
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  // Espera a sessão salva ser restaurada (até 5 s) antes de o app abrir livros
  let pronto;
  const sessaoRestaurada = new Promise(r => { pronto = r; });
  sb.auth.onAuthStateChange((evento, sessao) => {
    // O Supabase recomenda não chamar a API dentro deste callback; por isso o setTimeout
    setTimeout(async () => {
      usuario = sessao?.user ?? null;
      try { ({ admin, publicador } = usuario ? await buscarPerfil() : { admin: false, publicador: false }); }
      catch (e) { admin = false; publicador = false; }
      aoMudarLogin(evento, usuario);
      pronto();
    }, 0);
  });
  await Promise.race([sessaoRestaurada, new Promise(r => setTimeout(r, 5000))]);
  return true;
}

async function buscarPerfil() {
  const { data } = await sb.from('profiles').select('is_admin, is_publisher').eq('id', usuario.id).maybeSingle();
  return { admin: Boolean(data?.is_admin), publicador: Boolean(data?.is_publisher) };
}

// Recarrega o perfil (ex.: depois que o admin aprovou o pedido)
export async function atualizarPerfil() {
  if (!usuario) return;
  try { ({ admin, publicador } = await buscarPerfil()); } catch (e) {}
}

// Mensagens de erro em português, sem detalhe técnico para quem usa
function traduzir(erro) {
  const m = (erro?.message || '').toLowerCase();
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar (veja sua caixa de entrada).';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Não foi possível criar a conta com esse e-mail. Se você já tem conta, tente entrar ou use "Esqueci a senha".';
  if (m.includes('password should be') || m.includes('weak')) return 'Senha fraca: use pelo menos 8 caracteres.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
  if (m.includes('limite de livros')) return 'Você atingiu o limite de 20 livros na nuvem. Exclua algum para enviar outro.';
  if (m.includes('limite de pedidos')) return 'Você já enviou pedidos demais. Fale com o administrador.';
  if (m.includes('publish_requests_um_pendente') || (m.includes('duplicate key') && m.includes('pendente'))) return 'Você já tem um pedido em análise. Aguarde a resposta.';
  if (m.includes('já decidido')) return 'Esse pedido já foi decidido.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com a internet.';
  if (m.includes('row-level security') || m.includes('permission')) return 'Você não tem permissão para isso.';
  if (m.includes('payload too large') || m.includes('exceeded')) return 'Arquivo grande demais (máximo 10 MB).';
  return 'Algo deu errado. Tente de novo em instantes.';
}
function checar({ data, error }) {
  if (error) { console.warn('[nuvem]', error); throw new Error(traduzir(error)); }
  return data;
}

// ---------------- Conta ----------------
const urlDoApp = () => location.origin + location.pathname;

export async function criarConta(email, senha) {
  const data = checar(await sb.auth.signUp({ email, password: senha, options: { emailRedirectTo: urlDoApp() } }));
  return { precisaConfirmar: !data.session };
}
export const entrar = async (email, senha) => checar(await sb.auth.signInWithPassword({ email, password: senha }));
export const sair = async () => checar(await sb.auth.signOut());
export const recuperarSenha = async email => checar(await sb.auth.resetPasswordForEmail(email, { redirectTo: urlDoApp() }));
export const novaSenha = async senha => checar(await sb.auth.updateUser({ password: senha }));

// Exclui a conta: apaga os arquivos (API de armazenamento) e depois o usuário
export async function excluirConta() {
  const livros = checar(await sb.from('books').select('storage_path').eq('owner_id', usuario.id));
  const caminhos = livros.map(l => l.storage_path);
  if (caminhos.length) checar(await sb.storage.from(BUCKET).remove(caminhos));
  checar(await sb.rpc('delete_my_account'));
  await sb.auth.signOut().catch(() => {});
}

// ---------------- Livros ----------------
export async function livrosPublicados() {
  return checar(await sb.from('books')
    .select('id, title, author, description, version, updated_at, owner_id, is_public, approved')
    .eq('is_public', true).eq('approved', true).order('updated_at', { ascending: false }));
}

export async function meusLivros() {
  if (!usuario) return [];
  return checar(await sb.from('books')
    .select('id, title, author, description, version, updated_at, owner_id, is_public, approved, storage_path')
    .eq('owner_id', usuario.id).order('updated_at', { ascending: false }));
}

export async function pegarLivro(id) {
  return checar(await sb.from('books')
    .select('id, title, author, description, version, updated_at, owner_id, is_public, approved, storage_path')
    .eq('id', id).maybeSingle());
}

export async function baixarTexto(livro) {
  const blob = checar(await sb.storage.from(BUCKET).download(livro.storage_path));
  return await blob.text();
}

// Envia um livro novo: cria a linha e depois o arquivo (as regras exigem essa ordem)
export async function enviarLivro({ titulo, autor, descricao, publico, texto }) {
  const id = crypto.randomUUID();
  const caminho = `${usuario.id}/${id}.txt`;
  const livro = checar(await sb.from('books').insert({
    id, owner_id: usuario.id, title: titulo, author: autor || null,
    description: descricao || null, is_public: Boolean(publico && (admin || publicador)), storage_path: caminho
  }).select().single());
  try {
    checar(await sb.storage.from(BUCKET).upload(caminho, new Blob([texto], { type: 'text/plain' }),
      { contentType: 'text/plain', upsert: true }));
  } catch (e) {
    await sb.from('books').delete().eq('id', id); // não deixa livro sem arquivo
    throw e;
  }
  return livro;
}

// Troca o texto de um livro seu (ex.: capítulos novos) e sobe a versão
export async function atualizarTexto(livro, texto) {
  checar(await sb.storage.from(BUCKET).upload(livro.storage_path, new Blob([texto], { type: 'text/plain' }),
    { contentType: 'text/plain', upsert: true }));
  return checar(await sb.from('books').update({ version: (livro.version || 1) + 1 })
    .eq('id', livro.id).select().single());
}

export async function alterarLivro(id, campos) {
  const permitido = {};
  if ('title' in campos) permitido.title = campos.title;
  if ('author' in campos) permitido.author = campos.author || null;
  if ('description' in campos) permitido.description = campos.description || null;
  if ('is_public' in campos) permitido.is_public = Boolean(campos.is_public);
  return checar(await sb.from('books').update(permitido).eq('id', id).select().single());
}

export async function excluirLivro(livro) {
  checar(await sb.storage.from(BUCKET).remove([livro.storage_path]));
  checar(await sb.from('books').delete().eq('id', livro.id));
}

// ---------------- Progresso ----------------
export async function pegarProgresso(livroId) {
  if (!usuario) return null;
  return checar(await sb.from('progress').select('position, sentence, total, updated_at')
    .eq('book_id', livroId).eq('user_id', usuario.id).maybeSingle());
}

export async function salvarProgresso(livroId, posicao, frase, total) {
  if (!usuario) return;
  checar(await sb.from('progress').upsert({
    user_id: usuario.id, book_id: livroId, position: posicao,
    sentence: (frase || '').slice(0, 2000), total
  }));
}

// ---------------- Publicadores e pedidos ----------------
export async function meuUltimoPedido() {
  if (!usuario) return null;
  return checar(await sb.from('publish_requests').select('id, status, created_at, decided_at')
    .eq('user_id', usuario.id).order('created_at', { ascending: false }).limit(1).maybeSingle());
}

export async function pedirPublicacao(mensagem) {
  // Dono, e-mail e status são preenchidos pelo banco
  return checar(await sb.from('publish_requests').insert({ message: mensagem.slice(0, 1000) }).select('id, status, created_at').single());
}

// Admin
export async function listarPedidos() {
  return checar(await sb.from('publish_requests').select('id, user_id, email, message, status, created_at, decided_at')
    .order('created_at', { ascending: false }).limit(100));
}
export const decidirPedido = async (id, aprovar) => checar(await sb.rpc('decidir_pedido', { p_pedido: id, p_aprovar: aprovar }));
export const revisarLivro = async (id, aprovar) => checar(await sb.rpc('revisar_livro', { p_livro: id, p_aprovar: aprovar }));
export const removerPublicador = async userId => checar(await sb.rpc('remover_publicador', { p_usuario: userId }));

export async function livrosEmAnalise() {
  return checar(await sb.from('books').select('id, title, author, description, version, updated_at, owner_id, is_public, approved')
    .eq('is_public', true).eq('approved', false).order('updated_at', { ascending: true }));
}
