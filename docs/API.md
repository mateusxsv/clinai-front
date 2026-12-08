# Integração com a API ClinAi

Referência conferida: `mateusxsv/clinai`, commit `170674b0cbc31a573772d7d71f7895340f46b8a5` em 7 de outubro de 2026.

## Contrato implementado no frontend

`VITE_API_BASE_URL` aponta para a raiz `/api` do Express. Em produção, a Vercel encaminha `/api/*` ao backend no Render.

| Endpoint do backend | Uso |
| ------------------- | --- |
| `GET /api/doctors` | Catálogo público de profissionais |
| `POST /api/ai/pre-triagem` | Análise autenticada com Gemini |

O catálogo mapeia `_id`, `nome`, `especialidade`, `clinica` e `foto` para o tipo interno `Doctor`.

Notas, avaliações, valores e convênios não existem no modelo atual: não são preenchidos com dados fictícios. Uma lista vazia permanece vazia; erros não acionam um adaptador local. Mensagens de erro aceitam o campo `mensagem` usado pelo servidor.

As requisições têm timeout de 15 segundos. O catálogo público não envia cookies (`credentials: omit`), compatível com `cors()` atual. Isso precisará ser revisto junto à autenticação, não apenas alterado no cliente.

## Rotas existentes no backend

| Recurso      | Rotas                                      | Integração nesta revisão |
| ------------ | ------------------------------------------ | ------------------------ |
| Médicos      | `/api/doctors`, `/api/doctors/:id`         | Leitura do catálogo |
| Pacientes    | `/api/patients`, `/api/patients/:id`       | Sessão autenticada |
| Pré-triagens | `/api/triages`, `/api/triages/:id`         | Rotas existentes |
| Consultas    | `/api/appointments`, `/api/appointments/:id` | Agendamento |
| Análise IA   | `/api/ai/pre-triagem`                      | POST autenticado; Gemini analisa sem persistir o relato |

## Análise de pré-triagem com Gemini

O frontend envia o relato, os sintomas selecionados, o histórico relevante e, se
o paciente gravar e autorizar, um áudio curto para `POST /api/ai/pre-triagem`.
O backend mantém `GEMINI_API_KEY` no servidor, encaminha a entrada ao Gemini
Interactions API com `store: false` e retorna uma sugestão estruturada de
especialidade e próximo passo. O resultado não é salvo pela rota; o relato
normal só acompanha um agendamento conforme o fluxo existente.

O retorno contém `summary`, `transcription`, `specialty`, `urgency`,
`callAmbulance` e `reason`. `urgency` pode ser `emergency`, `same_day`, `routine`
ou `uncertain`; `specialty` é limitada às especialidades disponíveis no catálogo
quando ele está acessível. O modelo não fornece diagnóstico ou nomes de doenças.

Configure `GEMINI_API_KEY` no ambiente do backend (por exemplo, Render) e, se
necessário, `GEMINI_MODEL` para escolher outro modelo compatível. Nunca use uma
variável `VITE_*` para a chave. A tela pede consentimento antes de enviar dados
de saúde ao Google. A resposta é uma sugestão automatizada, não um diagnóstico
nem uma decisão clínica.

Antes de usar dados reais, confirme os termos de tratamento de dados do projeto
Google e as obrigações de privacidade aplicáveis. A modalidade gratuita do
Gemini pode usar entradas para melhorar os produtos do Google.

Os recursos possuem POST, GET, GET por ID, PUT e DELETE. Não são equivalentes aos endpoints em inglês propostos nas versões anteriores deste documento.

## Contratos a definir e implementar no backend

1. Cadastro e autenticação com senha protegida, sessão verificável, encerramento e recuperação de acesso. Identidade e papel devem vir do servidor.
2. Consulta e atualização do próprio perfil, com autorização em cada operação. Médico só pode acessar os pacientes e consultas que lhe cabem.
3. Disponibilidade por médico e data, fuso horário acordado e exclusão de horários já reservados.
4. Criação da pré-triagem associada ao paciente autenticado e da consulta com `paciente`, `medico`, `preTriagem`, `data` e `horario`.
5. Confirmação/cancelamento com status permitidos e reserva protegida contra concorrência no servidor.
6. Campos atualmente ausentes: e-mail e data de nascimento do paciente, histórico ampliado, revisão do resumo, eventual valor e convênio. A UI de cadastro também deverá incluir CPF e sexo exigidos pelo modelo atual.

Não basta alterar `recursos` para `true`: as operações indisponíveis em `src/servicos/api.ts` devem ser implementadas e testadas com os contratos aprovados. Elas rejeitam a chamada com erro 501 e nunca fabricam IDs ou retornos de sucesso.

## Critérios para liberar atendimento real

Validar cadastro → login → sessão → pré-triagem → reserva → confirmação → cancelamento com duas contas de pacientes e uma de médico. Verificar isolamento de dados, duas reservas concorrentes para o mesmo horário, persistência após recarregar e encerramento real da sessão. Configurar HTTPS e CORS para a origem do frontend. Não colocar credenciais do MongoDB em nenhuma variável `VITE_*`.
