let reportFrom='',reportTo='';
function setReportRange(){
  const from=$('report-from').value,to=$('report-to').value;
  try{Business.dateRange(from,to)}catch(e){alert(e.message);return}
  reportFrom=from;reportTo=to;render();
}
function resetReportRange(){reportFrom='';reportTo='';render()}
function exportReport(kind){
  const params=new URLSearchParams({from:reportFrom,to:reportTo});
  downloadFile('/api/reports/'+kind+'?'+params,'Focus-Honey-'+kind.replace('.',`-${reportFrom||'all'}-${reportTo||'all'}.`));
}
function analysisBars(items,countKey){
  const max=Math.max(0,...items.map(x=>x.sales));
  return items.length?`<div class="analysis-bars">${items.map(p=>`<div><div class="analysis-label"><div>${esc(p.name)} <span class="muted">${p[countKey]} ${countKey==='units'?'units':'orders'}</span></div><strong>${money(p.sales)}</strong></div><div class="analysis-bar" aria-hidden="true"><span style="width:${max?p.sales/max*100:0}%"></span></div></div>`).join('')}</div>`:'<div class="empty">No sales in this period.</div>';
}
function reportsView(){
  const r=Business.report(db,reportFrom,reportTo);
  return `<form class="report-filters" onsubmit="event.preventDefault();setReportRange()"><div><label for="report-from">From</label><input id="report-from" type="date" value="${esc(reportFrom)}"></div><div><label for="report-to">To</label><input id="report-to" type="date" value="${esc(reportTo)}"></div><button type="submit" class="primary">Apply dates</button><button type="button" onclick="resetReportRange()">All time</button></form><p class="muted">Showing ${reportFrom||reportTo?esc(reportFrom||'the beginning')+' to '+esc(reportTo||'today'):'all time'} · ${r.orders} orders</p><div class="cards">${card('Recorded sales',money(r.revenue))}${card('Paid to date',money(r.received))}${card('Outstanding',money(r.outstanding))}${card('Recorded expenses',money(r.expenseTotal))}</div>`+
    panel('Download reports',`<div class="actions">${btn('Summary PDF',"exportReport('summary.pdf')",true)}${btn('Sales CSV',"exportReport('sales.csv')")}${btn('Deliveries CSV',"exportReport('deliveries.csv')")}${btn('Expenses CSV',"exportReport('expenses.csv')")}${btn('Analysis CSV',"exportReport('analysis.csv')")}${btn('Payments CSV',"exportReport('payments.csv')")}${btn('Stock CSV',"exportReport('stock.csv')")}</div><p class="report-note">Order, expense and payment downloads use the applied dates; stock is a current snapshot. Draft, cancelled and returned orders are excluded from sales. CSV files open in Excel and other spreadsheet apps.</p>`)+
    panel('Sales analysis',row('Orders',r.orders,money(r.averageOrder)+' average order')+row('Top product',esc(r.products[0]?.name||'No sales'),r.products[0]?money(r.products[0].sales):'')+row('Top customer',esc(r.customers[0]?.name||'No sales'),r.customers[0]?money(r.customers[0].sales):''))+
    `<div class="grid">${panel('Sales by product',analysisBars(r.products,'units'))}${panel('Sales by customer',analysisBars(r.customers,'orders'))}</div>`+
    panel('Delivery analysis',`<div class="cards">${card('Delivered',r.delivered)}${card('Out for delivery',r.inTransit)}${card('Pending',r.pending)}${card('Average journey',r.averageMinutes===null?'—':r.averageMinutes+' min')}</div><p class="report-note">Journey average includes ${r.timedDeliveries} ${r.timedDeliveries===1?'delivery':'deliveries'} with both departure and arrival recorded.</p>`)+
    `<p class="report-note">Sales use the order date. Paid to date is cumulative on those orders. Deliveries use the arrival date, then departure date, then order date (UTC). Expenses use their recorded date. Purchase costs and stock valuation are excluded; these totals are not profit.</p>`+
    crmReportsPanel()+panel('Business backup',btn('Download backup (JSON)','backup()'));
}
