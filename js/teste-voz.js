// Página de teste da voz Piper (teste-voz.html)
import * as tts from './vendor/vits-web.js';

const el = id => document.getElementById(id);
const VOZ = 'pt_BR-faber-medium';
let parar = false;
let audioAtual = null;

const frasesDe = t => (window.Intl && Intl.Segmenter)
  ? [...new Intl.Segmenter('pt-BR', { granularity: 'sentence' }).segment(t)].map(s => s.segment.trim()).filter(Boolean)
  : t.split(/(?<=[.!?…])\s+/).filter(Boolean);

function tocar(blob) {
  return new Promise(resolve => {
    const a = new Audio(URL.createObjectURL(blob));
    audioAtual = a;
    a.onended = a.onerror = () => { URL.revokeObjectURL(a.src); resolve(); };
    a.play().catch(resolve);
  });
}

el('btnPiper').onclick = async () => {
  parar = false;
  el('btnPiper').disabled = true;
  const saida = el('saidaPiper'), barra = el('progresso');
  const frases = frasesDe(el('texto').value);
  try {
    // Gera a próxima frase enquanto a atual toca (para não ter pausa entre frases)
    const tempos = [];
    const gerar = async (f, i) => {
      const t0 = performance.now();
      const wav = await tts.predict({ text: f, voiceId: VOZ }, p => {
        if (p.total) { barra.hidden = false; barra.value = Math.round(p.loaded / p.total * 100);
          saida.textContent = 'Baixando modelo de voz… ' + (p.loaded / 1048576).toFixed(0) + ' de ' + (p.total / 1048576).toFixed(0) + ' MB'; }
      });
      tempos[i] = ((performance.now() - t0) / 1000).toFixed(1);
      return wav;
    };
    saida.textContent = 'Preparando…';
    let proxima = gerar(frases[0], 0);
    for (let i = 0; i < frases.length && !parar; i++) {
      const wav = await proxima;
      barra.hidden = true;
      if (i + 1 < frases.length) proxima = gerar(frases[i + 1], i + 1);
      saida.textContent = `Frase ${i + 1} de ${frases.length} · levou ${tempos[i]} s para ficar pronta`;
      await tocar(wav);
    }
    saida.textContent = 'Pronto. Tempo para gerar cada frase: ' + tempos.map(t => t + ' s').join(' · ');
    window.__resultadoPiper = { ok: true, tempos };
  } catch (e) {
    saida.textContent = 'Não funcionou neste aparelho: ' + (e?.message || e);
    window.__resultadoPiper = { ok: false, erro: String(e?.message || e) };
  } finally {
    el('btnPiper').disabled = false;
    barra.hidden = true;
  }
};
el('btnParar').onclick = () => { parar = true; audioAtual?.pause(); speechSynthesis.cancel(); };

// Voz do navegador, para comparar
function carregarVozes() {
  const pt = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith('pt'));
  el('vozes').innerHTML = '';
  for (const v of pt) { const o = document.createElement('option'); o.value = v.name; o.textContent = v.name; el('vozes').appendChild(o); }
  const google = pt.find(v => /natural|online|google/i.test(v.name));
  if (google) el('vozes').value = google.name;
}
carregarVozes(); speechSynthesis.onvoiceschanged = carregarVozes;
el('btnNavegador').onclick = () => {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(el('texto').value);
  u.voice = speechSynthesis.getVoices().find(v => v.name === el('vozes').value) || null;
  u.lang = 'pt-BR';
  u.onend = () => { el('saidaNavegador').textContent = 'Pronto.'; };
  el('saidaNavegador').textContent = 'Falando com: ' + el('vozes').value;
  speechSynthesis.speak(u);
};
