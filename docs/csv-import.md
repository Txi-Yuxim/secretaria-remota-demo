# Importação da agenda por CSV

Tela: **Painel → Importar**. Serve para trazer as consultas já marcadas de uma planilha. Primeiro aparece uma pré-visualização com cada linha conferida; nada é gravado até a confirmação. Na confirmação tudo é conferido de novo, e só as linhas válidas entram.

Modelo pronto: [`public/modelo-importacao.csv`](../public/modelo-importacao.csv) (no app: link "Baixar modelo").

> Formato proposto para a demonstração. Quando a planilha real da médica chegar, ajustar este documento e o importador (`src/modules/scheduling/csv-import.ts`) juntos.

## Arquivo

- Texto UTF-8 (com ou sem BOM), como o Excel salva em "CSV UTF-8".
- Separador `;` (padrão do Excel em português) ou `,`. O separador é detectado pela primeira linha.
- Campos com separador, aspas ou quebra de linha vão entre aspas (`"Silva; Ana"`), aspas internas dobradas (`""`).
- Primeira linha: cabeçalho. Linhas em branco são ignoradas.
- No máximo **500 consultas** e **256 KB** por arquivo.

## Colunas

Os nomes do cabeçalho não diferenciam maiúsculas nem acentos, e a ordem é livre. Colunas desconhecidas são ignoradas e listadas na pré-visualização.

| Coluna                    | Obrigatória | Formato                                                                                                                                                                                                                                   |
| ------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`                    | sim         | `DD/MM/AAAA` (ex.: `07/12/2026`) ou `AAAA-MM-DD`                                                                                                                                                                                          |
| `hora` (ou `horario`)     | sim         | `HH:MM` ou `9h30`, horário de Brasília                                                                                                                                                                                                    |
| `paciente` (ou `nome`)    | sim         | nome do paciente, até 120 caracteres                                                                                                                                                                                                      |
| `telefone` (ou `celular`) | sim         | com DDD, em um destes formatos (só o formato; `XX` é o DDD e cada `N` um dígito): `(XX) 9NNNN-NNNN`, `XX9NNNNNNNN` ou `+55 XX 9NNNN-NNNN`. Outros países com `+` e código do país. Os exemplos desta página usam o DDD 00, que não existe |
| `tipo`                    | sim         | nome de um tipo de consulta **ativo** cadastrado em Minha agenda (ex.: `Consulta`)                                                                                                                                                        |
| `email` (ou `e-mail`)     | não         | e-mail do paciente                                                                                                                                                                                                                        |
| `duracao`                 | não         | minutos, de 5 a 480. Vazio: a duração do tipo                                                                                                                                                                                             |
| `modalidade`              | não         | `presencial` ou `online`. Vazio: a modalidade do tipo                                                                                                                                                                                     |
| `cpf`                     | não         | só fora da demonstração; guardado criptografado. Na demonstração qualquer CPF é recusado                                                                                                                                                  |

Não existe coluna de motivo, queixa ou observação clínica, e não deve existir (CLAUDE.md, regra 1). Uma coluna assim no arquivo é ignorada.

Exemplo:

```csv
data;hora;paciente;telefone;email;tipo;duracao;modalidade
15/01/2027;09:00;Ana Exemplo;+55 00 90000-0001;ana@example.com;Consulta;;presencial
15/01/2027;10:00;Bruno Exemplo;(00) 90000-0002;;Consulta online;;online
16/01/2027;14:30;Carla Exemplo;+55 00 90000-0003;;Consulta;60;
```

## Regras de cada linha

Uma linha só entra se tudo nela estiver certo. O relatório mostra **o número da linha no arquivo** (o cabeçalho é a linha 1, como na planilha) e **todos** os problemas dela de uma vez.

- Data e hora válidas e **no futuro**: a importação só traz consultas a partir de agora.
- Tipo de consulta existente e ativo (o erro lista os tipos ativos).
- Duração e modalidade, se informadas, nos formatos acima.
- Paciente: mesmas regras do cadastro no painel (nome, telefone, e-mail, CPF).
- Sem conflito de horário:
  - com outra linha do mesmo arquivo (a linha que vem mais tarde no horário é recusada, com o número da linha com que conflita);
  - com uma consulta já marcada na agenda (o erro mostra a data e a hora dela).
  - O banco também recusa dupla marcação: se outra pessoa marcar o mesmo horário entre a pré-visualização e a confirmação, a linha aparece com erro no resultado e nada dela fica gravado.
- Os horários de atendimento e o intervalo entre consultas **não** são exigidos: a agenda atual pode ter encaixes.

## Pacientes

- Um paciente já cadastrado é reaproveitado quando **telefone e nome** são iguais (sem diferenciar maiúsculas). Só o telefone não basta: famílias costumam dividir um número.
- Senão, um paciente novo é criado junto com a consulta, na mesma transação (se a consulta for recusada, o paciente não fica gravado).
- Várias linhas do mesmo paciente no arquivo geram um só cadastro.

## Demonstração (`DEMO_MODE=true`)

Para nenhum dado real entrar no ambiente público, as mesmas travas do cadastro valem aqui, e o relatório explica cada recusa:

- telefone só com DDD 00 (ex.: `+55 00 90000-0000`);
- e-mail só em domínio reservado para exemplos (`@example.com`, `@example.org`, `@example.net` ou `*.example`);
- **nenhum CPF**: a linha com CPF preenchido é recusada (a coluna vazia é aceita).

## Auditoria

A pré-visualização grava `appointment.import.previewed` e a importação `appointment.import.committed`, com contagens. Cada paciente criado gera `patient.created` (origem `import`) e cada consulta `appointment.created` (origem `import`). Nenhum nome, telefone ou e-mail vai para o log.
