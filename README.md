# Leitor de Livro

App web que lê livros em voz alta, frase por frase, com a voz em português do próprio aparelho.
Com conta, seus livros e onde você parou ficam salvos em todos os seus aparelhos.

**👉 [Abrir o Leitor de Livro](https://rafael26042007-max.github.io/leitor-de-livro/)**

## O que ele faz

- **Lê em voz alta** e destaca a frase atual, rolando a página sozinho. Toque em qualquer frase
  para ler a partir dela.
- **Capítulos:** reconhece linhas com `#`/`##` ou que começam com "Capítulo", "Livro", "Parte",
  "Prólogo" ou "Epílogo". Pule frase ou capítulo, ou arraste a barra de progresso.
- **Timer para dormir** (15, 30, 45, 60 min ou fim do capítulo) e **tempo restante** estimado.
- Voz, velocidade, tamanho da letra e modo escuro.
- **Biblioteca (📚)** com três abas:
  - **Publicados:** livros publicados pelo administrador, para qualquer pessoa, mesmo sem conta.
    Mostram o selo "Novo" ou "Atualizado".
  - **Meus livros:** seus livros na nuvem (precisa de conta), em todos os aparelhos.
  - **Neste aparelho:** livros guardados só no navegador, sem conta.
- **Conta (👤):** criar conta, entrar, esqueci a senha, sair e excluir a conta.
- **Progresso sincronizado:** continue de onde parou em outro aparelho.
- **Livros atualizados:** quando o autor troca o texto (capítulos novos), os leitores recebem a
  versão nova e continuam na mesma frase.
- Instalável na tela inicial e abre sem internet (os livros já abertos ficam salvos).
- **Aviso de versão nova** do app, com a lista do que mudou e o botão Atualizar.
- Atalhos no computador: Espaço toca/pausa, ← → frase, Shift + ← → capítulo.

## Ligar a nuvem

Enquanto o `config.js` estiver vazio, o app funciona só no modo local. Para ativar login,
biblioteca na nuvem e publicação, siga o **[passo a passo do Supabase](SUPABASE.md)**.

## Publicar uma versão nova do app

O app usa a versão instalada até a pessoa tocar em **Atualizar**. Por isso, **toda mudança
no app precisa de um número de versão novo**, senão ninguém recebe a mudança:

```
python nova-versao.py 1.6.0 "O que mudou" "Outra novidade"
git add -A && git commit -m "Versão 1.6.0" && git push
```

Em até 30 minutos (ou na hora, se a pessoa voltar para o app), aparece o aviso
**"Versão 1.6.0 disponível"** com as novidades. Em **⚙️ Ajustes** dá para ver a versão em uso e
tocar em **Procurar atualização**. Livros novos ou atualizados **não** precisam disso: eles
aparecem sozinhos na biblioteca.

## Instalar no celular (Android/Chrome)

Abra o link acima no Chrome, toque em **⋮** e escolha **Adicionar à tela inicial**
(ou **Instalar app**).

## Documentação

- [PRODUCT.md](PRODUCT.md): o que o app faz, para quem e as regras.
- [ARCHITECTURE.md](ARCHITECTURE.md): como funciona por dentro, segurança e testes.
- [SUPABASE.md](SUPABASE.md): como configurar a nuvem.
- [Política de privacidade](privacidade.html).

## Observações

- As vozes vêm do aparelho. Se não aparecer voz em português, instale uma nas configurações de
  voz do sistema (Samsung: **Configurações → Gerenciamento geral → Saída de conversão de texto em voz**).
- Com a tela desligada ou o app em segundo plano, alguns celulares pausam a leitura. Por isso o
  app tenta manter a tela ligada enquanto lê.
- O tempo restante é uma estimativa (cerca de 160 palavras por minuto a 1,0×).
- Arquivos `.docx` e `.epub` ainda não são aceitos: salve o texto como `.txt` antes.
- Publique só livros seus, de domínio público ou com autorização de quem tem os direitos.
