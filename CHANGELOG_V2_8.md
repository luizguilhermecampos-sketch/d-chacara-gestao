# CHANGELOG — AgroGestão D' Chácara v2.8.0

Data: 05/12/2026. Base: ZIP `AgroGestao_D_Chacara_v2.7.0.zip` enviado pelo usuário.
Trabalho feito numa cópia separada. **Nada foi publicado no GitHub Pages, nada foi alterado no Supabase e nenhum dado real foi acessado.** Testes feitos só com dados fictícios (`demo-data.json`).

## Resumo

1. **Nova aba “Vendas por Produto”** dentro de Indicadores e Relatórios (sem item novo no menu).
2. **Correção do bug de sistema desatualizado** (prioridade alta): agora há aviso visível de versão nova e o botão “Atualizar agora” funciona sem precisar limpar o cache do navegador.
3. **Vendas:** a edição de vendas e os filtros por data já existiam na 2.7.0 — foram confirmados no código e melhorados (busca no histórico e atalhos de período).
4. **Usabilidade e visual:** aba com filtros claros, estados vazios, feedback ao salvar/exportar e layout no celular, mantendo a identidade da loja (verde-escuro, verde médio, amarelo, branco).

---

## 1. Nova aba “Vendas por Produto”

**Onde:** Indicadores e Relatórios → aba “Vendas por produto” (ao lado de “Painel geral”). O painel geral continua igual.

**Período padrão: Todo o período** (escolha confirmada pelo usuário em 05/12/2026).

**Filtros:** período (Todo o período, 7 dias, 30 dias, 90 dias, Personalizado com data de início e fim), categoria, busca por nome ou código e ordenação (mais vendidos por qtd. fechada, mais vendidos por qtd. fracionada, maior faturamento, nome A–Z).

**O que ela mostra:**
- Topo: unidades fechadas vendidas, fracionado vendido (kg, L e m), faturamento no período, produtos distintos vendidos e o produto mais vendido.
- Gráfico dos 10 mais vendidos (barras em CSS puro, reaproveitando o `analyticsHorizontalBars` que o projeto já tinha — nenhuma biblioteca nova).
- Top 5 por faturamento.
- Tabela com todos os produtos: produto, categoria, qtd. fechada (un), qtd. fracionada (kg/m), nº de vendas, faturamento, estoque atual e status.
- **Botão “Ver” em cada produto:** abre o histórico de vendas dele no período (data, cliente, quantidade, forma, valor unitário, total e pagamento).
- **Botão “Exportar CSV”:** baixa `vendas_por_produto.csv` com a tabela filtrada.

**Regras que foram respeitadas:**
- **Fechado e fracionado nunca são somados num único número.** Cada produto tem as duas colunas separadas. Nos totais do topo, o fracionado é somado por grandeza (kg com grama convertido, L com mL convertido, metro separado) — nunca kg com metro.
- **Vendas canceladas são excluídas.** Detalhe importante do código original: na v2.7.0 **não existe flag de “cancelada”** — ao excluir uma venda, o registro é apagado do banco e o estoque é devolvido. Ou seja, não há venda cancelada guardada para excluir. Por segurança, o módulo novo também ignora vendas marcadas como canceladas (`cancelled`/`canceled`/status “Cancelada”), caso esse campo seja criado no futuro.
- Preços e custos usados são os que já estavam nas vendas (com o custo congelado no momento da venda, como o relatório atual já faz). Nada foi inventado.

## 2. Correção do bug: sistema desatualizado, só voltava limpando o cache

**Causa real, encontrada no código da v2.7.0** (não era um cache offline prendendo a versão — o service worker já era network-only, sem guardar arquivos):
1. **O aviso de nova versão era invisível.** O `js/pwa.js` verificava o `version.json` a cada 60 s, mas só fazia `update.hidden = false` — e o botão “Atualizar sistema” já nascia com `hidden = false`. Ele estava sempre visível, sem dizer que havia versão nova. O usuário usava uma aba antiga por horas sem saber que tinha atualização.
2. **A atualização não esperava o service worker novo ativar.** O `refreshApp()` chamava `reg.update()` e recarregava na hora; a recarga podia ser atendida pelo SW antigo.
3. **O `sw.js` não tinha canal de mensagem (`SKIP_WAITING`) nem limpeza de caches**, e o navegador só verifica o `sw.js` periodicamente (até 24 h).
4. **Não havia confirmação pós-atualização:** ninguém verificava se a nova versão realmente carregou.

