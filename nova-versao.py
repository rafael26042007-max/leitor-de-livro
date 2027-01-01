#!/usr/bin/env python3
"""Prepara uma versão nova do Leitor de Livro.

Atualiza o número em sw.js e novidades.json de uma vez. Quem estiver com o
app aberto vê o aviso "Nova versão disponível" com as novidades.

Uso:
    python nova-versao.py 1.6.0 "Novidade um" "Novidade dois"

Depois: git add -A && git commit -m "Versão 1.6.0" && git push
"""
import json
import re
import sys
from datetime import date
from pathlib import Path

AQUI = Path(__file__).parent


def main():
    if len(sys.argv) < 3 or not re.fullmatch(r"\d+\.\d+\.\d+", sys.argv[1]):
        print(__doc__)
        sys.exit(1)
    versao, itens = sys.argv[1], sys.argv[2:]

    sw = AQUI / "sw.js"
    texto = sw.read_text(encoding="utf-8")
    atual = re.search(r"const VERSAO = '([^']+)';", texto).group(1)
    if tuple(map(int, versao.split("."))) <= tuple(map(int, atual.split("."))):
        print(f"A versão nova ({versao}) precisa ser maior que a atual ({atual}).")
        sys.exit(1)
    sw.write_text(texto.replace(f"const VERSAO = '{atual}';", f"const VERSAO = '{versao}';"), encoding="utf-8")

    (AQUI / "novidades.json").write_text(
        json.dumps({"versao": versao, "data": date.today().isoformat(), "itens": itens},
                   ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8")

    print(f"Versão {atual} → {versao}. Agora faça commit e push.")


if __name__ == "__main__":
    main()
