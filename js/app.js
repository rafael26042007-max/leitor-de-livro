// =====================================================================
// LEITOR DE LIVRO — lógica do app
// Leitura em voz alta, biblioteca (aparelho + nuvem), login e sincronização.
// =====================================================================
import * as nuvem from './nuvem.js';

// Proteção contra clickjacking: o app não funciona dentro de um <iframe> de outro site
// (o GitHub Pages não deixa enviar o cabeçalho frame-ancestors).
if (window.top !== window.self) {
  try { window.top.location = window.self.location.href; }
  catch (e) { document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Abra o Leitor de Livro no endereço oficial: <a href="https://rafael26042007-max.github.io/leitor-de-livro/" target="_top">rafael26042007-max.github.io/leitor-de-livro</a></p>'; }
  throw new Error('Leitor de Livro carregado dentro de um frame');
}

// =====================================================================
// ESTADO
// =====================================================================
const sintese = window.speechSynthesis;
const el = id => document.getElementById(id);
const PALAVRAS_POR_MINUTO = 160; // média aproximada de leitura em voz alta a 1,0×

let frases = [];      // [{texto, span, palavras}]
let livroTerminou = false; // chegou ao fim: o próximo ▶ recomeça do início
let capitulos = [];   // [{titulo, inicio}]
let acumulado = [];   // acumulado[i] = palavras antes da frase i
let atual = 0;
let tocando = false;
let vozes = [];
let travaTela = null;

// Livro aberto: tipo 'local' (só no aparelho) ou 'nuvem'
let livro = { tipo: null, id: '', nuvemId: null, nome: '' };
let salvarLocalTimeout = null;
let salvarNuvemTimeout = null;

// Timer para dormir
let timerFim = 0;
let timerCapitulo = false;

// Arquivo escolhido esperando o formulário de envio
let arquivoPendente = null;
let abaAtual = 'publicados';

// =====================================================================
// PREFERÊNCIAS (localStorage, protegido)
// =====================================================================
function salvar(chave, valor) { try { localStorage.setItem(chave, valor); } catch (e) {} }
function ler(chave) { try { return localStorage.getItem(chave); } catch (e) { return null; } }
function apagar(chave) { try { localStorage.removeItem(chave); } catch (e) {} }

// =====================================================================
// CÓPIA NO APARELHO (IndexedDB)
// Livros locais e cópia dos livros da nuvem (para abrir rápido e sem internet).
// =====================================================================
let bancoPromessa = null;
function banco() {
  if (bancoPromessa) return bancoPromessa;
  bancoPromessa = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('sem IndexedDB'));
    const pedido = indexedDB.open('leitor-de-livro', 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore('livros', { keyPath: 'id' });
    pedido.onsuccess = () => resolve(pedido.result);
    pedido.onerror = () => reject(pedido.error);
  });
  return bancoPromessa;
}
async function bdOperacao(modo, fn) {
  const db = await banco();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('livros', modo);
    const req = fn(tx.objectStore('livros'));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
  });
}
const bdPegar = id => bdOperacao('readonly', s => s.get(id));
const bdTodos = () => bdOperacao('readonly', s => s.getAll());
const bdSalvar = reg => bdOperacao('readwrite', s => s.put(reg));
const bdExcluir = id => bdOperacao('readwrite', s => s.delete(id));

function gerarId(nome, texto) {
  let h = 0;
  const amostra = texto.slice(0, 2000) + texto.slice(-2000);
  for (let i = 0; i < amostra.length; i++) h = (h * 31 + amostra.charCodeAt(i)) | 0;
  return nome + '|' + texto.length + '|' + h;
}

// A posição só é gravada depois que a pessoa leu ou navegou neste livro.
// Assim, abrir um livro (ou recarregar a página) nunca apaga o progresso salvo.
let posicaoAlterada = false;
function marcarAlterada() { posicaoAlterada = true; }

// Salva onde parou: no aparelho (a cada 2 s) e na nuvem (a cada 5 s)
function guardarPosicao(imediato = false) {
  if (!livro.id || !posicaoAlterada) return;
  salvar('livro:ultimo', livro.id);
  const pos = atual, frase = frases[atual]?.texto || '', total = frases.length;

  clearTimeout(salvarLocalTimeout);
  salvarLocalTimeout = setTimeout(async () => {
    try {
      const reg = await bdPegar(livro.id);
      if (reg) { reg.posicao = pos; reg.frase = frase; reg.total = total; reg.salvo = Date.now(); reg.aberto = Date.now(); await bdSalvar(reg); }
    } catch (e) {}
  }, imediato ? 0 : 2000);

  if (livro.tipo === 'nuvem' && nuvem.usuarioAtual()) {
    clearTimeout(salvarNuvemTimeout);
    const id = livro.nuvemId;
    salvarNuvemTimeout = setTimeout(() => {
      nuvem.salvarProgresso(id, pos, frase, total).catch(() => {});
    }, imediato ? 0 : 5000);
  }
}