**O que mudou:**
- `js/pwa.js`: quando o `version.json` traz uma versão diferente da instalada, aparece um **banner visível no topo** — “Nova versão X disponível — você está na 2.8.0” — com o botão **“Atualizar agora”** e “Depois” (o “Depois” só dispensa aquela versão, nesta sessão). O botão do painel e o atalho da barra superior também passam a mostrar “Atualizar para vX”.
- O **“Atualizar agora”** agora: (1) confere se há dados pendentes de sincronização e não atualiza nesse caso; (2) busca a versão nova; (3) se já estiver na versão mais recente, **avisa isso em vez de recarregar à toa**; (4) pede ao navegador para buscar o SW novo e, se ele já baixou, ativa na hora (`SKIP_WAITING` + espera o `controllerchange`); (5) limpa o Cache Storage; (6) recarrega com `?refresh=<tempo>`; (7) depois da recarga, mostra **“Sistema atualizado para a vX”**.
- `sw.js`: aceita a mensagem `SKIP_WAITING`, limpa caches antigos do Cache Storage ao ativar e continua network-only.
- **Versionamento em todos os carregamentos:** todos os `?v=2.7.0` das páginas passaram para `?v=2.8.0` (JS e CSS), `version.json` passou para `2.8.0`, e a constante de versão foi atualizada em `js/app.js` (`APP_VERSION`) e `js/pwa.js` (`VERSION`). A regra para as próximas releases é: **trocar a versão nos 3 lugares juntos** (`version.json`, `js/app.js`, `js/pwa.js`) e nos `?v=` das páginas.
- **Não foi apagado nenhum dado do usuário:** localStorage, sessão e Supabase não são tocados na atualização. Só o Cache Storage é limpo — e o app nunca guardou dados de negócio lá.
- **Não foi prometido funcionamento offline:** o SW continua network-only. Sem internet, abre a página “Sem conexão”, como antes. Implementar cache offline de verdade ficou fora desta versão (ver “O que NÃO foi feito”).

## 3. Edição de vendas e filtros por data — o que já existia e o que melhorou

A análise do código mostrou que a 2.7.0 **já tinha** o que estava na lista de melhorias em andamento:
- **Edição de vendas anteriores** (`editSaleModal`): altera data, cliente, pagamento, quantidades, preços e descontos, adiciona/remove itens e recalcula o estoque automaticamente. Vendas fiadas com pagamentos registrados continuam bloqueadas para edição/exclusão, para proteger o financeiro.
- **Filtros por data:** o histórico de Vendas já tinha “De/Até” (padrão: hoje) e Indicadores já tinha período, categoria, pagamento e fornecedor.
- **Movimentação entre contas de fiado e PDF individual de fiado** também já existiam na 2.7.0.

**Melhorias feitas nesta versão:**
- **Histórico de Vendas ganhou busca** por cliente ou produto e **atalhos de período** (Hoje, Últimos 7 dias, Últimos 30 dias, Todo o período).
- **Editor de venda:** o cabeçalho da tabela ganhou a coluna “Ações” (o botão “Remover” já existia nas linhas, mas não tinha cabeçalho).
- **Código morto removido:** `recentRows = [].map(...)` em Vendas (sempre vazio) e o trecho do editor de venda que falava em “reconciliar pagamentos” numa tela que nunca é aberta quando há pagamentos (a edição é bloqueada nesses casos). Nenhuma regra de negócio foi alterada nessas limpezas.

## 4. Usabilidade e visual

- Abas “Painel geral / Vendas por produto” com estado ativo claro; atalhos de período em formato de chip; filtros com rótulos e estados vazios (“Nenhum produto vendido para os filtros atuais…”).
- Feedback ao salvar/exportar continua pelo toast que o sistema já tinha; exportar sem dados avisa em vez de baixar arquivo vazio.
- Tabela da aba nova rola na horizontal no celular; os cards de resumo reaproveitam o padrão visual que o `tema.css` já aplicava aos indicadores.
- Paleta mantida (verde-escuro `#0F3D2B`, verde médio `#23854F`, amarelo `#F0B429`, branco e tons naturais). Nenhuma arte carregada foi criada e nenhuma foto real foi alterada.

