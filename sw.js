// Service worker: guarda os arquivos do app para ele abrir mesmo sem internet.
// Só guarda arquivos do próprio site e a biblioteca do Supabase (CDN).
// Respostas da API do Supabase (livros, progresso, login) NUNCA são guardadas aqui.
const CACHE = 'leitor-v3';
const ARQUIVOS = [
  './', './index.html', './config.js', './js/app.js', './js/nuvem.js', './privacidade.html',
  './manifest.json', './icone.svg', './icone-192.png', './icone-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(chaves =>
    Promise.all(chaves.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const doSite = url.origin === self.location.origin;
  const daCdn = url.hostname === 'cdn.jsdelivr.net';
  if (!doSite && !daCdn) return; // Supabase e o resto vão direto para a rede

  // Rede primeiro (para pegar atualizações); sem internet, usa o que está guardado
  e.respondWith(
    fetch(e.request)
      .then(resp => {
        if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
        return resp;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: doSite }))
  );
});