// =====================================================================
// MONTAR O LIVRO A PARTIR DO TEXTO
// =====================================================================
// Abreviações que terminam em ponto mas não terminam a frase ("o Dr. Silva", "na Av. Brasil")
const ABREVIACAO = /(?:^|[\s(])(?:dr|dra|drs|sr|sra|srta|srs|sras|prof|profa|av|pág|pag|cap|vol|fig|tel|sto|sta|exmo|exma|pe|fr)\.$/i;
const INICIAL = /(?:^|\s)[A-ZÀ-Ý]\.$/; // "J. R. R. Tolkien"

// O divisor do navegador corta em todo ponto. Aqui junta de volta o que foi cortado
// errado: depois de abreviação/inicial, ou quando o pedaço seguinte começa com letra
// minúscula (ex.: "talvez (quem sabe?) eu tenha dito algo").
function juntarCortesErrados(partes) {
  const saida = [];
  for (const p of partes) {
    const ant = saida[saida.length - 1];
    if (ant && (ABREVIACAO.test(ant) || INICIAL.test(ant) || /^[a-zà-ÿ]/.test(p))) saida[saida.length - 1] = ant + ' ' + p;
    else saida.push(p);
  }
  return saida;
}

function dividirFrases(paragrafo) {
  let partes;
  if (window.Intl && Intl.Segmenter) {
    const seg = new Intl.Segmenter('pt-BR', { granularity: 'sentence' });
    partes = [...seg.segment(paragrafo)].map(s => s.segment.trim()).filter(Boolean);
  } else {
    partes = paragrafo.match(/[^.!?…]+[.!?…]+["”»)]*|[^.!?…]+$/g)?.map(s => s.trim()).filter(Boolean) || [];
  }
  return juntarCortesErrados(partes);
}

function limparMarkdown(t) {
  return t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1')
          .replace(/(^|\s)[*_](\S.*?\S|\S)[*_](?=\s|$|[.,!?;:])/g, '$1$2');
}

function ehTitulo(linha) {
  if (/^#{1,6}\s+/.test(linha)) return linha.replace(/^#{1,6}\s+/, '');
  if (linha.length < 80 && /^(cap[ií]tulo|livro|parte|pr[oó]logo|ep[ií]logo)\b/i.test(linha)) return linha;
  return null;
}

const contarPalavras = t => (t.match(/\S+/g) || []).length;

function montarLivro(texto, nome) {
  pararLeitura();
  cancelarTimer();
  frases = [];
  livroTerminou = false;
  capitulos = [];
  atual = 0;

  const area = el('livro');
  area.innerHTML = '';
  texto = texto.replace(/\r\n?/g, '\n');

  const blocos = [];
  for (const bloco of texto.split(/\n\s*\n/)) {
    let resto = [];
    for (const linha of bloco.split('\n').map(l => l.trim()).filter(Boolean)) {
      const t = ehTitulo(linha);
      if (t !== null) {
        if (resto.length) { blocos.push({ tipo: 'p', texto: resto.join(' ') }); resto = []; }
        blocos.push({ tipo: 'h', texto: limparMarkdown(t) });
      } else {
        resto.push(linha);
      }
    }
    if (resto.length) blocos.push({ tipo: 'p', texto: resto.join(' ') });
  }

  const frag = document.createDocumentFragment();
  for (const b of blocos) {
    if (b.tipo === 'h') {
      capitulos.push({ titulo: b.texto, inicio: frases.length });
      const h = document.createElement('h2');
      h.appendChild(criarFrase(b.texto));
      frag.appendChild(h);
    } else {
      const p = document.createElement('p');
      for (const f of dividirFrases(limparMarkdown(b.texto))) {
        p.appendChild(criarFrase(f));
        p.appendChild(document.createTextNode(' '));
      }
      frag.appendChild(p);
    }
  }
  area.appendChild(frag);
  if (!capitulos.length) capitulos.push({ titulo: 'Início', inicio: 0 });

  acumulado = new Array(frases.length + 1);
  acumulado[0] = 0;
  for (let i = 0; i < frases.length; i++) acumulado[i + 1] = acumulado[i] + frases[i].palavras;

  livro.nome = nome || 'Livro';
  el('titulo').textContent = livro.nome;
  document.title = livro.nome + ' · Leitor';
  const sel = el('capitulos');
  sel.innerHTML = '';
  capitulos.forEach((c, i) => {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = c.titulo;
    sel.appendChild(o);
  });
  el('progresso').max = Math.max(0, frases.length - 1);
}

function criarFrase(texto) {
  const span = document.createElement('span');
  span.className = 'frase';
  span.textContent = texto;
  span.dataset.i = frases.length;
  frases.push({ texto, span, palavras: contarPalavras(texto) });
  return span;
}

// Reencontra onde a pessoa parou mesmo se o livro mudou (capítulos novos
// antes do ponto, correções): procura a mesma frase perto da posição salva.
function alinhar(posicao, frase) {
  posicao = Math.max(0, Math.min(frases.length - 1, posicao || 0));
  if (!frase || frases[posicao]?.texto === frase) return posicao;
  for (let d = 1; d < frases.length; d++) {
    if (frases[posicao + d]?.texto === frase) return posicao + d;
    if (frases[posicao - d]?.texto === frase) return posicao - d;
  }
  return posicao;
}

function mostrarPosicao(pos, frase, aviso) {
  posicaoAlterada = false;
  atual = alinhar(pos, frase);
  livroTerminou = frases.length > 1 && atual === frases.length - 1;
  el('status').textContent = aviso || (livroTerminou ? 'Você terminou este livro. Aperte ▶ para ouvir desde o começo.'
    : atual > 0 ? 'Continuando de onde você parou.'
    : frases.length + ' frases · ' + capitulos.length + ' capítulo(s)');
  marcar(atual, true);
}

// =====================================================================
// ABRIR LIVROS
// =====================================================================
function validarTexto(texto) {
  if (!texto.trim()) throw new Error('O arquivo está vazio.');
  if (texto.includes('\u0000')) throw new Error('Isso não parece um arquivo de texto. Use .txt ou .md.');
}

// Livro só no aparelho
async function abrirLocal(texto, nome) {
  const id = gerarId(nome, texto);
  let reg = null;
  try {
    reg = await bdPegar(id);
    await bdSalvar({ ...(reg || {}), id, nome, texto, origem: 'local', aberto: Date.now() });
  } catch (e) {
    el('status').textContent = 'Não foi possível salvar neste aparelho.';
  }
  livro = { tipo: 'local', id, nuvemId: null, nome };
  montarLivro(texto, nome);
  mostrarPosicao(reg?.posicao || 0, reg?.frase);
  salvar('livro:ultimo', id);
}

async function abrirRegistroLocal(id) {
  const reg = await bdPegar(id);
  // Livro da nuvem sem cópia neste aparelho: baixa de novo
  if (!reg && id.startsWith('nuvem:') && nuvem.configurada()) return abrirNuvem(id.slice(6));
  if (!reg) return false;
  if (reg.origem === 'nuvem' && nuvem.configurada()) return abrirNuvem(reg.nuvemId, reg);
  livro = { tipo: 'local', id, nuvemId: null, nome: reg.nome };
  montarLivro(reg.texto, reg.nome);
  mostrarPosicao(reg.posicao || 0, reg.frase);
  salvar('livro:ultimo', id);
  return true;
}

// Livro da nuvem: usa a cópia do aparelho se estiver na versão certa,
// senão baixa. Escolhe a posição mais recente entre aparelho e nuvem.
async function abrirNuvem(nuvemId, cacheConhecido = null) {
  const id = 'nuvem:' + nuvemId;
  el('status').textContent = 'Abrindo…';
  const cache = cacheConhecido || await bdPegar(id).catch(() => null);

  let meta = null, texto = null, aviso = '';
  try {
    meta = await nuvem.pegarLivro(nuvemId);
    if (!meta) {
      el('status').textContent = 'Este livro não está mais disponível.';
      if (cache) await bdExcluir(id).catch(() => {});
      return false;
    }
    if (cache && cache.versao === meta.version && cache.texto) {
      texto = cache.texto;
    } else {
      texto = await nuvem.baixarTexto(meta);
      if (cache && cache.versao && cache.versao < meta.version) aviso = '📖 Livro atualizado! Você está na versão ' + meta.version + '.';
    }
  } catch (e) {
    if (!cache) { el('status').textContent = e.message || 'Não foi possível abrir o livro.'; return false; }
    texto = cache.texto;
    aviso = 'Sem internet: abrindo a cópia salva neste aparelho.';
  }

  // Posição: a mais recente entre o aparelho e a nuvem
  let pos = cache?.posicao || 0, frase = cache?.frase || '';
  try {
    const prog = await nuvem.pegarProgresso(nuvemId);
    if (prog && Date.parse(prog.updated_at) > (cache?.salvo || 0)) { pos = prog.position; frase = prog.sentence; }
  } catch (e) {}

  const nome = meta?.title || cache?.nome || 'Livro';
  try {
    await bdSalvar({
      ...(cache || {}), id, origem: 'nuvem', nuvemId, nome, texto,
      autor: meta?.author ?? cache?.autor ?? '', versao: meta?.version ?? cache?.versao ?? 1,
      publico: meta?.is_public ?? cache?.publico ?? false, posicao: pos, frase, aberto: Date.now()
    });
  } catch (e) {}

  livro = { tipo: 'nuvem', id, nuvemId, nome };
  montarLivro(texto, nome);
  mostrarPosicao(pos, frase, aviso);
  salvar('livro:ultimo', id);
  return true;
}

// =====================================================================
// LEITURA EM VOZ ALTA
// =====================================================================
function vozEscolhida() {
  const nome = el('vozes').value;
  return vozes.find(v => v.name === nome) || null;
}

// ---------- Voz neural Piper (opcional) ----------
// Roda no próprio aparelho. Só é carregada quando a pessoa escolhe essa voz:
// na primeira vez baixa ~90 MB (modelo + arquivos do motor); depois fica guardada.
const PIPER = 'piper:faber';
const PIPER_VOZ = 'pt_BR-faber-medium';
let moduloPiper = null;          // import() da biblioteca, feito uma vez só
let piperPronto = false;         // já gerou uma frase com sucesso nesta sessão
let audioPiper = null;           // frase tocando agora
let rodadaPiper = 0;             // muda ao parar/pular: descarta áudios velhos
const preparadasPiper = new Map(); // índice da frase -> Promise<Blob>

const usandoPiper = () => el('vozes').value === PIPER;
const carregarPiper = () => (moduloPiper ??= import('./vendor/vits-web.js'));

function progressoPiper(p) {
  if (!p || !p.total) return;
  const mb = n => (n / 1048576).toFixed(0);
  el('status').textContent = `Baixando a voz neural… ${mb(p.loaded)} de ${mb(p.total)} MB (só na primeira vez)`;
}

// ---------- Texto para a voz neural ----------
// O conversor de pronúncia do Piper lê "14h30" como "catorze agá trinta", "R$ 10" como
// "real dez", "kg" como "cá gê"... Aqui o texto é reescrito por extenso SÓ para falar;
// o que aparece na tela não muda. Os números em si o Piper já lê bem.
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NOME_LETRA = { A: 'á', B: 'bê', C: 'cê', D: 'dê', E: 'é', F: 'éfe', G: 'gê', H: 'agá', I: 'i', J: 'jota', K: 'cá', L: 'éle', M: 'ême',
  N: 'ene', O: 'ó', P: 'pê', Q: 'quê', R: 'érre', S: 'ésse', T: 'tê', U: 'u', V: 'vê', W: 'dáblio', X: 'xis', Y: 'ípsilon', Z: 'zê' };
const NOME_DIGITO = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
const ABREV_FALA = { 'sr': 'senhor', 'sra': 'senhora', 'srta': 'senhorita', 'srs': 'senhores', 'sras': 'senhoras', 'dra': 'doutora',
  'prof': 'professor', 'profa': 'professora', 'av': 'avenida', 'exmo': 'excelentíssimo', 'exma': 'excelentíssima', 'pág': 'página', 'tel': 'telefone' };
// Encontros de consoantes que dá para pronunciar; sigla com outro encontro é soletrada (IBGE, INSS, OMS)
const ENCONTROS_OK = /^(BR|CR|DR|FR|GR|PR|TR|VR|BL|CL|FL|GL|PL|CH|LH|NH|NS|ST|SP|SC)$/;

const semPontoMilhar = n => n.replace(/\./g, '');
const ehUm = n => semPontoMilhar(n) === '1';
const feminino = n => ({ '1': 'uma', '2': 'duas', '21': 'vinte e uma', '22': 'vinte e duas' })[String(parseInt(n, 10))] || String(parseInt(n, 10));

function dinheiro(inteiro, centavos, singular, plural) {
  const n = semPontoMilhar(inteiro);
  let t = n + ' ' + (n === '1' ? singular : (/000000$/.test(n) ? 'de ' : '') + plural);
  if (centavos && centavos !== '00') t += ' e ' + parseInt(centavos, 10) + (centavos === '01' ? ' centavo' : ' centavos');
  return t;
}

function soletrarSeNecessario(sigla) {
  if (sigla.length < 2 || sigla.length > 6) return sigla;
  if (/^[IVXLCDM]+$/.test(sigla)) return sigla; // algarismo romano (Luís XIV, século XXI): o Piper já lê certo
  const semVogal = !/[AEIOU]/.test(sigla);
  const encontros = sigla.match(/[^AEIOU]{2,}/g) || [];
  const dificil = encontros.some(e => !ENCONTROS_OK.test(e)) || /[^AEIOU]{2}$/.test(sigla);
  return (semVogal || dificil) ? [...sigla].map(l => NOME_LETRA[l] || l).join(' ') : sigla;
}

function paraFala(t) {
  return t
    // Dinheiro: R$ 1.234,56 → 1234 reais e 56 centavos
    .replace(/R\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g, (m, i, c) => dinheiro(i, c, 'real', 'reais'))
    .replace(/US\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g, (m, i, c) => dinheiro(i, c, 'dólar', 'dólares'))
    .replace(/€\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g, (m, i, c) => dinheiro(i, c, 'euro', 'euros'))
    // Telefone: (47) 99999-0000 → dígito por dígito
    .replace(/(?:\((\d{2})\)\s?)?\b(9\d{4}|[2-9]\d{3})-(\d{4})\b/g, (m, ddd, a, b) =>
      (m.startsWith('(') || a.length === 5) ? [ddd, a, b].filter(Boolean).map(g => [...g].map(d => NOME_DIGITO[d]).join(' ')).join(', ') : m)
    // Intervalo de anos: 2001-2005 → 2001 a 2005 (senão o hífen vira "menos")
    .replace(/\b(1\d{3}|20\d{2})\s?[-–]\s?(1\d{3}|20\d{2})\b/g, '$1 a $2')
    // Data: 15/03/2027 → 15 de março de 2027 (dia 1 = primeiro)
    .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g, (m, d, mes, ano) => {
      const nd = parseInt(d, 10), nm = parseInt(mes, 10);
      if (nd < 1 || nd > 31 || nm < 1 || nm > 12) return m;
      return (nd === 1 ? 'primeiro' : nd) + ' de ' + MESES[nm - 1] + (ano ? ' de ' + ano : '');
    })
    // Hora: 14h30 → 14 horas e 30 minutos; 1h → uma hora
    .replace(/\b(\d{1,2})\s?h(?:(\d{2})(?:min)?)?\b/g, (m, h, min) => {
      const nh = parseInt(h, 10);
      if (nh > 24) return m;
      let r = feminino(h) + (nh === 1 ? ' hora' : ' horas');
      if (min && min !== '00') r += ' e ' + parseInt(min, 10) + (min === '01' ? ' minuto' : ' minutos');
      return r;
    })
    // Unidades depois de número
    .replace(/(\d+(?:[.,]\d+)?)\s?°\s?C\b/g, (m, n) => n + (ehUm(n) ? ' grau Celsius' : ' graus Celsius'))
    .replace(/(\d+(?:[.,]\d+)?)\s?km\/h\b/g, (m, n) => n + (ehUm(n) ? ' quilômetro por hora' : ' quilômetros por hora'))
    .replace(/(\d+(?:[.,]\d+)?)\s?(kg|km|cm|mm|ml|g|m|l|L)\b/g, (m, n, u) => {
      const nomes = { kg: ['quilo', 'quilos'], km: ['quilômetro', 'quilômetros'], cm: ['centímetro', 'centímetros'], mm: ['milímetro', 'milímetros'],
        ml: ['mililitro', 'mililitros'], g: ['grama', 'gramas'], m: ['metro', 'metros'], l: ['litro', 'litros'], L: ['litro', 'litros'] };
      return n + ' ' + nomes[u][ehUm(n) ? 0 : 1];
    })
    // Abreviações: Sra. → senhora, Av. → avenida
    .replace(/(^|[\s(])([A-Za-zÀ-ú]{2,5})\.(?=\s)/g, (m, antes, ab) => ABREV_FALA[ab.toLowerCase()] ? antes + ABREV_FALA[ab.toLowerCase()] : m)
    // Siglas impronunciáveis: IBGE → i bê gê é
    .replace(/\b[A-Z]{2,6}\b/g, soletrarSeNecessario);
}

function gerarPiper(i) {
  if (!preparadasPiper.has(i)) {
    const texto = paraFala(frases[i].texto);
    const promessa = carregarPiper().then(m => m.predict({ text: texto, voiceId: PIPER_VOZ }, progressoPiper));
    promessa.catch(() => {}); // o erro é tratado por quem espera a frase
    preparadasPiper.set(i, promessa);
  }
  return preparadasPiper.get(i);
}

function pararPiper() {
  rodadaPiper++;
  preparadasPiper.clear();
  if (audioPiper) { audioPiper.pause(); URL.revokeObjectURL(audioPiper.src); audioPiper = null; }
}

// Registro da última vez que a voz neural falhou (fica neste aparelho, para descobrir o motivo)
function mostrarFalhaVoz() {
  let f = null;
  try { f = JSON.parse(ler('piper:ultimaFalha') || 'null'); } catch (e) {}
  el('linhaFalhaVoz').hidden = !f;
  if (!f) return;
  const quando = new Date(f.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  el('textoFalhaVoz').textContent = `⚠️ A voz neural falhou em ${quando}, na frase ${f.frase + 1} ("${f.trecho}"). Motivo: ${f.motivo}. O app trocou para ${f.trocouPara}.`;
}
function registrarFalhaVoz(i, motivo, trocouPara) {
  const trecho = (frases[i]?.texto || '').slice(0, 60) + ((frases[i]?.texto || '').length > 60 ? '…' : '');
  salvar('piper:ultimaFalha', JSON.stringify({ quando: Date.now(), frase: i, trecho, motivo, trocouPara, livro: livro?.nome || '' }));
  mostrarFalhaVoz();
  el('avisoVozTexto').textContent = `A voz neural falhou na frase ${i + 1} (${motivo}). Continuando com ${trocouPara}. Detalhes nos Ajustes.`;
  el('avisoVoz').hidden = false;
}
el('btnAvisoVozOk').onclick = () => { el('avisoVoz').hidden = true; };
el('btnLimparFalhaVoz').onclick = () => { apagar('piper:ultimaFalha'); mostrarFalhaVoz(); };

// Se o Piper falhar (aparelho sem suporte, sem internet no 1º download...), volta para a voz do navegador
function piperFalhou(i, erro) {
  pararPiper();
  const motivo = String(erro?.message || erro || 'erro desconhecido').slice(0, 120);
  const reserva = vozes[0];
  if (!reserva || !tocando) {
    registrarFalhaVoz(i, motivo, 'nenhuma (leitura parada)');
    el('status').textContent = 'A voz neural não funcionou neste aparelho. Escolha outra voz nos Ajustes.';
    pararLeitura();
    return;
  }
  el('vozes').value = reserva.name; // não salva: na próxima vez tenta o Piper de novo
  registrarFalhaVoz(i, motivo, reserva.name);
  el('status').textContent = 'A voz neural não funcionou aqui (' + motivo + '); usando ' + reserva.name + '.';
  lerFrase(i);
}

async function falarPiper(i) {
  const rodada = rodadaPiper;
  if (!piperPronto) el('status').textContent = 'Preparando a voz neural…';
  let wav;
  try { wav = await gerarPiper(i); }
  catch (e) { if (rodada === rodadaPiper) piperFalhou(i, e); return; }
  if (rodada !== rodadaPiper || !tocando || atual !== i) return;
  if (!piperPronto) { piperPronto = true; el('status').textContent = ''; }
  preparadasPiper.delete(i);
  if (i + 1 < frases.length) gerarPiper(i + 1); // prepara a próxima enquanto esta toca

  const audio = new Audio(URL.createObjectURL(wav));
  audio.playbackRate = parseFloat(el('velocidade').value) || 1;
  audioPiper = audio;
  audio.onended = () => {
    URL.revokeObjectURL(audio.src);
    if (audioPiper === audio) audioPiper = null;
    if (rodada === rodadaPiper && tocando && atual === i) lerFrase(i + 1);
  };
  audio.onerror = () => { if (rodada === rodadaPiper) piperFalhou(i, 'não consegui tocar o áudio'); };
  audio.play().catch(e => {
    if (rodada !== rodadaPiper) return;
    if (e?.name === 'NotAllowedError') { el('status').textContent = 'Toque em ▶ para continuar.'; pararLeitura(); }
    else piperFalhou(i, e);
  });
}

// ---------- Tela desligada e tela de bloqueio ----------
// Enquanto a voz neural lê, um áudio quase inaudível fica tocando em volta. Ele
// cobre o silêncio entre as frases (para o Android não congelar a página) e
// faz o sistema mostrar os controles de mídia na tela de bloqueio.
let mantenedor = null;        // <audio> em loop
let pausandoMantenedor = false;

function audioQuaseMudo() {
  // WAV de 10 s, 8 kHz, com um ruído de ±1 em 32768 (inaudível, mas não é silêncio puro)
  const taxa = 8000, n = taxa * 10, dados = new DataView(new ArrayBuffer(44 + n * 2));
  const txt = (o, t) => [...t].forEach((c, k) => dados.setUint8(o + k, c.charCodeAt(0)));
  txt(0, 'RIFF'); dados.setUint32(4, 36 + n * 2, true); txt(8, 'WAVEfmt ');
  dados.setUint32(16, 16, true); dados.setUint16(20, 1, true); dados.setUint16(22, 1, true);
  dados.setUint32(24, taxa, true); dados.setUint32(28, taxa * 2, true);
  dados.setUint16(32, 2, true); dados.setUint16(34, 16, true); txt(36, 'data'); dados.setUint32(40, n * 2, true);
  for (let k = 0; k < n; k++) dados.setInt16(44 + k * 2, Math.random() < 0.5 ? -1 : 1, true);
  return URL.createObjectURL(new Blob([dados], { type: 'audio/wav' }));
}

function manterVivo(ligar) {
  if (ligar) {
    if (!mantenedor) {
      mantenedor = new Audio(audioQuaseMudo());
      mantenedor.loop = true;
      // Pausado pelo sistema (ligação, outro app tocando, fone desconectado): pausa a leitura também
      mantenedor.addEventListener('pause', () => {
        if (pausandoMantenedor) { pausandoMantenedor = false; return; } // fomos nós que pausamos
        if (tocando) pararLeitura();
      });
    }
    if (mantenedor.paused) mantenedor.play().catch(() => {});
  } else if (mantenedor && !mantenedor.paused) {
    pausandoMantenedor = true; mantenedor.pause(); // o evento 'pause' chega depois e zera a marca
  }
}

let tituloMidia = '';
function atualizarMidia(i) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.playbackState = tocando ? 'playing' : 'paused';
  if (!livro || !frases.length || !window.MediaMetadata) return;
  const cap = capitulos[capituloDe(i)]?.titulo || '';
  const titulo = livro.nome + '|' + cap;
  if (titulo === tituloMidia) return; // só troca quando muda o capítulo (evita a notificação piscar)
  tituloMidia = titulo;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: cap || livro.nome, artist: livro.nome, album: 'Leitor de Livro',
    artwork: [{ src: 'icone-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icone-512.png', sizes: '512x512', type: 'image/png' }]
  });
}

if ('mediaSession' in navigator) {
  const acao = (nome, fn) => { try { navigator.mediaSession.setActionHandler(nome, fn); } catch (e) {} };
  acao('play', () => { if (!tocando) tocar(); });
  acao('pause', () => { if (tocando) pararLeitura(); });
  acao('stop', () => { if (tocando) pararLeitura(); });
  acao('nexttrack', () => irPara(atual + 1));
  acao('previoustrack', () => irPara(atual - 1));
  acao('seekforward', () => irPara(atual + 5));
  acao('seekbackward', () => irPara(atual - 5));
}

function lerFrase(i) {
  if (i >= frases.length) {
    pararLeitura();
    livroTerminou = true;
    el('status').textContent = 'Fim do livro. Aperte ▶ para ouvir de novo desde o começo.';
    return;
  }

  if (timerFim && Date.now() >= timerFim) { dormir(); return; }
  if (timerCapitulo && i > atual && capitulos.some(c => c.inicio === i && c.inicio > 0)) {
    atual = i; marcar(i, true); guardarPosicao(true); dormir(); return;
  }

  atual = i;
  marcarAlterada();
  marcar(i, true);
  guardarPosicao();

  atualizarMidia(i);
  if (usandoPiper()) { manterVivo(true); falarPiper(i); return; }
  manterVivo(false);

  const fala = new SpeechSynthesisUtterance(frases[i].texto);
  const voz = vozEscolhida();
  if (voz) { fala.voice = voz; fala.lang = voz.lang; } else { fala.lang = 'pt-BR'; }
  fala.rate = parseFloat(el('velocidade').value);

  fala.onend = () => { if (tocando && atual === i) lerFrase(i + 1); };
  fala.onerror = e => {
    if (e.error === 'interrupted' || e.error === 'canceled') return;
    // Voz da internet falhou (sem conexão, serviço fora): troca para uma voz do aparelho
    const atualVoz = vozEscolhida();
    const reserva = vozes.find(v => v.localService && v.lang.toLowerCase().startsWith('pt'));
    if (atualVoz && !atualVoz.localService && reserva && tocando && atual === i) {
      el('vozes').value = reserva.name;
      el('status').textContent = 'A voz da internet falhou; usando a voz do aparelho (' + reserva.name + ').';
      lerFrase(i);
      return;
    }
    el('status').textContent = 'A voz parou com um erro (' + e.error + '). Aperte ▶ para tentar de novo.';
    pararLeitura();
  };
  sintese.speak(fala);
}

async function tocar() {
  if (!frases.length) { el('status').textContent = 'Abra um livro primeiro: toque em 📚 ou 📂 Abrir.'; return; }
  if (!sintese) { el('status').textContent = 'Este navegador não tem leitura em voz alta. Tente o Chrome.'; return; }
  if (livroTerminou) { // terminou: recomeça do início
    livroTerminou = false;
    atual = 0; marcarAlterada(); guardarPosicao();
    el('status').textContent = 'Recomeçando do início.';
  }
  tocando = true;
  el('tocar').textContent = '⏸';
  el('tocar').setAttribute('aria-label', 'Pausar');
  sintese.cancel();
  pararPiper();
  if (usandoPiper()) manterVivo(true);
  lerFrase(atual);
  try { if ('wakeLock' in navigator) travaTela = await navigator.wakeLock.request('screen'); } catch (e) {}
}

function pararLeitura() {
  const estava = tocando;
  tocando = false;
  el('tocar').textContent = '▶';
  el('tocar').setAttribute('aria-label', 'Tocar');
  if (sintese) sintese.cancel();
  pararPiper();
  manterVivo(false);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  if (travaTela) { travaTela.release().catch(() => {}); travaTela = null; }
  if (estava) guardarPosicao(true);
}

function irPara(i) {
  if (!frases.length) return;
  i = Math.max(0, Math.min(frases.length - 1, i));
  livroTerminou = false;
  const estava = tocando;
  if (sintese) sintese.cancel();
  pararPiper();
  atual = i;
  marcarAlterada();
  guardarPosicao();
  if (estava) { tocando = true; lerFrase(i); } else { marcar(i, true); }
}

// =====================================================================
// TIMER PARA DORMIR
// =====================================================================
function iniciarTimer(valor) {
  cancelarTimer(false);
  if (valor === 'capitulo') timerCapitulo = true;
  else if (parseInt(valor, 10) > 0) timerFim = Date.now() + parseInt(valor, 10) * 60000;
  atualizarInfo();
}
function cancelarTimer(resetarSelect = true) {
  timerFim = 0;
  timerCapitulo = false;
  if (resetarSelect) el('timer').value = '0';
  atualizarInfo();
}
function dormir() {
  pararLeitura();
  cancelarTimer();
  el('status').textContent = 'Timer encerrado. Boa noite! 🌙';
}
setInterval(() => { if (timerFim) atualizarInfo(); }, 20000);

// =====================================================================
// DESTAQUE, PROGRESSO E TEMPO RESTANTE
// =====================================================================
function capituloDe(i) {
  let c = 0;
  for (let k = 0; k < capitulos.length; k++) if (capitulos[k].inicio <= i) c = k;
  return c;
}

function formatarTempo(min) {
  if (min < 1) return '< 1 min';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return '~' + (h ? h + ' h ' + String(m).padStart(2, '0') + ' min' : m + ' min');
}

function atualizarInfo() {
  if (!frases.length) { el('capAtual').textContent = '—'; el('restante').textContent = ''; return; }
  const c = capituloDe(atual);
  const fimCap = c + 1 < capitulos.length ? capitulos[c + 1].inicio : frases.length;
  const vel = parseFloat(el('velocidade').value) || 1;
  const minCap = (acumulado[fimCap] - acumulado[atual]) / (PALAVRAS_POR_MINUTO * vel);
  const minLivro = (acumulado[frases.length] - acumulado[atual]) / (PALAVRAS_POR_MINUTO * vel);
  const pct = frases.length > 1 ? Math.round((atual / (frases.length - 1)) * 100) : 0;

  el('capAtual').textContent = capitulos[c].titulo + ' · ' + pct + '%';
  let texto = 'capítulo ' + formatarTempo(minCap) + ' · livro ' + formatarTempo(minLivro);
  if (timerFim) texto = '⏾ ' + formatarTempo(Math.max(0, (timerFim - Date.now()) / 60000)).replace('~', '') + ' · ' + texto;
  else if (timerCapitulo) texto = '⏾ fim do capítulo · ' + texto;
  el('restante').textContent = texto;
}

function marcar(i, rolar) {
  document.querySelectorAll('.frase.atual').forEach(s => s.classList.remove('atual'));
  const f = frases[i];
  if (!f) return;
  f.span.classList.add('atual');
  if (rolar) {
    const suave = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    f.span.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'center' });
  }
  el('progresso').value = i;
  el('capitulos').value = capituloDe(i);
  atualizarInfo();
}