---

## Arquivos alterados e criados

| Arquivo | O que mudou |
|---|---|
| `js/app.js` | Nova aba “Vendas por Produto” em `renderIndicadores` (abas, filtros, detalhe do produto, exportar CSV); busca e atalhos de período no histórico de Vendas; cabeçalho “Ações” no editor de venda; remoção de código morto; `APP_VERSION` 2.8.0; cópia da raiz `app.js` sincronizada com `js/app.js`. |
| `js/vendas-por-produto.js` | **Novo.** Lógica pura da aba (agregação, filtros, histórico por produto, HTML da seção). Sem DOM e sem acesso a dados — testável em Node. |
| `js/pwa.js` | **Correção do cache:** banner de nova versão, “Atualizar agora” que espera o SW novo, limpa o Cache Storage e confirma após recarregar; aviso quando já está atualizado; verificação do SW a cada 10 min. `VERSION` 2.8.0. |
| `sw.js` | Aceita `SKIP_WAITING`, limpa caches antigos ao ativar, continua network-only. |
| `css/tema.css` | Estilos da aba nova (abas, chips de período, notas) — seção v2.8.0 no fim do arquivo. |
| `css/pwa.css` | Estilos do banner de nova versão e do aviso de atualização. |
| `version.json` | `{"version":"2.8.0"}` |
| `*.html` (9 páginas do app + `index.html`) | `?v=2.7.0` → `?v=2.8.0` em JS/CSS; páginas do app carregam `js/vendas-por-produto.js` antes do `app.js`. |
| `demo-data.json` | **Novo.** Dados **fictícios** (6 produtos, 9 vendas, 1 cancelada) só para testar a aba. |
| `demo-vendas-por-produto.html` | **Novo.** Página de demonstração da aba com os dados fictícios (não está no menu; ver “Como testar”). |
| `testes/vendas-por-produto.test.js` | **Novo.** 11 testes em Node da lógica da aba (totais, cancelada excluída, filtros, ordenação, histórico). |
| `CHANGELOG_V2_8.md` | Este arquivo. |

**Não alterados, de propósito:** `js/supabase-config.js` e `supabase-config.js` (credenciais), nenhum arquivo de dados, nenhum LEIA-ME/ATUALIZACAO antigo (são histórico). A cópia da raiz `pages.css` difere da `css/pages.css` e não é carregada pelas páginas — não foi tocada.

---

## Como testar localmente (sem dados reais)

### A. Lógica da aba (rápido, sem navegador)
```bash
cd agrogestao-v2.8.0
node --check js/app.js js/vendas-por-produto.js js/pwa.js sw.js
node testes/vendas-por-produto.test.js
```
Esperado: `node --check` sem erros e **11 testes passaram** (totais, venda cancelada excluída, fechado/fracionado separados, filtros de data/categoria/busca, ordenações, top 5, histórico do produto).

### B. Ver a aba com dados fictícios (sem login)
```bash
cd agrogestao-v2.8.0
python3 -m http.server 8128
# abrir http://localhost:8128/demo-vendas-por-produto.html
```
Esperado: 6 produtos fictícios; totais **58 fechados, 17,5 kg fracionados, R$ 1.589,50**; a venda cancelada (10 sacos) **não** aparece; troque o período para “7 dias” e confira que os produtos de novembro somem; clique em “Ver” num produto para ver o histórico; “Exportar CSV” baixa o arquivo. A página avisa em amarelo que os dados são fictícios. Na demonstração, o “hoje” dos atalhos de período está fixo em 05/12/2026 para bater com as datas dos dados de teste.

### C. Ver a aba com os dados reais (ambiente de teste, com login)
1. Faça backup em Configurações antes de tudo.
2. Publique esta cópia num endereço de teste (não no endereço oficial ainda).
3. Faça login, abra **Indicadores e Relatórios → Vendas por produto**.
4. Confira: período padrão “Todo o período”; os totais batem com o relatório de vendas do painel geral; clique em “Ver” num produto e confira o histórico; exporte o CSV e abra no Excel/Planilhas.
5. Teste também Vendas → Histórico: busca por cliente/produto e atalhos de período.

