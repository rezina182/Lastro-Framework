## O que muda

<!-- Um assunto por PR. Em uma ou duas frases: o que este PR faz e por quê (item do roadmap, achado, lição). -->

## Onde olhar com atenção

<!-- Os arquivos com risco: código do verificador (verifier/src), hooks (adapters/kiro/hooks), action.yml, workflows. -->

-

## Leitura rápida

<!-- Testes, fixtures do bench, documentação, CHANGELOG. -->

-

## O que não muda

<!-- O que alguém poderia achar que mudou e não mudou: portão, nota, formato de arquivo, comportamento padrão. -->

-

## Como foi validado

- [ ] `npm test` passou
- [ ] `npm run catalog:validate` passou
- [ ] `lastro bench` sem piora e sem falso positivo
- [ ] O caso ruim está testado, não só o bom
- [ ] Controle novo tem lição de origem e referência com ID conferido

## Checklist do revisor

- [ ] Um assunto só, sem refatoração misturada
- [ ] Desconhecido continua sem prova, e erro numa verificação não vira aprovado
- [ ] Nenhuma dependência nova, nenhum nome de empresa ou app real, nenhum caractere invisível
- [ ] Quem aprova não é quem escreveu
