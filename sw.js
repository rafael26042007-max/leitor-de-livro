// Service worker: guarda os arquivos do app para ele abrir mesmo sem internet
// e avisa quando existe versão nova.
// Só guarda arquivos do próprio site. Respostas da API do Supabase (livros,
// progresso, login) NUNCA são guardadas aqui.
//
// AO PUBLICAR UMA VERSÃO NOVA: aumente VERSAO aqui e escreva as novidades em
// novidades.json (mesmo número). Quem estiver com o app aberto vê o aviso.
const VERSAO = '1.7.8';
const CACHE = 'leitor-' + VERSAO;
const CACHE_PIPER = 'piper-motor-1'; // mude o número se trocar os arquivos de js/vendor/piper
const ARQUIVOS = [
  './', './index.html', './config.js', './js/app.js', './js/nuvem.js', './js/vendor/supabase-2.121.0.js',
  './privacidade.html', './novidades.json', './manifest.json', './icone.svg', './icone-192.png', './icone-512.png'
];

// Instala a versão nova, mas NÃO troca sozinha: espera a pessoa tocar em "Atualizar"
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('message', e => {
  if (e.data === 'ATUALIZAR') self.skipWaiting();
  if (e.data === 'VERSAO' && e.source) e.source.postMessage({ versao: VERSAO });
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(chaves =>
    Promise.all(chaves.filter(k => k.startsWith('leitor-') && k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // Supabase e o resto vão direto para a rede

  // A lista de novidades vem sempre da internet (é ela que descreve a versão nova)
  if (url.pathname.endsWith('/novidades.json')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }

  // Motor da voz neural (~30 MB): cache próprio, fica guardado entre versões do app
  if (url.pathname.includes('/js/vendor/piper/')) {
    e.respondWith(caches.open(CACHE_PIPER).then(async cache => {
      const guardado = await cache.match(e.request, { ignoreSearch: true });
      if (guardado) return guardado;
      const resp = await fetch(e.request);
      if (resp.ok) cache.put(e.request, resp.clone());
      return resp;
    }));
    return;
  }

  // Arquivos do app: da versão instalada (o app não muda no meio do uso).
  // Se não estiverem guardados, busca na rede e guarda.
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const guardado = await cache.match(e.request, { ignoreSearch: true });
      if (guardado) return guardado;
      try {
        const resp = await fetch(e.request);
        if (resp.ok) cache.put(e.request, resp.clone());
        return resp;
      } catch (erro) {
        return (await cache.match('./index.html')) || Response.error();
      }
    })
  );
});