### D. Testar a correção do cache (simular uma versão nova)
1. Com a cópia de teste publicada, abra o sistema normalmente e anote que não há banner.
2. No servidor de teste, edite **só o `version.json` para `{"version":"2.8.1"}`** (simula uma release nova) e aguarde até 60 segundos (ou recarregue a página).
3. **Esperado: o banner “Nova versão 2.8.1 disponível” aparece no topo, sem limpar o cache do navegador.**
4. Clique em **“Atualizar agora”** e confirme. A página recarrega com `?refresh=...`.
5. Como só o `version.json` foi alterado (o código continua 2.8.0), o banner vai reaparecer — isso é o comportamento correto: o código ainda é o antigo. Restaure o `version.json` para `2.8.0` e recarregue: o banner some.
6. Com as versões iguais, clique em **“Atualizar sistema”** (painel inferior ou barra superior): esperado o aviso **“Você já está na versão mais recente (v2.8.0). Não é preciso limpar o cache.”**
7. Numa publicação real (código + `version.json` juntos na versão nova), após o “Atualizar agora” aparece o aviso **“Sistema atualizado para a vX”**.

---

## O que NÃO foi feito e por quê

- **Publicação no GitHub Pages e no endereço oficial:** depende da aprovação do usuário, após os testes acima.
- **Teste com Supabase real ou aparelho físico:** não foi feito (sem acesso a dados reais nesta tarefa). O teste com dados reais é o passo C acima.
- **Funcionamento offline de verdade:** não implementado. O SW continua network-only; implementar cache offline exige decidir o que pode ficar desatualizado e como reconciliar vendas offline — fora do escopo desta versão, e não prometido.
- **Normalização do modelo de dados** (sair do JSON único `app_state` para tabelas): é a melhoria estrutural que falta para relatórios mais rápidos e confiáveis, mas exige migração de dados — não é seguro fazer numa cópia sem o banco de teste.
- **Relatório individual de fiado em PDF e movimentação entre fiados:** já existiam na 2.7.0; não foram refeitos.
- **Segurança/privacidade (RLS, papéis, chave exposta):** fora do escopo por pedido do usuário nesta etapa; os riscos já levantados na análise da 2.7.0 continuam valendo e devem ser tratados numa etapa própria.
- **Unificação de produtos duplicados** (ex.: “matt pulgas” / “MATE PULGAS”, “kotrine” / “K-OTHRINE”, vistos no estoque de 05/12/2026): a aba agrupa por produto cadastrado; nomes duplicados no cadastro aparecem como produtos separados até serem unificados no Estoque. Não foi alterado nenhum cadastro.

## Limitações encontradas no código original

- **Não existe “venda cancelada” no modelo:** excluir apaga o registro. Se um dia for preciso manter histórico de cancelamentos, será preciso criar o campo `cancelled`/`status` nas vendas (o módulo novo já o respeita).
- **A aba de produtos agrega por `productId`:** vendas antigas sem `productId` (só com nome) são agrupadas pelo nome normalizado; variações de grafia do mesmo produto podem aparecer separadas.
- **A quantidade fechada soma unidades principais diferentes** (un, saco, caixa, metro) num único total do topo — o rodapé da tabela explica isso; por produto, a unidade é sempre mostrada junto ao número.
- **Arquivos duplicados na raiz** (`app.js`, `pages.css`, `login.js`, `supabase-config.js`): só o `app.js` da raiz foi sincronizado (era idêntico ao `js/app.js`). A `pages.css` da raiz é diferente da `css/pages.css` e não é carregada — recomenda-se remover as duplicatas da raiz numa limpeza futura.
- **`relatorios.html` só redireciona** para `indicadores.html` (comportamento original mantido).
- **Botão “Entrar com código”** na tela de login continua sem implementação (problema já conhecido da 2.7.0, fora do escopo desta versão).

## Antes de publicar (aprovação do usuário)

1. Fazer backup dos dados em Configurações.
2. Rodar os testes A e B acima e o teste C com dados reais num endereço de teste.
3. Rodar o teste D (cache) no endereço de teste.
4. Publicar substituindo os arquivos do repositório pelos deste ZIP, mantendo a estrutura de pastas. Não é necessária migração SQL: o app usa o payload JSON existente.
5. Depois de publicar, abrir o endereço oficial e confirmar que o banner de atualização não aparece (versão 2.8.0 instalada) e que a aba “Vendas por produto” abre normalmente.
