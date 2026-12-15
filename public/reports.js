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
function exportSelectedReport(){const kind=$('report-download').value;if(kind.startsWith('crm/')){const name=kind.slice(4);downloadFile('/api/crm/'+name+'.csv','Focus-Honey-'+name+'.csv');}else exportReport(kind);}
function reportsView(){
  const r=Business.report(db,reportFrom,reportTo);
  return `<form class="report-filters" onsubmit="event.preventDefault();setReportRange()"><div><label for="report-from">From</label><input id="report-from" type="date" value="${esc(reportFrom)}"></div><div><label for="report-to">To</label><input id="report-to" type="date" value="${esc(reportTo)}"></div><button type="submit" class="primary">Apply dates</button><button type="button" onclick="resetReportRange()">All time</button></form><p class="muted">Showing ${reportFrom||reportTo?esc(reportFrom||'the beginning')+' to '+esc(reportTo||'today'):'all time'} · ${r.orders} orders</p><div class="cards">${card('Recorded sales',money(r.revenue))}${card('Paid to date',money(r.received))}${card('Outstanding',money(r.outstanding))}${card('Recorded expenses',money(r.expenseTotal))}</div>`+
    `<div class="actions report-downloads">${btn('Summary PDF',"exportReport('summary.pdf')",true)}</div>`+
    panel('Sales by product',analysisBars(r.products,'units'))+
    detailsPanel('More sales details',row('Orders',r.orders)+row('Average order',money(r.averageOrder))+panel('Sales by customer',analysisBars(r.customers,'orders')))+
    detailsPanel('Delivery totals',row('Delivered',r.delivered)+row('On the way',r.inTransit)+row('Pending',r.pending)+row('Average journey',r.averageMinutes===null?'Not recorded':r.averageMinutes+' min')+`<p class="muted">Based on ${r.timedDeliveries} deliveries with departure and arrival times.</p>`)+
    detailsPanel('Customer totals',crmReportsPanel())+
    detailsPanel('Download a spreadsheet',`<label for="report-download">Report</label><select id="report-download">${[['sales.csv','Sales CSV'],['payments.csv','Payments CSV'],['deliveries.csv','Deliveries CSV'],['expenses.csv','Expenses CSV'],['stock.csv','Stock CSV'],['analysis.csv','Analysis CSV'],['crm/customers','Customers CSV'],['crm/enquiries','Enquiries CSV'],['crm/followups','Follow-ups CSV'],['crm/feedback','Feedback CSV']].map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select><div class="actions crm-spaced">${btn('Download','exportSelectedReport()')}</div><p class="muted">Uses the dates above. Stock and customer reports show all current records.</p>`)+
    detailsPanel('About these figures','<p class="report-note">Sales use the order date and exclude drafts, cancelled and returned orders. Paid to date is cumulative on those orders. Deliveries use arrival, departure, then order date (UTC). Expenses use their recorded date. Purchase costs and stock valuation are excluded; these totals are not profit.</p>');
}
