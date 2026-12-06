/* ============================================================
   D CHÁCARA EMPÓRIO — AgroGestão v2.8.0
   Vendas por Produto (novo, v2.8.0)
   ------------------------------------------------------------
   Lógica PURA, sem DOM e sem acesso a dados reais: recebe
   vendas e produtos e devolve a agregação por produto.
   Usado por js/app.js (aba dentro de Indicadores) e pela
   página de demonstração (demo-vendas-por-produto.html).
   Pode ser testado em Node: require('./vendas-por-produto.js')
   com demo-data.json (dados FICTÍCIOS, só para teste).

   Regras importantes:
   - Unidades fechadas e fracionadas NUNCA são somadas num
     único número: cada produto mostra "Qtd. fechada" (na
     unidade principal: un, saco, caixa...) e "Qtd.
     fracionada" (kg, g, L, mL ou m) em colunas separadas.
   - Nos totais do topo, o fracionado é somado por grandeza
     (kg com g convertido, L com mL convertido, m separado),
     nunca kg com metro.
   - Vendas canceladas são excluídas. No modelo atual da
     v2.7.0 não existe flag de cancelamento: a exclusão de
     uma venda apaga o registro (e devolve o estoque). Por
     segurança, este módulo também ignora vendas marcadas
     como canceladas (cancelled/canceled/status Cancelada),
     caso o modelo ganhe esse campo no futuro.
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.AgroVendasPorProduto = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const num = v => { const n = Number(v || 0); return Number.isFinite(n) ? n : 0; };
  const round3 = v => Math.round(num(v) * 1000) / 1000;
  const nameKey = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
  const saleDateISO = sale => String(sale && sale.date || '').slice(0, 10);

  function isSaleCancelled(sale) {
    if (!sale) return true;
    if (sale.cancelled === true || sale.canceled === true) return true;
    return /cancelad/i.test(String(sale.status || ''));
  }

  function productById(products, id) {
    return (products || []).find(p => String(p.id) === String(id)) || null;
  }

  /* Modo da linha: 'fraction' quando foi vendida fracionada,
     'package' quando foi vendida fechada. Para vendas antigas
     sem stockMode, infere pela unidade vendida. */
  function lineMode(line, product) {
    if (line && line.stockMode === 'fraction') return 'fraction';
    if (line && line.stockMode === 'package') return 'package';
    if (product && product.fractional && num(product.packageSize) > 0) {
      const u = String(line && line.unit || '').trim().toLowerCase();
      const fu = String(product.fractionUnit || '').trim().toLowerCase();
      const mu = String(product.unit || 'un').trim().toLowerCase();
      if (u && u === fu && u !== mu) return 'fraction';
    }
    return 'package';
  }

  function lineRevenue(line) {
    return num(line && line.price) * num(line && line.qty) - num(line && line.discount);
  }

  function stockStatus(row) {
    const closed = num(row.stock);
    const open = num(row.fractionStock);
    if (closed <= 0 && open <= 0) return 'Sem estoque';
    if (closed <= num(row.min) && open <= 0) return 'Baixo estoque';
    return 'Em estoque';
  }

  function fractionSummary(byUnit) {
    const parts = Object.entries(byUnit || {})
      .filter(([, q]) => num(q) > 0)
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'pt-BR'))
      .map(([unit, q]) => `${num(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unit}`);
    return parts.length ? parts.join(' + ') : '—';
  }

  function stockLabel(product) {
    if (!product) return '—';
    const main = `${num(product.stock).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${product.unit || 'un'}`;
    if (product.fractional && num(product.packageSize) > 0) {
      return `${main} + ${num(product.fractionStock).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${product.fractionUnit || 'kg'} aberto`;
    }
    return main;
  }

  /* Converte um período predefinido em {start, end} (ISO).
     'all' => sem limite (start e end vazios). */
  function presetToRange(preset, todayISO) {
    const today = todayISO || new Date().toISOString().slice(0, 10);
    if (preset === 'all') return { start: '', end: '' };
    const days = { '7': 7, '30': 30, '90': 90 }[String(preset)];
    if (!days) return { start: '', end: '' };
    const d = new Date(today + 'T12:00:00');
    d.setDate(d.getDate() - (days - 1));
    const p = n => String(n).padStart(2, '0');
    return { start: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, end: today };
  }

  function matchesFilters(sale, line, product, opts) {
    if (opts.category && opts.category !== 'Todas') {
      const cat = (product && product.category) || 'Sem categoria';
      if (cat !== opts.category) return false;
    }
    if (opts.search) {
      const term = nameKey(opts.search);
      const hay = nameKey(`${line && line.name || ''} ${(product && product.name) || ''} ${(product && product.code) || ''}`);
      if (term && !hay.includes(term)) return false;
    }
    return true;
  }

  function aggregateProductSales(sales, products, opts) {
    const o = Object.assign({ start: '', end: '', category: 'Todas', search: '', sort: 'qty' }, opts || {});
    const map = new Map();
    const saleIds = new Set();
    const getRow = (line, product) => {
      const key = (line && line.productId) ? `id:${line.productId}` : `nome:${nameKey(line && line.name)}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          productId: (line && line.productId) || (product && product.id) || '',
          name: (line && line.name) || (product && product.name) || 'Produto',
          category: (product && product.category) || 'Sem categoria',
          closedQty: 0, closedUnit: (product && product.unit) || (line && line.unit) || 'un',
          closedByUnit: {}, fractionQty: 0, fractionUnit: (product && product.fractionUnit) || 'kg',
          fractionByUnit: {}, salesIds: new Set(), revenue: 0,
          stock: product ? num(product.stock) : 0,
          fractionStock: product ? num(product.fractionStock) : 0,
          min: product ? num(product.min) : 0
        });
      }
      return map.get(key);
    };

    (sales || []).forEach(sale => {
      if (isSaleCancelled(sale)) return;
      const d = saleDateISO(sale);
      if (o.start && d < o.start) return;
      if (o.end && d > o.end) return;
      (sale.lines || []).forEach(line => {
        const product = productById(products, line && line.productId);
        if (!matchesFilters(sale, line, product, o)) return;
        const row = getRow(line, product);
        const mode = lineMode(line, product);
        const qty = round3(num(line && line.qty));
        const unit = String((line && line.unit) || row.closedUnit);
        if (mode === 'fraction') {
          row.fractionQty = round3(row.fractionQty + qty);
          row.fractionByUnit[unit] = round3(num(row.fractionByUnit[unit]) + qty);
          row.fractionUnit = unit;
        } else {
          row.closedQty = round3(row.closedQty + qty);
          row.closedByUnit[unit] = round3(num(row.closedByUnit[unit]) + qty);
          row.closedUnit = unit;
        }
        row.salesIds.add(sale.id);
        row.revenue = Math.round((row.revenue + lineRevenue(line)) * 100) / 100;
        saleIds.add(sale.id);
      });
    });

    const rows = [...map.values()].map(r => {
      const row = Object.assign({}, r, {
        salesCount: r.salesIds.size,
        fractionLabel: fractionSummary(r.fractionByUnit),
        stockLabel: stockLabel(productById(products, r.productId) || { stock: r.stock, fractionStock: r.fractionStock, unit: r.closedUnit, fractional: r.fractionQty > 0 || num(r.fractionStock) > 0, packageSize: 1, fractionUnit: r.fractionUnit })
      });
      row.status = stockStatus(row);
      delete row.salesIds;
      return row;
    });

    const sorters = {
      qty: (a, b) => b.closedQty - a.closedQty || b.fractionQty - a.fractionQty || b.revenue - a.revenue,
      qtyFraction: (a, b) => b.fractionQty - a.fractionQty || b.closedQty - a.closedQty || b.revenue - a.revenue,
      revenue: (a, b) => b.revenue - a.revenue || b.closedQty - a.closedQty,
      name: (a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR')
    };
    rows.sort(sorters[o.sort] || sorters.qty);

    const totals = {
      closedTotal: round3(rows.reduce((s, r) => s + r.closedQty, 0)),
      fractionKg: round3(rows.reduce((s, r) => s + num(r.fractionByUnit.kg) + num(r.fractionByUnit.g) / 1000, 0)),
      fractionL: round3(rows.reduce((s, r) => s + num(r.fractionByUnit.L) + num(r.fractionByUnit.mL) / 1000, 0)),
      fractionM: round3(rows.reduce((s, r) => s + num(r.fractionByUnit.m), 0)),
      revenueTotal: Math.round(rows.reduce((s, r) => s + r.revenue, 0) * 100) / 100,
      distinctProducts: rows.length,
      salesCount: saleIds.size,
      top5: [...rows].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
      top10ByQty: [...rows].sort((a, b) => b.closedQty - a.closedQty || b.revenue - a.revenue).slice(0, 10)
    };

    return { rows, totals, filters: { start: o.start, end: o.end, category: o.category, search: o.search, sort: o.sort } };
  }

  function productSalesHistory(sales, products, productKey, opts) {
    const o = Object.assign({ start: '', end: '' }, opts || {});
    const out = [];
    (sales || []).forEach(sale => {
      if (isSaleCancelled(sale)) return;
      const d = saleDateISO(sale);
      if (o.start && d < o.start) return;
      if (o.end && d > o.end) return;
      (sale.lines || []).forEach(line => {
        const key = (line && line.productId) ? `id:${line.productId}` : `nome:${nameKey(line && line.name)}`;
        if (key !== productKey) return;
        const product = productById(products, line && line.productId);
        out.push({
          date: sale.date, saleId: sale.id, client: sale.client || 'Venda sem cliente',
          product: (line && line.name) || '', qty: num(line && line.qty), unit: (line && line.unit) || '',
          mode: lineMode(line, product) === 'fraction' ? 'Fracionado' : 'Fechado',
          unitPrice: num(line && line.price), discount: num(line && line.discount),
          total: Math.round(lineRevenue(line) * 100) / 100,
          payment: sale.payment || sale.paymentType || '-'
        });
      });
    });
    out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return out;
  }

  /* Monta o HTML da seção (cards + gráfico + tabela). Recebe os
     formatadores do app (money, esc, qtyLabel, horizontalBars)
     para o resultado ser idêntico no app e na demonstração. */
  function buildProductSalesHtml(agg, ctx, h) {
    const esc = h.esc, money = h.money;
    const fmtQty = (q, u) => h.qtyLabel ? h.qtyLabel(q, u) : `${num(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${u}`;
    const t = agg.totals;
    const periodLabel = ctx.periodLabel || 'Todo o período';
    const fracParts = [];
    if (t.fractionKg > 0) fracParts.push(`${t.fractionKg.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`);
    if (t.fractionL > 0) fracParts.push(`${t.fractionL.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L`);
    if (t.fractionM > 0) fracParts.push(`${t.fractionM.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} m`);
    const top5 = t.top5.map((r, i) => `<div><span>${i + 1}. ${esc(r.name)}</span><b>${money(r.revenue)}</b></div>`).join('')
      || '<div class="analytics-empty">Sem vendas no período.</div>';
    const chartItems = t.top10ByQty.map(r => ({
      label: r.name, value: r.closedQty,
      sub: `${fmtQty(r.closedQty, r.closedUnit)}${r.fractionQty > 0 ? ` + ${r.fractionLabel} frac.` : ''} • ${money(r.revenue)}`
    }));
    const chart = h.horizontalBars
      ? h.horizontalBars(chartItems, v => `${num(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}`, '#23854F')
      : '<div class="analytics-empty">Sem dados para o gráfico.</div>';
    const rowsHtml = agg.rows.map(r => `<tr>
      <td><strong>${esc(r.name)}</strong><small>${esc(r.category)}</small></td>
      <td>${esc(r.category)}</td>
      <td><strong>${fmtQty(r.closedQty, r.closedUnit)}</strong></td>
      <td>${esc(r.fractionLabel)}</td>
      <td>${r.salesCount}</td>
      <td><strong>${money(r.revenue)}</strong></td>
      <td>${esc(r.stockLabel)}</td>
      <td><span class="badge ${r.status === 'Sem estoque' ? 'danger' : r.status === 'Baixo estoque' ? 'warn' : ''}">${esc(r.status)}</span></td>
      <td><button class="btn outline" data-pp-detail="${esc(r.key)}">Ver</button></td>
    </tr>`).join('');
    return `
    <div class="analytics-kpi-grid pp-kpi-grid">
      <article class="card analytics-kpi"><div class="analytics-kpi-icon green">${h.icon ? h.icon('box') : ''}</div><div><small>Unidades fechadas vendidas</small><strong>${t.closedTotal.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</strong><span>${periodLabel} • soma das unidades principais</span></div></article>
      <article class="card analytics-kpi"><div class="analytics-kpi-icon teal">${h.icon ? h.icon('tray') : ''}</div><div><small>Fracionado vendido</small><strong>${fracParts.length ? esc(fracParts.join(' + ')) : '0'}</strong><span>kg, L e m somados por grandeza, nunca misturados</span></div></article>
      <article class="card analytics-kpi"><div class="analytics-kpi-icon emerald">${h.icon ? h.icon('chart') : ''}</div><div><small>Faturamento no período</small><strong>${money(t.revenueTotal)}</strong><span>${t.salesCount} venda(s) • ${t.distinctProducts} produto(s) distinto(s)</span></div></article>
      <article class="card analytics-kpi"><div class="analytics-kpi-icon amber">${h.icon ? h.icon('users') : ''}</div><div><small>Produto mais vendido</small><strong>${t.top5.length ? esc(t.top5[0].name) : '—'}</strong><span>${t.top5.length ? money(t.top5[0].revenue) + ' em faturamento' : 'Sem vendas no período'}</span></div></article>
    </div>
    <div class="analytics-grid-3 pp-top-grid">
      <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>10 mais vendidos</h2><p>Por quantidade fechada, sem misturar kg com metro.</p></div></div>${chart}</div>
      <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Top 5 por faturamento</h2><p>Os produtos que mais geraram receita no período.</p></div></div><div class="analytics-summary-list">${top5}</div></div>
      <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Como ler esta aba</h2><p>Sem somar o que não se soma.</p></div></div><div class="analytics-summary-list pp-legend">
        <div><span>Qtd. fechada</span><b>un, saco, caixa…</b></div>
        <div><span>Qtd. fracionada</span><b>kg, g, L, mL ou m</b></div>
        <div><span>Vendas canceladas</span><b>excluídas</b></div>
        <div><span>Período</span><b>${esc(periodLabel)}</b></div>
      </div></div>
    </div>
    <div class="card analytics-report-card">
      <div class="analytics-report-head"><div><h2>Todos os produtos vendidos</h2><p>${agg.rows.length} produto(s) no período selecionado. Clique em “Ver” para abrir o histórico de vendas do produto.</p></div>
      <div class="analytics-report-actions"><button class="btn primary" id="ppExport">Exportar CSV</button></div></div>
      <div class="analytics-table-wrap"><table class="table analytics-table pp-table"><thead><tr><th>Produto</th><th>Categoria</th><th>Qtd. fechada</th><th>Qtd. fracionada</th><th>Nº vendas</th><th>Faturamento</th><th>Estoque atual</th><th>Status</th><th></th></tr></thead><tbody>
      ${rowsHtml || `<tr><td colspan="9"><div class="analytics-empty">Nenhum produto vendido para os filtros atuais. Ajuste o período, a categoria ou a busca.</div></td></tr>`}
      </tbody></table></div>
      <p class="pp-note">Os totais usam apenas vendas do período. Vendas excluídas não aparecem aqui: o sistema não guarda vendas canceladas — ao excluir, o registro some e o estoque é devolvido. A quantidade fechada soma unidades principais (un, saco, caixa…); o fracionado é somado por grandeza (kg, L e m separados).</p>
    </div>`;
  }

  return {
    isSaleCancelled, saleDateISO, lineMode, lineRevenue,
    presetToRange, aggregateProductSales, productSalesHistory,
    buildProductSalesHtml, fractionSummary, stockLabel, stockStatus
  };
});