// =====================================================================
// VOZES DO APARELHO
// =====================================================================
// Quanto maior, mais natural costuma soar: vozes neurais "Natural"/"Online" (Edge),
// depois as do Google (Chrome/Android), depois outras vozes da internet, e por
// último as vozes antigas do sistema (ex.: Microsoft Daniel/Maria), que soam robóticas.
function notaVoz(v) {
  if (/natural|neural|wavenet|premium|enhanced|aprimorad/i.test(v.name)) return 4;
  if (/online/i.test(v.name)) return 3;
  if (/google/i.test(v.name)) return 2;
  if (!v.localService) return 1;
  return 0;
}

function carregarVozes() {
  if (!sintese) return;
  const todas = sintese.getVoices();
  if (!todas.length) return;
  const pt = todas.filter(v => v.lang.toLowerCase().startsWith('pt'));
  // Português do Brasil primeiro; dentro dele, as vozes mais naturais primeiro
  const ordenar = lista => [...lista].sort((a, b) => notaVoz(b) - notaVoz(a));
  vozes = [
    ...ordenar(pt.filter(v => /br/i.test(v.lang))),
    ...ordenar(pt.filter(v => !/br/i.test(v.lang))),
    ...todas.filter(v => !v.lang.toLowerCase().startsWith('pt'))
  ];
  const sel = el('vozes');
  // Uma vez só: se a voz salva é uma das antigas/robóticas e existe uma melhor, troca
  if (!ler('voz:revisada')) {
    const antiga = vozes.find(v => v.name === ler('voz'));
    if (antiga && notaVoz(antiga) === 0 && vozes.length && notaVoz(vozes[0]) >= 2) apagar('voz');
    salvar('voz:revisada', '1');
  }
  const salva = ler('voz');
  sel.innerHTML = '';
  if (typeof WebAssembly === 'object') {
    const o = document.createElement('option');
    o.value = PIPER;
    o.textContent = '🧠 Voz neural Piper (baixa ~90 MB na 1ª vez)';
    sel.appendChild(o);
  }
  for (const v of vozes) {
    const o = document.createElement('option');
    o.value = v.name;
    o.textContent = (notaVoz(v) >= 2 ? '★ ' : '') + v.name + ' (' + v.lang + ')';
    sel.appendChild(o);
  }
  // Sem escolha salva, fica a melhor voz do navegador (o Piper é só por escolha, por causa do download)
  if (salva === PIPER && sel.querySelector('option[value="' + PIPER + '"]')) sel.value = PIPER;
  else if (salva && vozes.some(v => v.name === salva)) sel.value = salva;
  else if (vozes.length) sel.value = vozes[0].name;
  if (!pt.length) el('status').textContent = 'Nenhuma voz em português instalada. Instale uma nas configurações de voz do aparelho.';
}

