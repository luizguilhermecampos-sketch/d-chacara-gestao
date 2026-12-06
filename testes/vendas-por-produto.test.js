/* Teste da aba "Vendas por Produto" (v2.8.0) — Node, sem dependências.
   Usa demo-data.json (DADOS FICTÍCIOS) e o módulo js/vendas-por-produto.js.
   Rodar: node testes/vendas-por-produto.test.js   (exit 0 = passou) */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const mod = require('../js/vendas-por-produto.js');
const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo-data.json'), 'utf-8'));
const { products, sales } = demo;

let n = 0;
const check = (label, fn) => { n++; fn(); console.log(`ok ${n} - ${label}`); };
const byName = (agg, name) => agg.rows.find(r => r.name === name);

// Valores esperados calculados à mão a partir de demo-data.json.
check('todo o período: totais (fechado, fracionado, faturamento, distintos)', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  assert.strictEqual(agg.totals.closedTotal, 58);
  assert.strictEqual(agg.totals.fractionKg, 17.5);
  assert.strictEqual(agg.totals.fractionL, 0);
  assert.strictEqual(agg.totals.fractionM, 0);
  assert.strictEqual(agg.totals.revenueTotal, 1589.5);
  assert.strictEqual(agg.totals.distinctProducts, 6);
  assert.strictEqual(agg.totals.salesCount, 8); // 9 vendas - 1 cancelada
});

check('venda cancelada é excluída (VEN-DEMO-07, 10 sacos, não entra)', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  const p1 = byName(agg, 'Ração Cão Adulto 25kg (DEMO)');
  assert.strictEqual(p1.closedQty, 3); // seria 13 se a cancelada entrasse
  assert.strictEqual(p1.fractionQty, 5);
  assert.strictEqual(p1.revenue, 325);
  assert.strictEqual(p1.salesCount, 3);
});

check('fechado e fracionado ficam separados por produto', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  const p3 = byName(agg, 'Milho Moído 50kg (DEMO)');
  assert.strictEqual(p3.closedQty, 3);
  assert.strictEqual(p3.fractionQty, 12.5);
  assert.strictEqual(p3.fractionLabel, '12,5 kg');
  assert.strictEqual(p3.revenue, 320);
  const p5 = byName(agg, 'Tela Galinheiro 1,50m (DEMO)');
  assert.strictEqual(p5.closedQty, 35); // unidade principal é metro, não saco
  assert.strictEqual(p5.closedUnit, 'm');
  assert.strictEqual(p5.revenue, 420);
});

check('filtro por data (01 a 04/12/2026) exclui vendas de novembro', () => {
  const agg = mod.aggregateProductSales(sales, products, { start: '2026-12-01', end: '2026-12-04' });
  assert.strictEqual(agg.totals.revenueTotal, 699.5);
  assert.strictEqual(agg.totals.distinctProducts, 5);
  assert.strictEqual(byName(agg, 'Tela Galinheiro 1,50m (DEMO)'), undefined);
});

check('filtro por categoria e busca por nome', () => {
  const cat = mod.aggregateProductSales(sales, products, { category: 'Rações' });
  assert.strictEqual(cat.rows.length, 3);
  const busca = mod.aggregateProductSales(sales, products, { search: 'coalho' });
  assert.strictEqual(busca.rows.length, 1);
  assert.strictEqual(busca.rows[0].name, 'Queijo Coalho (DEMO)');
});

check('ordenação por faturamento e por quantidade', () => {
  const rev = mod.aggregateProductSales(sales, products, { sort: 'revenue' });
  assert.strictEqual(rev.rows[0].name, 'Tela Galinheiro 1,50m (DEMO)'); // R$ 420
  assert.strictEqual(rev.rows[1].name, 'Ração Gato 10kg (DEMO)'); // R$ 360
  const qty = mod.aggregateProductSales(sales, products, { sort: 'qty' });
  assert.strictEqual(qty.rows[0].name, 'Tela Galinheiro 1,50m (DEMO)'); // 35 m
  assert.strictEqual(qty.rows[1].name, 'Queijo Coalho (DEMO)'); // 9 un
});

check('top 5 por faturamento', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  assert.deepStrictEqual(agg.totals.top5.map(r => r.name), [
    'Tela Galinheiro 1,50m (DEMO)', 'Ração Gato 10kg (DEMO)', 'Ração Cão Adulto 25kg (DEMO)',
    'Milho Moído 50kg (DEMO)', 'Queijo Coalho (DEMO)'
  ]);
});

check('presetToRange: 7 dias termina hoje e começa 6 dias antes; all sem limite', () => {
  assert.deepStrictEqual(mod.presetToRange('7', '2026-12-05'), { start: '2026-11-29', end: '2026-12-05' });
  assert.deepStrictEqual(mod.presetToRange('all', '2026-12-05'), { start: '', end: '' });
  assert.deepStrictEqual(mod.presetToRange('30', '2026-12-05'), { start: '2026-11-06', end: '2026-12-05' });
});

check('histórico de um produto: linhas, ordem e total', () => {
  const hist = mod.productSalesHistory(sales, products, 'id:PRD-DEMO-01', {});
  assert.strictEqual(hist.length, 3);
  assert.strictEqual(hist[0].date.slice(0, 10), '2026-12-03'); // mais recente primeiro
  assert.strictEqual(hist.reduce((s, x) => s + x.total, 0), 325);
  assert.strictEqual(hist.find(x => x.mode === 'Fracionado').qty, 5);
});

check('status de estoque: produto zerado aparece como Sem estoque', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  assert.strictEqual(byName(agg, 'Ração Gato 10kg (DEMO)').status, 'Sem estoque');
  assert.strictEqual(byName(agg, 'Ração Cão Adulto 25kg (DEMO)').status, 'Em estoque');
});

check('buildProductSalesHtml: gera cards, tabela e gráfico sem quebrar', () => {
  const agg = mod.aggregateProductSales(sales, products, {});
  const money = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = mod.buildProductSalesHtml(agg, { periodLabel: 'Todo o período' }, {
    money, esc,
    qtyLabel: (q, u) => `${Number(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${u}`,
    horizontalBars: items => `<div>${items.map(x => x.label).join('|')}</div>`,
    icon: () => ''
  });
  const htmlNorm = html.replace(/ /g, ' ');
  assert.ok(htmlNorm.includes('Ração Cão Adulto 25kg (DEMO)'));
  assert.ok(htmlNorm.includes('R$ 1.589,50'));
  assert.ok(html.includes('17,5 kg'));
  assert.ok(html.includes('data-pp-detail="id:PRD-DEMO-01"'));
});

console.log(`\n${n} testes passaram.`);
