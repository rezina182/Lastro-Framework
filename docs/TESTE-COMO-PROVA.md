# Teste como prova

Controle manual não precisa ficar esperando uma pessoa refazer o playbook a cada prazo. Quando ele pode ser testado, o agente (skill `lastro-testes`) escreve o teste na aplicação, o revisor aprova uma vez no PR, e o CI prova o controle a cada execução.

## Como funciona

1. **Marca no nome do teste.** O nome começa com `[LASTRO <ID>]`, com o ID de um controle manual do catálogo. Mais de um: `[LASTRO AUTH-023, AUTH-022]`.

   ```js
   test('[LASTRO AUTH-027] a conta B não lê o pedido da conta A', async () => {
     const r = await contaB.get(`/api/pedidos/${pedidoDaContaA}`);
     assert.equal(r.status, 404);
   });
   ```

2. **Resultado do CI em JUnit.** O kit não roda os testes da aplicação: lê o arquivo que o CI gerou no mesmo job.

   | Ferramenta | Como gerar o JUnit |
   |---|---|
   | `node --test` | `--test-reporter=junit --test-reporter-destination=junit.xml` |
   | Jest | pacote `jest-junit` |
   | Vitest | `--reporter=junit --outputFile=junit.xml` |
   | pytest | `--junitxml=junit.xml` |

3. **O check lê o arquivo:** `lastro check --test-results junit.xml --github`. Na Action: entradas `test-results` e `review-check: 'true'`, com `fetch-depth: 0` no checkout.

## Quando o teste prova o controle

| Situação | Estado do controle |
|---|---|
| Teste marcado falhou | **falhando**, com prova de máquina (vence atestação) |
| Passou, tem caso negativo no código e a versão atual do arquivo foi aprovada num PR por outra pessoa | **verificado**, origem "teste" (conta como máquina na Nota SSDLC) |
| Passou, mas falta caso negativo, revisão, o clone é raso ou o resultado é mais antigo que o último commit | sem prova, com **prova parcial** e a nota dizendo o que falta |
| Pulado (`skipped`) | sem prova |

- **Caso negativo:** o bloco do teste espera uma recusa (401, 403, 404, 429...), um erro (`rejects`, `toThrow`, `pytest.raises`) ou um "não". O kit procura no código do teste marcado. Teste que só passa no caminho feliz não prova o controle (lição L-R18).
- **Revisão:** com `--github`, o kit pega o último commit que mudou o arquivo do teste, acha o PR mesclado dele e confere a aprovação de alguém que não é o autor do PR. Arquivo com mudança fora de commit nunca conta. Mudar o teste derruba a revisão até um novo PR aprovado.
- **Falha fechada:** arquivo ausente, grande demais (acima de 20 MB) ou fora do formato JUnit é erro de configuração (código 3), nunca "passou". Marca de controle automático, de outro pacote ou inexistente é ignorada com aviso.

## O ciclo por tema

1. `lastro check` mostra o que está sem prova num tema (por exemplo `lastro scope auth`).
2. A skill `lastro-testes` escreve os testes marcados; o que falha vira correção na mesma branch (`lastro-corrigir`).
3. `lastro check --test-results` mostra o antes e o depois.
4. A skill `lastro-pr` prepara um PR por tema. O revisor aprova correção e prova de uma vez.
5. Daí em diante o CI prova sozinho. Atestação fica para o que não vira teste, sonda nem leitura do código.

O agente nunca marca revisão nem escreve atestação do que o teste prova. A pessoa continua decidindo; ela só deixa de repetir o mesmo teste à mão.
