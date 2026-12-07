# Políticas estruturadas

Alguns controles manuais pedem um documento: o inventário de logs, a retenção dos dados pessoais, a matriz de permissões, a gestão de chaves. Antes, só uma pessoa conseguia dizer se o documento existia e se batia com o código. A política estruturada escreve esse documento num formato que o kit lê: um arquivo JSON por controle, com campos fixos, que o kit confere contra o código.

O agente pode preencher a política a partir do código. A parte humana é aprovar o PR.

## Onde e como

Um arquivo por controle em `.lastro/policies/`, com o nome do ID: `.lastro/policies/UP-004.json`.

```json
{
  "controle": "UP-004",
  "responsavel": "Time do App A",
  "atualizadaEm": "2026-11-17",
  "revisarAte": "2027-11-17",
  "conteudo": {
    "uploads": [
      {
        "arquivo": "src/upload.js",
        "tipos": ["image/png", "image/jpeg"],
        "extensoes": [".png", ".jpg"],
        "tamanhoMaxBytes": 5242880,
        "arquivoMalicioso": "o tipo é conferido pelo conteúdo; o arquivo recusado é apagado"
      }
    ]
  }
}
```

Os campos de fora são sempre os mesmos. `revisarAte` fica até 400 dias depois de `atualizadaEm`. O `conteudo` segue o modelo do controle.

## Modelos

| Controle | O que a política descreve | O que o kit confere no código |
|---|---|---|
| CORE-023 | Destinos de log (nome, tipo, retenção em dias, arquivos) | Cada arquivo citado tem chamada de log |
| CORE-040 | Regras de validação e de negócio (campo, regra, arquivo) | O campo aparece no arquivo citado |
| CORE-043 | Chaves (nome, uso, algoritmo, variável de ambiente do segredo, rotação, arquivo) | Algoritmo não é fraco (MD5, SHA-1, DES, 3DES, RC4, ECB); a variável aparece no arquivo |
| CORE-050 | Níveis de classificação e o nível de cada dado | Todo dado está num nível que existe |
| PII-001 | Dados pessoais coletados, finalidade e arquivo que recebe | O dado aparece no arquivo citado |
| PII-002 | Retenção em dias e arquivo que apaga cada dado | O arquivo tem chamada de exclusão |
| UP-004 | Cada upload: arquivo, tipos, extensões, tamanho máximo, arquivo malicioso | O arquivo trata upload; o limite `fileSize` do código não passa do tamanho da política |
| AUTH-026 | Funções (papéis), o que cada uma pode e os arquivos da autorização | Cada função aparece nos arquivos citados |
| CORE-054 | Funções caras e a defesa de cada uma (fila, assíncrono, limite de paralelismo, limite de taxa, tempo limite) | Os arquivos citados mostram a defesa declarada (biblioteca de fila, `worker_threads`, `p-limit`, limitador, `AbortController`) |
| AUTH-015 | Todos os caminhos de autenticação: tipo, rota, fatores e arquivo | A rota aparece no arquivo; toda rota de entrada que a descoberta acha no código está na política; caminho que dá acesso à conta sem o segundo fator que outro caminho pede é força diferente |
| PII-004 | O aviso de privacidade para crianças e adolescentes, os dados, a finalidade e o prazo | O começo do texto do aviso está no arquivo da tela (sem diferença de acento e espaço) |
| RT-002 | Conexões por origem, participantes por sala e mensagens por segundo | Os três números aparecem no código, e o limite por origem cabe uma sala cheia atrás do mesmo IP |

Todo caminho é relativo à raiz do repositório e precisa existir. Caminho com `..`, absoluto ou dentro de `.lastro/` é recusado. O segredo entra pelo nome da variável de ambiente, nunca pelo valor.

## O que conta

| Situação | Conta na Nota SSDLC? |
|---|---|
| Válida, coerente com o código, no prazo e com a versão atual aprovada num PR mesclado por outra pessoa (`--github`) | Sim: prova parcial, metade do peso, na parte revisada por outra pessoa, do controle sem prova |
| Válida e coerente, mas sem `--github`, com mudança fora de commit, sem PR mesclado ou aprovada só por quem abriu o PR | Não. A nota do controle diz o que falta |
| Com `LASTRO-PREENCHER`, campo fora do modelo, JSON ilegível | Não, e vira aviso |
| Não bate com o código (arquivo sem a chamada, limite maior que o da política, algoritmo fraco) | Não, e o aviso diz onde diverge |
| `revisarAte` no passado | Não, até alguém revisar, atualizar as datas e passar de novo pelo PR |

**O que não muda:** a política nunca verifica um controle por inteiro e não esconde uma falha que o código, uma sonda ou um teste mostre. Ela não vale para controle automático. A coerência com o código é uma leitura do texto: mostra que o documento e o código falam das mesmas coisas, mas não que a aplicação se comporta assim. Para fechar o controle, uma pessoa confere na prática (playbook) e registra a atestação.

A política só conta na Nota SSDLC, como a decisão de arquitetura ([ADR.md](ADR.md)). A nota geral de 0 a 10 não muda.

## Comandos

```
lastro politica                     lista as políticas, o estado de cada uma e os modelos
lastro politica novo UP-004         mostra o rascunho, com o que o código já mostra
lastro politica novo UP-004 --write grava o rascunho (nunca sobrescreve)
lastro check --github               confere a revisão no PR e dá o crédito
```

O rascunho tira do código o que dá:
- os arquivos com chamada de log (CORE-023);
- as variáveis de ambiente com nome de chave ou segredo (CORE-043);
- os arquivos de upload com o limite de tamanho (UP-004);
- os arquivos do servidor que já mostram uma defesa (CORE-054);
- todas as rotas de entrada, com um palpite do tipo (AUTH-015);
- os arquivos do servidor de tempo real (RT-002).

Código do navegador, testes e a configuração do agente e do CI ficam fora da busca. O resto fica com `LASTRO-PREENCHER`, e a política não conta enquanto o marcador estiver lá. O `lastro gaps` mostra quais controles sem prova têm modelo.

## Quem faz o quê

- **Agente:** gera o rascunho, preenche a partir do código e da conversa com o time, roda `lastro politica` até não sobrar aviso e abre o PR.
- **Pessoa:** lê a política no PR e aprova. Quem abriu o PR não conta como revisor.
- **Kit:** confere o formato, a coerência com o código, o prazo e a aprovação, sem executar nada do repositório.
