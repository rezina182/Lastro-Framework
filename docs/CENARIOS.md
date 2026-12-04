# Cenários executáveis (playbook que o kit roda)

O playbook de um controle manual diz o que uma pessoa deve testar. O cenário é esse passo a passo escrito para a máquina, com as rotas da aplicação. O agente QA de SI (`lastro-qa-si`, skill `lastro-cenarios`) escreve; o motor do kit executa no staging; o revisor aprova o arquivo uma vez no PR. Daí em diante, cada rodada no staging prova o controle de novo, sem ninguém repetir o teste.

## Onde e como

- Arquivos em `.lastro/scenarios/*.json`, um cenário por arquivo (formato na skill `lastro-cenarios`).
- Rodam com `lastro check --url <staging> --auth --confirm-non-production` (ou `--active`), com as mesmas travas das sondas: nunca na URL de produção do perfil, com intervalo e teto de requisições. Sem essas opções, os cenários não rodam.
- O host é sempre o de `--url`: o caminho do passo começa com `/` e não aceita `//` nem `..`. `DELETE` só com `"allowDelete": true`.
- `--github` confere a revisão do arquivo (último commit, PR mesclado, aprovação de quem não é o autor), como no [teste como prova](TESTE-COMO-PROVA.md).

## Resultado

| O que aconteceu | Estado do controle |
|---|---|
| Um passo negativo (recusa esperada, ou texto que não pode voltar) não foi atendido | **falhando**, prova de máquina (fonte "cenário"), com o arquivo e o passo |
| Todos os passos atendidos, há passo negativo e a versão atual foi aprovada num PR por outra pessoa | **verificado** |
| Passou sem passo negativo, ou sem revisão | sem prova, com **prova parcial** e o que falta |
| Sem resposta, conta que não entrou ou passo de preparação que não deu certo | sem prova, **inconclusivo** (nunca "passou") |
| Arquivo inválido ou com campo desconhecido | ignorado, com aviso |

O achado diz o método, o caminho, quem pediu, o que se esperava e o código HTTP que voltou. O corpo da resposta nunca vai para o relatório.

## Quando usar cenário e quando usar teste

- **Cenário:** a prova é uma sequência de requisições com contas de teste (acesso por objeto, CSRF, logout, campos devolvidos, recusa de anônimo, limites por resposta). Não depende da linguagem da aplicação.
- **Teste marcado:** a prova precisa de dentro da aplicação (regra de negócio, banco de teste, função isolada). Veja [TESTE-COMO-PROVA.md](TESTE-COMO-PROVA.md).

## Prova guardada

A rodada que executa os cenários grava a prova em `.lastro/probes.json`, junto da prova das sondas: por controle, quantos cenários passaram, se havia passo negativo, o que falhou (passo, método, caminho e código HTTP) e o hash SHA-256 de cada arquivo de cenário. Nunca o corpo da resposta.

Uma rodada sem `--auth` (por exemplo a do CI em cada PR) não repete o cenário e reaproveita essa prova por 30 dias, com a data na nota do controle:

- **falha guardada volta como falha**: prova antiga não esconde problema;
- **cenário que mudou** depois da rodada (hash diferente) perde a prova, com aviso: a prova era de outro cenário;
- **a revisão no PR é conferida de novo** nesta execução (`--github`): sem ela, a prova volta só como parcial;
- rodada inconclusiva não apaga a prova anterior; prova de outro alvo, vencida ou com o arquivo adulterado é ignorada (falha fechada);
- `--fresh` ignora a prova guardada.

Para o controle continuar provado, rode os cenários no staging pelo menos uma vez a cada 30 dias (por exemplo num job agendado do CI).
