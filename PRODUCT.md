# Produto — Leitor de Livro

## O que é
App web que lê livros em voz alta, frase por frase, com a voz do próprio aparelho.
Instalável no celular (PWA) e funciona sem internet depois de aberto.

## Para quem
- **Leitores:** qualquer pessoa, no celular (principalmente Android/Chrome) ou no computador.
- **Administrador (Rafael):** publica os próprios livros (a saga) e outros livros que tiver
  direito de distribuir, e lança atualizações (capítulos novos).

## Problemas que resolve
- Ouvir um livro longo sem audiobook gravado.
- Continuar de onde parou em qualquer aparelho.
- Receber os capítulos novos de uma história que ainda está sendo escrita.

## Funcionalidades
| Área | O que faz | Precisa de conta? |
|---|---|---|
| Leitura | Voz, velocidade, destaque da frase, capítulos, timer para dormir, tempo restante | Não |
| Neste aparelho | Abrir .txt/.md e guardar só no navegador | Não |
| Publicados | Catálogo de livros publicados pelo admin | Não (ler) |
| Meus livros | Livros particulares na nuvem, em todos os aparelhos | Sim |
| Progresso | Sincroniza a posição entre aparelhos | Sim |
| Pedir para publicar | Enviar pedido com mensagem para virar publicador | Sim |
| Pedidos (admin) | Aprovar/recusar pedidos, aprovar/recusar livros em análise, remover publicador | Só admin |
| Publicar | Tornar um livro visível para todos (de publicador passa por análise) | Admin ou publicador |
| Atualizar | Trocar o texto de um livro; leitores recebem a versão nova e continuam na mesma frase | Dono do livro |
| Conta | Criar, entrar, esqueci a senha, sair, excluir conta | — |

## Regras de negócio
- Só o administrador publica direto. Publicadores (aprovados pelo admin) publicam, mas cada livro
  passa por análise e volta para a análise quando o texto muda. Leitores nunca veem livros
  particulares de outros, e o admin só vê os que pediram publicação.
- Cada conta comum pode ter até 20 livros na nuvem; arquivos de até 10 MB, só texto (um livro de 2.000 páginas tem uns 4 MB).
- Ao atualizar um livro, a posição do leitor é reencontrada pela frase em que ele estava.
- Ao sair da conta, as cópias dos livros particulares são apagadas do aparelho.
- Excluir a conta apaga e-mail, livros enviados e progresso.

## Como saber se deu certo
- Leitores conseguem ouvir um capítulo inteiro sem travar.
- Quem troca de aparelho continua na mesma frase.
- Capítulo novo publicado aparece como "Atualizado" na biblioteca.

## Fora do escopo (por enquanto)
- .docx e .epub (converter para .txt antes).
- Comentários, avaliações, pagamentos.
- Vozes gravadas ou geradas por IA no servidor.

## Direitos autorais
Publicar só livros próprios, de domínio público ou com autorização do autor/editora.