// =====================================================================
// BIBLIOTECA — TELA
// =====================================================================
function criar(tag, props = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  }
  n.append(...filhos.filter(Boolean));
  return n;
}

// Botão que pede um segundo toque antes de agir (sem janela do navegador)
function botaoConfirmar(rotulo, rotuloConfirmar, acao, aria) {
  const b = criar('button', { class: 'excluir', text: rotulo, 'aria-label': aria || rotulo });
  b.onclick = async () => {
    if (!b.classList.contains('confirmar')) {
      b.classList.add('confirmar'); b.textContent = rotuloConfirmar;
      setTimeout(() => { b.classList.remove('confirmar'); b.textContent = rotulo; }, 4000);
      return;
    }
    b.disabled = true;
    try { await acao(); } catch (e) { el('status').textContent = e.message; b.disabled = false; }
  };
  return b;
}

function itemLivro({ titulo, detalhe, pct, selos = [], aoAbrir, acoes = [] }) {
  const abrir = criar('button', { class: 'abrir-livro', onclick: aoAbrir },
    criar('b', { text: titulo }, ...selos.map(s => criar('span', { class: 'selo', text: s }))),
    criar('small', { text: detalhe }));
  if (pct !== undefined) {
    const barra = criar('span', { class: 'barrinha' }, criar('i'));
    barra.firstChild.style.width = pct + '%';
    abrir.append(barra);
  }
  return criar('li', {}, abrir, acoes.length ? criar('div', { class: 'acoes-livro' }, ...acoes) : null);
}

