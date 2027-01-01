# Leitor de Livro

App web que abre um livro e lê em voz alta, frase por frase, com a voz em português do próprio aparelho.

**👉 [Abrir o Leitor de Livro](https://rafael26042007-max.github.io/leitor-de-livro/)**

## O que ele faz

- Abre arquivos **.txt** ou **.md**, ou texto colado.
- Lê em voz alta e **destaca a frase atual**, rolando a página sozinho.
- Reconhece capítulos: linhas com `#`/`##` ou que começam com "Capítulo", "Livro", "Parte", "Prólogo" ou "Epílogo".
- Toque em qualquer frase para ler a partir dela.
- Pular frase, pular capítulo, escolher o capítulo numa lista e tocar na barra de progresso para avançar.
- Escolha de voz e velocidade (0,5× a 2×), tamanho da letra e modo escuro.
- **Biblioteca** com vários livros (📚), cada um lembrando onde você parou, com % lido. Guarda livros grandes (IndexedDB).
- **Timer para dormir:** 15, 30, 45 ou 60 minutos, ou no fim do capítulo.
- **Tempo restante** estimado do capítulo e do livro, de acordo com a velocidade.
- Atalhos no computador: Espaço toca/pausa, ← → frase, Shift + ← → capítulo.
- Reabre o último livro sozinho.
- Mantém a tela ligada enquanto lê.
- Pode ser instalado na tela inicial do celular e abre sem internet depois da primeira vez.

## Como usar em qualquer lugar (GitHub Pages)

1. No repositório, abra **Settings → Pages**.
2. Em **Source**, escolha **Deploy from a branch**, a branch **main** e a pasta **/ (root)**. Salve.
3. Depois de 1 ou 2 minutos, o app fica em:
   [rafael26042007-max.github.io/leitor-de-livro](https://rafael26042007-max.github.io/leitor-de-livro/)

### Instalar no celular (Android/Chrome)

Abra o endereço acima no Chrome, toque nos **⋮** e escolha **Adicionar à tela inicial** (ou **Instalar app**).

## Observações

- As vozes vêm do aparelho. Se não aparecer voz em português, instale uma em
  **Configurações → Gerenciamento geral → Saída de conversão de texto em voz** (Samsung) ou nas configurações de voz do sistema.
- Com a tela desligada ou o app em segundo plano, alguns celulares pausam a leitura. Por isso o app tenta manter a tela ligada.
- Os livros ficam salvos só no navegador do aparelho. Limpar os dados do site apaga a biblioteca.
- O tempo restante é uma estimativa (cerca de 160 palavras por minuto a 1,0×); cada voz tem um ritmo diferente.
- Arquivos `.docx` ainda não são aceitos: salve o texto como `.txt` antes de abrir.