function mensagemLista(texto, botao) {
  const lista = el('listaLivros');
  lista.innerHTML = '';
  lista.append(criar('li', { class: 'lista-vazia' }, criar('span', { text: texto }), botao ? criar('br') : null, botao));
}

async function mostrarBiblioteca(aba) {
  if (aba) abaAtual = aba;
  const temNuvem = nuvem.configurada();
  el('abas').hidden = !temNuvem;
  if (!temNuvem) abaAtual = 'aparelho';
  el('abaPedidos').hidden = !nuvem.ehAdmin();
  if (abaAtual === 'pedidos' && !nuvem.ehAdmin()) abaAtual = 'publicados';
  for (const b of el('abas').querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', String(b.dataset.aba === abaAtual));
  if (!el('biblioteca').open) el('biblioteca').showModal();

  const acoes = el('acoesBiblioteca');
  acoes.innerHTML = '';
  mensagemLista('Carregando…');

  try {
    if (abaAtual === 'publicados') await listarPublicados(acoes);
    else if (abaAtual === 'meus') await listarMeus(acoes);
    else if (abaAtual === 'pedidos') await listarPedidosAdmin();
    else await listarAparelho();
  } catch (e) {
    mensagemLista(e.message || 'Não foi possível carregar.');
  }
}

async function copiasNuvem() {
  const todos = await bdTodos().catch(() => []);
  return new Map(todos.filter(r => r.origem === 'nuvem').map(r => [r.nuvemId, r]));
}

function pctDe(reg) {
  return reg?.total > 1 ? Math.round(((reg.posicao || 0) / (reg.total - 1)) * 100) : 0;
}

async function listarPublicados(acoes) {
  if (nuvem.ehPublicador()) acoes.append(criar('button', { class: 'primario', text: '➕ Publicar livro', onclick: publicarLivro }));
  const [livros, copias] = await Promise.all([nuvem.livrosPublicados(), copiasNuvem()]);
  const lista = el('listaLivros');
  lista.innerHTML = '';
  if (!livros.length) return mensagemLista(nuvem.ehPublicador() ? 'Nenhum livro publicado ainda. Toque em ➕ Publicar livro.' : 'Nenhum livro publicado ainda.');
  for (const l of livros) {
    const copia = copias.get(l.id);
    const selos = [];
    if (!copia) selos.push('Novo');
    else if (copia.versao < l.version) selos.push('Atualizado');
    if (livro.nuvemId === l.id) selos.push('aberto');
    lista.append(itemLivro({
      titulo: l.title,
      detalhe: (l.author ? l.author + ' · ' : '') + (copia ? pctDe(copia) + '% lido' : 'não começado'),
      pct: copia ? pctDe(copia) : undefined,
      selos,
      aoAbrir: () => { el('biblioteca').close(); abrirNuvem(l.id); }
    }));
  }
}

async function listarMeus(acoes) {
  if (!nuvem.usuarioAtual()) {
    return mensagemLista('Entre na sua conta para guardar livros na nuvem e continuar de onde parou em qualquer aparelho.',
      criar('button', { class: 'primario', text: 'Entrar ou criar conta', onclick: () => { el('biblioteca').close(); abrirConta(); } }));
  }
  acoes.append(criar('button', { class: 'primario', text: '➕ Enviar livro', onclick: () => el('arquivo').click() }));
  const [livros, copias] = await Promise.all([nuvem.meusLivros(), copiasNuvem()]);
  const lista = el('listaLivros');
  lista.innerHTML = '';
  if (!livros.length) return mensagemLista('Você ainda não enviou livros. Toque em ➕ Enviar livro.');

  for (const l of livros) {
    const copia = copias.get(l.id);
    const botoes = [];

    // Trocar o texto (ex.: capítulos novos). Os leitores recebem a versão nova.
    botoes.push(criar('button', { text: '⟳ Atualizar texto', onclick: () => escolherArquivoPara(l) }));

    if (nuvem.ehPublicador()) {
      botoes.push(criar('button', {
        text: l.is_public ? 'Tirar do ar' : (nuvem.ehAdmin() ? 'Publicar' : 'Enviar para análise'),
        onclick: async () => {
          try { await nuvem.alterarLivro(l.id, { is_public: !l.is_public }); mostrarBiblioteca(); }
          catch (e) { el('status').textContent = e.message; }
        }
      }));
    }
    botoes.push(botaoConfirmar('🗑', 'Excluir?', async () => {
      await nuvem.excluirLivro(l);
      await bdExcluir('nuvem:' + l.id).catch(() => {});
      if (livro.nuvemId === l.id) apagar('livro:ultimo');
      mostrarBiblioteca();
    }, 'Excluir ' + l.title));

    const selos = [];
    if (l.is_public) selos.push(l.approved ? 'Publicado' : 'Em análise');
    if (livro.nuvemId === l.id) selos.push('aberto');
    lista.append(itemLivro({
      titulo: l.title,
      detalhe: 'versão ' + l.version + ' · ' + new Date(l.updated_at).toLocaleDateString('pt-BR') + (copia ? ' · ' + pctDe(copia) + '% lido' : ''),
      pct: copia ? pctDe(copia) : undefined,
      selos,
      aoAbrir: () => { el('biblioteca').close(); abrirNuvem(l.id); },
      acoes: botoes
    }));
  }
}

async function listarPedidosAdmin() {
  const [emAnalise, pedidos] = await Promise.all([nuvem.livrosEmAnalise(), nuvem.listarPedidos()]);
  const lista = el('listaLivros');
  lista.innerHTML = '';
  const secao = t => lista.append(criar('li', { class: 'secao-titulo', text: t }));
  const agir = fn => async () => {
    try { await fn(); await nuvem.atualizarPerfil(); mostrarBiblioteca(); }
    catch (e) { el('status').textContent = e.message; }
  };
  const data = d => new Date(d).toLocaleDateString('pt-BR');

  secao('Livros esperando aprovação (' + emAnalise.length + ')');
  if (!emAnalise.length) lista.append(criar('li', { class: 'lista-vazia', text: 'Nenhum livro esperando.' }));
  for (const l of emAnalise) {
    lista.append(itemLivro({
      titulo: l.title,
      detalhe: (l.author ? l.author + ' · ' : '') + 'versão ' + l.version + ' · enviado em ' + data(l.updated_at) + ' · toque para ler',
      selos: ['Em análise'],
      aoAbrir: () => { el('biblioteca').close(); abrirNuvem(l.id); },
      acoes: [
        criar('button', { class: 'primario', text: 'Aprovar', onclick: agir(() => nuvem.revisarLivro(l.id, true)) }),
        botaoConfirmar('Recusar', 'Recusar?', agir(() => nuvem.revisarLivro(l.id, false)), 'Recusar ' + l.title)
      ]
    }));
  }

  const pendentes = pedidos.filter(p => p.status === 'pendente');
  const aprovados = pedidos.filter(p => p.status === 'aprovado');
  secao('Pedidos para virar publicador (' + pendentes.length + ')');
  if (!pendentes.length) lista.append(criar('li', { class: 'lista-vazia', text: 'Nenhum pedido novo.' }));
  for (const p of pendentes) {
    lista.append(criar('li', {},
      criar('div', { class: 'abrir-livro' },
        criar('b', { text: p.email || 'sem e-mail' }),
        criar('small', { text: 'pediu em ' + data(p.created_at) }),
        criar('span', { class: 'mensagem-pedido', text: p.message })),
      criar('div', { class: 'acoes-livro' },
        criar('button', { class: 'primario', text: 'Aprovar', onclick: agir(() => nuvem.decidirPedido(p.id, true)) }),
        botaoConfirmar('Recusar', 'Recusar?', agir(() => nuvem.decidirPedido(p.id, false)), 'Recusar pedido de ' + (p.email || '')))));
  }

  if (aprovados.length) {
    secao('Publicadores aprovados');
    const vistos = new Set();
    for (const p of aprovados) {
      if (vistos.has(p.user_id)) continue;
      vistos.add(p.user_id);
      lista.append(criar('li', {},
        criar('div', { class: 'abrir-livro' }, criar('b', { text: p.email || 'sem e-mail' }), criar('small', { text: 'aprovado em ' + data(p.decided_at) })),
        criar('div', { class: 'acoes-livro' },
          botaoConfirmar('Remover acesso', 'Remover?', agir(() => nuvem.removerPublicador(p.user_id)), 'Remover publicador ' + (p.email || '')))));
    }
  }
}

async function listarAparelho() {
  let regs = [];
  try { regs = (await bdTodos()).filter(r => r.origem !== 'nuvem'); }
  catch (e) { return mensagemLista('A biblioteca não está disponível neste navegador.'); }
  regs.sort((a, b) => (b.aberto || 0) - (a.aberto || 0));
  const lista = el('listaLivros');
  lista.innerHTML = '';
  if (!regs.length) return mensagemLista('Nenhum livro salvo só neste aparelho. Toque em 📂 Abrir para adicionar.');

  for (const r of regs) {
    const botoes = [];
    if (nuvem.usuarioAtual()) {
      botoes.push(criar('button', { text: '☁ Enviar', onclick: () => { el('biblioteca').close(); abrirFormularioEnvio(r.texto, r.nome, r.id); } }));
    }
    botoes.push(botaoConfirmar('🗑', 'Excluir?', async () => {
      await bdExcluir(r.id);
      if (livro.id === r.id) apagar('livro:ultimo');
      mostrarBiblioteca();
    }, 'Excluir ' + r.nome));
    lista.append(itemLivro({
      titulo: r.nome,
      detalhe: pctDe(r) + '% lido · ' + (r.aberto ? new Date(r.aberto).toLocaleDateString('pt-BR') : ''),
      pct: pctDe(r),
      selos: livro.id === r.id ? ['aberto'] : [],
      aoAbrir: () => { el('biblioteca').close(); abrirRegistroLocal(r.id); },
      acoes: botoes
    }));
  }
}

// =====================================================================
// ENVIAR E ATUALIZAR LIVROS
// =====================================================================
let livroParaAtualizar = null;
let publicarPendente = false; // veio do botão "Publicar livro": já marca a opção

function lerArquivo(arq) {
  return new Promise((resolve, reject) => {
    if (!/\.(txt|md|markdown)$/i.test(arq.name)) return reject(new Error('Use um arquivo .txt ou .md.'));
    if (arq.size > nuvem.TAMANHO_MAXIMO) return reject(new Error('Arquivo grande demais (máximo 10 MB).'));
    const leitor = new FileReader();
    leitor.onload = () => { try { const t = String(leitor.result); validarTexto(t); resolve(t); } catch (e) { reject(e); } };
    leitor.onerror = () => reject(new Error('Não consegui ler esse arquivo.'));
    leitor.readAsText(arq, 'UTF-8');
  });
}

function publicarLivro() {
  publicarPendente = true;
  if (el('biblioteca').open) el('biblioteca').close();
  if (el('dlgConta').open) el('dlgConta').close();
  el('arquivo').click();
}

function escolherArquivoPara(meta) {
  livroParaAtualizar = meta;
  el('arquivo').click();
}

function abrirFormularioEnvio(texto, nome, idLocal = null) {
  arquivoPendente = { texto, nome, idLocal };
  el('enviarArquivo').textContent = nome + ' · ' + contarPalavras(texto).toLocaleString('pt-BR') + ' palavras';
  el('enviarTitulo').value = nome;
  el('enviarAutor').value = '';
  el('enviarDescricao').value = '';
  el('enviarPublico').checked = nuvem.ehPublicador() && publicarPendente;
  publicarPendente = false;
  el('linhaPublicar').hidden = !nuvem.ehPublicador();
  el('textoPublicar').textContent = nuvem.ehAdmin() ? 'Publicar para todos os leitores' : 'Enviar para publicação (o administrador analisa antes de aparecer)';
  atualizarRotuloEnvio();
  el('enviarErro').textContent = '';
  el('enviarOk').disabled = false;
  el('dlgEnviar').showModal();
}

el('formEnviar').addEventListener('submit', async e => {
  e.preventDefault();
  if (!arquivoPendente) return;
  const titulo = el('enviarTitulo').value.trim();
  if (!titulo) { el('enviarErro').textContent = 'Dê um título ao livro.'; return; }
  el('enviarOk').disabled = true;
  el('enviarErro').textContent = '';
  try {
    const novo = await nuvem.enviarLivro({
      titulo, autor: el('enviarAutor').value.trim(), descricao: el('enviarDescricao').value.trim(),
      publico: el('enviarPublico').checked, texto: arquivoPendente.texto
    });
    // Se veio da aba "Neste aparelho", leva junto a posição e apaga a cópia local
    if (arquivoPendente.idLocal) {
      const antigo = await bdPegar(arquivoPendente.idLocal).catch(() => null);
      if (antigo) {
        await bdSalvar({ id: 'nuvem:' + novo.id, origem: 'nuvem', nuvemId: novo.id, nome: novo.title, texto: arquivoPendente.texto,
          versao: novo.version, posicao: antigo.posicao || 0, frase: antigo.frase || '', total: antigo.total || 0, salvo: Date.now(), aberto: Date.now() });
        await bdExcluir(arquivoPendente.idLocal).catch(() => {});
      }
    }
    el('dlgEnviar').close();
    arquivoPendente = null;
    await abrirNuvem(novo.id);
    el('status').textContent = !novo.is_public ? 'Livro salvo na sua conta.'
      : novo.approved ? 'Livro publicado para todos os leitores.'
      : 'Livro enviado para análise. Ele aparece em Publicados depois que o administrador aprovar.';
  } catch (err) {
    el('enviarErro').textContent = err.message;
    el('enviarOk').disabled = false;
  }
});

function atualizarRotuloEnvio() {
  const publicar = el('enviarPublico').checked;
  el('tituloEnviar').textContent = publicar ? 'Publicar livro' : 'Enviar livro';
  el('enviarOk').textContent = publicar ? (nuvem.ehAdmin() ? 'Publicar' : 'Enviar para análise') : 'Enviar para a nuvem';
  el('enviarSoAparelho').hidden = publicar || Boolean(arquivoPendente?.idLocal);
}
el('enviarPublico').addEventListener('change', atualizarRotuloEnvio);

el('enviarSoAparelho').onclick = () => {
  if (!arquivoPendente) return;
  el('dlgEnviar').close();
  abrirLocal(arquivoPendente.texto, el('enviarTitulo').value.trim() || arquivoPendente.nome);
  arquivoPendente = null;
};

el('arquivo').onchange = async e => {
  const arq = e.target.files[0];
  e.target.value = '';
  if (!arq) { livroParaAtualizar = null; publicarPendente = false; return; }
  const nome = arq.name.replace(/\.(txt|md|markdown)$/i, '');
  let texto;
  try { texto = await lerArquivo(arq); }
  catch (err) { el('status').textContent = err.message; livroParaAtualizar = null; return; }

  // Atualizar o texto de um livro da nuvem
  if (livroParaAtualizar) {
    const meta = livroParaAtualizar;
    livroParaAtualizar = null;
    el('status').textContent = 'Enviando a nova versão…';
    try {
      const novo = await nuvem.atualizarTexto(meta, texto);
      if (livro.nuvemId === meta.id) await abrirNuvem(meta.id);
      if (el('biblioteca').open) mostrarBiblioteca();
      el('status').textContent = 'Texto atualizado (versão ' + novo.version + ').' + (!novo.is_public ? '' : novo.approved ? ' Os leitores vão receber a versão nova.' : ' A versão nova vai para análise antes de aparecer.');
    } catch (err) { el('status').textContent = err.message; }
    return;
  }

  if (nuvem.usuarioAtual()) abrirFormularioEnvio(texto, nome);
  else abrirLocal(texto, nome);
};

// =====================================================================
// CONTA
// =====================================================================
let modoRecuperacao = false;

async function abrirContaAtualizada() { await nuvem.atualizarPerfil(); abrirConta(); }

function abrirConta() {
  const u = nuvem.usuarioAtual();
  el('formEntrar').hidden = Boolean(u) || modoRecuperacao;
  el('formNovaSenha').hidden = !modoRecuperacao;
  el('painelLogado').hidden = !u || modoRecuperacao;
  el('contaErro').textContent = ''; el('contaOk').textContent = '';
  el('excluirErro').textContent = '';
  el('linhaConfirmaExcluir').hidden = true; el('confirmaExcluir').value = '';
  if (u) {
    el('contaQuem').textContent = u.email;
    el('seloAdmin').hidden = !nuvem.ehPublicador();
    el('seloAdmin').textContent = nuvem.ehAdmin() ? 'admin' : 'publicador';
    el('blocoAdmin').hidden = !nuvem.ehPublicador();
    el('textoBlocoAdmin').textContent = nuvem.ehAdmin()
      ? 'Escolha um arquivo .txt ou .md. Ele aparece na aba Publicados para qualquer pessoa, mesmo sem conta.'
      : 'Escolha um arquivo .txt ou .md. O administrador analisa e, depois de aprovado, ele aparece na aba Publicados.';
    el('blocoPedido').hidden = nuvem.ehPublicador();
    if (!nuvem.ehPublicador()) mostrarSituacaoPedido();
  }
  if (!el('dlgConta').open) el('dlgConta').showModal();
}

function dadosLogin() {
  const email = el('contaEmail').value.trim(), senha = el('contaSenha').value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Digite um e-mail válido.');
  if (senha.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
  return { email, senha };
}

async function comBotao(botao, fn) {
  el('contaErro').textContent = ''; el('contaOk').textContent = '';
  botao.disabled = true;
  try { await fn(); } catch (e) { el('contaErro').textContent = e.message; } finally { botao.disabled = false; }
}

el('formEntrar').addEventListener('submit', e => {
  e.preventDefault();
  comBotao(el('btnEntrar'), async () => {
    const { email, senha } = dadosLogin();
    await nuvem.entrar(email, senha);
    el('contaSenha').value = '';
    el('dlgConta').close();
  });
});

el('btnCriar').onclick = () => comBotao(el('btnCriar'), async () => {
  const { email, senha } = dadosLogin();
  const { precisaConfirmar } = await nuvem.criarConta(email, senha);
  el('contaSenha').value = '';
  if (precisaConfirmar) el('contaOk').textContent = 'Conta criada! Abra o link que enviamos para ' + email + ' para confirmar.';
  else el('dlgConta').close();
});

el('btnEsqueci').onclick = () => comBotao(el('btnEsqueci'), async () => {
  const email = el('contaEmail').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Digite seu e-mail acima primeiro.');
  await nuvem.recuperarSenha(email);
  el('contaOk').textContent = 'Se houver conta com esse e-mail, enviamos um link para criar uma senha nova.';
});

el('formNovaSenha').addEventListener('submit', async e => {
  e.preventDefault();
  const senha = el('novaSenha').value;
  el('novaSenhaErro').textContent = '';
  if (senha.length < 8) { el('novaSenhaErro').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
  try {
    await nuvem.novaSenha(senha);
    modoRecuperacao = false;
    el('novaSenha').value = '';
    el('dlgConta').close();
    el('status').textContent = 'Senha alterada.';
  } catch (err) { el('novaSenhaErro').textContent = err.message; }
});

el('btnPublicarConta').onclick = publicarLivro;

// Pedido para virar publicador
async function mostrarSituacaoPedido() {
  el('pedidoErro').textContent = '';
  let pedido = null;
  try { pedido = await nuvem.meuUltimoPedido(); } catch (e) {}
  const pendente = pedido?.status === 'pendente';
  el('linhaPedido').hidden = pendente;
  el('btnPedir').hidden = pendente;
  el('pedidoSituacao').textContent = pendente
    ? '⏳ Seu pedido foi enviado em ' + new Date(pedido.created_at).toLocaleDateString('pt-BR') + ' e está em análise.'
    : pedido?.status === 'recusado'
      ? 'Seu último pedido não foi aprovado. Se quiser, envie um novo contando mais sobre o que pretende publicar.'
      : 'Conte um pouco sobre você e o que pretende publicar. O administrador analisa e responde liberando (ou não) o acesso de publicador.';
}

el('btnPedir').onclick = async () => {
  const msg = el('pedidoMensagem').value.trim();
  if (msg.length < 10) { el('pedidoErro').textContent = 'Escreva pelo menos uma frase sobre o que quer publicar.'; return; }
  el('btnPedir').disabled = true;
  try {
    await nuvem.pedirPublicacao(msg);
    el('pedidoMensagem').value = '';
    await mostrarSituacaoPedido();
    el('status').textContent = 'Pedido enviado! Você será liberado quando o administrador aprovar.';
  } catch (e) { el('pedidoErro').textContent = e.message; }
  finally { el('btnPedir').disabled = false; }
};

el('btnSair').onclick = async () => {
  guardarPosicao(true);
  await new Promise(r => setTimeout(r, 300)); // dá tempo de salvar antes de sair
  try { await nuvem.sair(); } catch (e) {}
  await limparCopiasParticulares();
  el('dlgConta').close();
};

el('btnExcluirConta').onclick = async () => {
  if (el('linhaConfirmaExcluir').hidden) { el('linhaConfirmaExcluir').hidden = false; el('confirmaExcluir').focus(); return; }
  if (el('confirmaExcluir').value.trim().toUpperCase() !== 'EXCLUIR') {
    el('excluirErro').textContent = 'Digite EXCLUIR para confirmar.'; return;
  }
  el('btnExcluirConta').disabled = true;
  try {
    await nuvem.excluirConta();
    // Apaga as cópias dos livros da nuvem deste aparelho
    const regs = await bdTodos().catch(() => []);
    for (const r of regs) if (r.origem === 'nuvem') await bdExcluir(r.id).catch(() => {});
    if (livro.tipo === 'nuvem') apagar('livro:ultimo');
    el('dlgConta').close();
    el('status').textContent = 'Sua conta foi excluída.';
  } catch (e) {
    el('excluirErro').textContent = e.message;
  } finally { el('btnExcluirConta').disabled = false; }
};

// Ao tocar em Sair: apaga deste aparelho as cópias de livros particulares da nuvem.
// (Não é feito em qualquer evento de "saiu": o Supabase também avisa isso quando só
// falha ao renovar a sessão, e aí a pessoa perderia as cópias e a posição sem querer.)
async function limparCopiasParticulares() {
  {
    const regs = await bdTodos().catch(() => []);
    for (const r of regs) if (r.origem === 'nuvem' && !r.publico) await bdExcluir(r.id).catch(() => {});
    if (livro.tipo === 'nuvem') {
      const reg = await bdPegar(livro.id).catch(() => null);
      if (!reg) { pararLeitura(); livro = { tipo: null, id: '', nuvemId: null, nome: '' }; frases = []; apagar('livro:ultimo');
        el('livro').innerHTML = '<div class="vazio"><p>Você saiu da conta. Abra um livro pela 📚 Biblioteca.</p></div>';
        el('titulo').textContent = 'Leitor de Livro'; atualizarInfo(); }
    }
  }
}

async function aoMudarLogin(evento, usuario) {
  // Login ficou pronto com um livro da nuvem aberto e ainda não mexido:
  // confere se a nuvem tem uma posição mais recente e pula para ela
  if (usuario && livro.tipo === 'nuvem' && !posicaoAlterada && (evento === 'SIGNED_IN' || evento === 'INITIAL_SESSION')) {
    try {
      const prog = await nuvem.pegarProgresso(livro.nuvemId);
      const reg = await bdPegar(livro.id).catch(() => null);
      if (prog && Date.parse(prog.updated_at) > (reg?.salvo || 0) && prog.position !== atual) {
        mostrarPosicao(prog.position, prog.sentence, 'Continuando de onde você parou em outro aparelho.');
      }
    } catch (e) {}
  }
  el('btnConta').hidden = false;
  el('btnConta').textContent = usuario ? '👤✓' : '👤';
  el('btnConta').setAttribute('aria-label', usuario ? 'Conta: ' + usuario.email : 'Entrar');
  if (evento === 'PASSWORD_RECOVERY') { modoRecuperacao = true; abrirConta(); }
  if (el('biblioteca').open) mostrarBiblioteca();
  if (el('dlgConta').open && evento !== 'PASSWORD_RECOVERY') abrirConta();
}

// =====================================================================
// EVENTOS DA TELA
// =====================================================================
el('tocar').onclick = () => tocando ? pararLeitura() : tocar();
el('voltar').onclick = () => irPara(atual - 1);
el('avancar').onclick = () => irPara(atual + 1);
function capituloAnterior() {
  if (!frases.length) return;
  const c = capituloDe(atual);
  const alvo = (atual > capitulos[c].inicio || c === 0) ? capitulos[c].inicio : capitulos[c - 1].inicio;
  irPara(alvo);
}
function proximoCapitulo() {
  if (!frases.length) return;
  const c = capituloDe(atual);
  if (c + 1 < capitulos.length) irPara(capitulos[c + 1].inicio);
}
el('voltarCap').onclick = capituloAnterior;
el('avancarCap').onclick = proximoCapitulo;
el('capitulos').onchange = e => { const c = capitulos[e.target.value]; if (c) irPara(c.inicio); };
el('progresso').onchange = e => irPara(parseInt(e.target.value, 10));

el('livro').addEventListener('click', e => {
  const s = e.target.closest('.frase');
  if (!s) return;
  const i = parseInt(s.dataset.i, 10);
  if (tocando) irPara(i); else { livroTerminou = false; atual = i; marcarAlterada(); guardarPosicao(); marcar(i, false); tocar(); }
});

el('btnColar').onclick = async () => {
  let texto = '';
  try { texto = await navigator.clipboard.readText(); } catch (e) {}
  if (!texto) texto = prompt('Cole o texto do livro aqui:') || '';
  if (!texto.trim()) return;
  el('ajustes').classList.remove('aberto');
  el('btnAjustes').setAttribute('aria-expanded', 'false');
  const nome = 'Texto colado ' + new Date().toLocaleDateString('pt-BR');
  if (nuvem.usuarioAtual()) abrirFormularioEnvio(texto, nome);
  else abrirLocal(texto, nome);
};

el('btnAjustes').onclick = () => {
  const aberto = el('ajustes').classList.toggle('aberto');
  el('btnAjustes').setAttribute('aria-expanded', String(aberto));
};
el('btnBiblioteca').onclick = () => mostrarBiblioteca();
el('btnConta').onclick = abrirContaAtualizada;
el('fecharBiblioteca').onclick = () => el('biblioteca').close();
el('abas').addEventListener('click', e => { const b = e.target.closest('[data-aba]'); if (b) mostrarBiblioteca(b.dataset.aba); });
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-fechar]')) d.close(); });
}

el('vozes').onchange = e => {
  salvar('voz', e.target.value);
  if (e.target.value === PIPER && !piperPronto)
    el('status').textContent = 'Voz neural escolhida. Na primeira leitura ela baixa ~90 MB (melhor no Wi-Fi); depois funciona até sem internet.';
  if (tocando) irPara(atual);
};
el('velocidade').oninput = e => {
  el('velValor').textContent = parseFloat(e.target.value).toFixed(1) + '×';
  salvar('velocidade', e.target.value);
  if (audioPiper) audioPiper.playbackRate = parseFloat(e.target.value); // Piper muda na hora
  atualizarInfo();
};
el('velocidade').onchange = () => { if (tocando && !usandoPiper()) irPara(atual); };
el('timer').onchange = e => {
  iniciarTimer(e.target.value);
  el('status').textContent = e.target.value === '0' ? 'Timer desligado.' :
    e.target.value === 'capitulo' ? 'Vai parar no fim deste capítulo.' : 'Vai parar em ' + e.target.selectedOptions[0].textContent + '.';
};
el('letra').oninput = e => {
  el('letraValor').textContent = e.target.value;
  document.documentElement.style.setProperty('--font-size', e.target.value + 'px');
  salvar('letra', e.target.value);
};
el('btnTema').onclick = () => {
  const escuro = document.body.classList.toggle('escuro');
  el('btnTema').textContent = escuro ? '☀️ Modo claro' : '🌙 Modo escuro';
  salvar('tema', escuro ? 'escuro' : 'claro');
};

document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const alvo = e.target.tagName;
  if (alvo === 'INPUT' || alvo === 'SELECT' || alvo === 'TEXTAREA') return;
  if (e.key === ' ' && alvo !== 'BUTTON') { e.preventDefault(); tocando ? pararLeitura() : tocar(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? proximoCapitulo() : irPara(atual + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? capituloAnterior() : irPara(atual - 1); }
});

// Ao sair do app, grava a posição na hora (nuvem incluída)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') guardarPosicao(true);
  if (document.visibilityState === 'visible' && tocando && !travaTela) {
    try { travaTela = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
});

// =====================================================================
// INÍCIO
// =====================================================================
(async function iniciar() {
  const vel = ler('velocidade');
  if (vel) { el('velocidade').value = vel; el('velValor').textContent = parseFloat(vel).toFixed(1) + '×'; }
  const letra = ler('letra');
  if (letra) { el('letra').value = letra; el('letraValor').textContent = letra; document.documentElement.style.setProperty('--font-size', letra + 'px'); }
  if (ler('tema') === 'escuro') { document.body.classList.add('escuro'); el('btnTema').textContent = '☀️ Modo claro'; }

  if (sintese) { carregarVozes(); sintese.onvoiceschanged = carregarVozes; }
  else el('status').textContent = 'Este navegador não tem leitura em voz alta. Tente o Chrome.';

  // Livro da primeira versão do app (localStorage) vai para a biblioteca do aparelho
  const antigo = ler('livro:texto');
  if (antigo) {
    const nome = ler('livro:nome') || 'Livro';
    const id = gerarId(nome, antigo);
    const chaves = Object.keys(localStorage).filter(k => k.startsWith('pos:' + nome + ':'));
    const pos = chaves.length ? parseInt(ler(chaves[0]), 10) || 0 : 0;
    try {
      if (!(await bdPegar(id))) await bdSalvar({ id, nome, texto: antigo, origem: 'local', posicao: pos, aberto: Date.now() });
      apagar('livro:texto'); apagar('livro:nome'); chaves.forEach(apagar);
      salvar('livro:ultimo', id);
    } catch (e) {}
  }

  // Nuvem (se configurada). Falha de rede não impede o modo local.
  try { await nuvem.iniciar(aoMudarLogin); }
  catch (e) { console.warn('[nuvem] não iniciou', e); }

  const ultimo = ler('livro:ultimo');
  if (ultimo) { try { await abrirRegistroLocal(ultimo); } catch (e) {} }

  iniciarAtualizacoes();
})();

// =====================================================================
// ATUALIZAÇÃO DO APP
// O service worker baixa a versão nova em segundo plano e espera.
// Aqui mostramos o aviso; a troca só acontece quando a pessoa toca em "Atualizar".
// =====================================================================
let registroSW = null;
let trabalhadorNovo = null;
let atualizando = false;

async function iniciarAtualizacoes() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) {
    el('versaoApp').textContent = 'Versão ' + ((await lerNovidades())?.versao || '—');
    return;
  }
  try { registroSW = await navigator.serviceWorker.register('sw.js'); }
  catch (e) { return; }

  // Versão em uso (pergunta ao service worker que controla a página)
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.versao) el('versaoApp').textContent = 'Versão ' + e.data.versao;
  });
  navigator.serviceWorker.controller?.postMessage('VERSAO');
  if (!navigator.serviceWorker.controller) el('versaoApp').textContent = 'Versão ' + ((await lerNovidades())?.versao || '—');

  // Já tem uma versão nova esperando?
  if (registroSW.waiting && navigator.serviceWorker.controller) mostrarAviso(registroSW.waiting);
  registroSW.addEventListener('updatefound', () => {
    const novo = registroSW.installing;
    novo?.addEventListener('statechange', () => {
      if (novo.state === 'installed' && navigator.serviceWorker.controller) mostrarAviso(novo);
    });
  });

  // Quando a versão nova assume, recarrega a página (só se a pessoa pediu)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (atualizando) location.reload();
  });

  // Procura versão nova a cada 30 min e quando a pessoa volta para o app
  setInterval(() => registroSW.update().catch(() => {}), 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registroSW.update().catch(() => {});
  });
}

async function lerNovidades() {
  try {
    const r = await fetch('novidades.json?t=' + Date.now(), { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}

async function mostrarAviso(trabalhador) {
  trabalhadorNovo = trabalhador;
  const lista = el('avisoNovidades');
  lista.innerHTML = '';
  const nov = await lerNovidades();
  if (nov?.versao) el('avisoTitulo').textContent = '✨ Versão ' + nov.versao + ' disponível';
  for (const item of (nov?.itens || []).slice(0, 5)) lista.append(criar('li', { text: item }));
  lista.hidden = !lista.children.length;
  el('avisoAtualizacao').hidden = false;
}

el('btnAtualizar').onclick = () => {
  if (!trabalhadorNovo) { location.reload(); return; }
  // Guarda onde parou antes de recarregar
  pararLeitura();
  guardarPosicao(true);
  atualizando = true;
  el('btnAtualizar').disabled = true;
  el('btnAtualizar').textContent = 'Atualizando…';
  setTimeout(() => trabalhadorNovo.postMessage('ATUALIZAR'), 800);
  // Se por algum motivo a troca não acontecer, recarrega mesmo assim
  setTimeout(() => location.reload(), 4000);
};
el('btnDepois').onclick = () => { el('avisoAtualizacao').hidden = true; };

el('btnProcurarAtualizacao').onclick = async () => {
  if (!registroSW) { el('status').textContent = 'Atualização automática não disponível neste navegador.'; return; }
  el('status').textContent = 'Procurando atualização…';
  try { await registroSW.update(); } catch (e) { el('status').textContent = 'Sem internet para procurar atualização.'; return; }
  setTimeout(() => {
    if (registroSW.waiting || registroSW.installing) { el('status').textContent = 'Versão nova encontrada!'; if (registroSW.waiting) mostrarAviso(registroSW.waiting); }
    else el('status').textContent = 'Você já está na versão mais nova.';
  }, 1500);
};

// Para testes automatizados
// =====================================================================
// INSTALAR COMO APP (tela inicial do celular / computador)
// =====================================================================
let pedidoInstalar = null; // evento guardado do Chrome/Edge/Samsung para abrir a janela de instalar
const appInstalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const PASSOS_IOS = 'No iPhone/iPad: abra no Safari, toque em Compartilhar (quadrado com seta ↑) e depois em "Adicionar à Tela de Início".';
const PASSOS_MENU = 'Abra o menu ⋮ do navegador e toque em "Instalar app" ou "Adicionar à tela inicial".';

// O botão fica só nos Ajustes (sem aviso pulando na tela)
function mostrarInstalar() {
  if (appInstalado()) return;
  el('linhaInstalar').hidden = false;
}

async function instalar() {
  if (pedidoInstalar) {
    const pedido = pedidoInstalar; pedidoInstalar = null; // só pode ser usado uma vez
    pedido.prompt();
    const { outcome } = await pedido.userChoice;
    if (outcome !== 'accepted') el('dicaInstalar').textContent = 'Tudo bem. Se mudar de ideia: ' + PASSOS_MENU;
    return;
  }
  el('dicaInstalar').textContent = ehIOS ? PASSOS_IOS : PASSOS_MENU;
}

addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedidoInstalar = e; mostrarInstalar(); });
addEventListener('appinstalled', () => {
  pedidoInstalar = null;
  el('linhaInstalar').hidden = true;
  el('status').textContent = 'App instalado! Procure o ícone "Leitor" na tela inicial.';
});
el('btnInstalar').onclick = instalar;
mostrarInstalar(); // mostra o botão nos Ajustes mesmo antes do navegador oferecer
mostrarFalhaVoz();

window.__leitor = { get frases() { return frases; }, get capitulos() { return capitulos; }, get atual() { return atual; }, get livro() { return livro; }, abrirLocal, pararLeitura };
