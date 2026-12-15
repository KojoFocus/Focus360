(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Business = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const validationError=message=>Object.assign(new Error(message),{status:400});
  const sum = (rows, key) => rows.reduce((n, row) => n + Number(row[key] || 0), 0);
  function dateRange(from = '', to = '') {
    for (const value of [from, to]) {
      if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw validationError('Choose valid report dates.');
    }
    if (from && to && from > to) throw validationError('The start date must be on or before the end date.');
    return date => Boolean(date) && (!from || date.slice(0, 10) >= from) && (!to || date.slice(0, 10) <= to);
  }
  function duration(delivery) {
    const { leftAt, arrivedAt } = delivery || {};
    if (!leftAt || !arrivedAt) return null;
    const minutes = (Date.parse(arrivedAt) - Date.parse(leftAt)) / 60000;
    return Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes) : null;
  }
  function validateDelivery(value, now = Date.now()) {
    const d = { provider: String(value.provider || ''), location: String(value.location || '').trim(), map: String(value.map || '').trim(), riderName: String(value.riderName || '').trim(), riderContact: String(value.riderContact || '').trim(), leftAt: value.leftAt || '', arrivedAt: value.arrivedAt || '' };
    if(!['','Bolt','Yango','Uber','Other','Customer pickup'].includes(d.provider))throw validationError('Choose a delivery service.');
    for (const key of ['leftAt', 'arrivedAt']) {
      if (d[key]) {
        const time = Date.parse(d[key]);
        if (!Number.isFinite(time)) throw validationError('Enter valid delivery times.');
        if (time > now + 60000) throw validationError('Delivery times cannot be in the future.');
        d[key] = new Date(time).toISOString();
      }
    }
    if (d.arrivedAt && d.leftAt && d.arrivedAt < d.leftAt) throw validationError('Arrival must be at or after departure.');
    return d;
  }
  function applyDelivery(db, sale, input, allocate, now) {
    const d = validateDelivery(input, now);
    if (sale.deliveryTracking?.leftAt && !d.leftAt) throw validationError('A dispatched order must keep its departure time.');
    if (sale.deliveryTracking?.arrivedAt && !d.arrivedAt) throw validationError('A completed delivery must keep its arrival time.');
    if ((d.leftAt || d.arrivedAt) && sale.status !== 'Delivered' && !(sale.allocations || []).length) {
      const allocations = allocate(Number(sale.product), Number(sale.qty));
      if (!allocations) return false;
      sale.allocations = allocations;
    }
    sale.deliveryTracking = d;
    if (d.arrivedAt) sale.status = 'Delivered';
    else if (d.leftAt && sale.status !== 'Delivered') sale.status = 'Out for delivery';
    return true;
  }
  function report(db, from = '', to = '') {
    const includes = dateRange(from, to);
    const sales = db.sales.filter(s => includes(s.date) && !['Draft','Cancelled','Returned'].includes(s.status));
    const expenses = db.expenses.filter(e => includes(e.date));
    // Delivery performance uses the arrival date, or departure date while in transit.
    const deliveries = db.sales.filter(s => includes((s.deliveryTracking?.arrivedAt || s.deliveryTracking?.leftAt || s.date).slice(0, 10)));
    const tracked = deliveries.filter(s => duration(s.deliveryTracking) !== null);
    const productGroups = new Map(), customerGroups = new Map();
    for (const s of sales) {
      const items=s.items?.length?s.items:[{product:s.product,name:s.name,qty:s.qty,price:Number(s.total)/Number(s.qty)}];
      const subtotal=items.reduce((n,i)=>n+Number(i.price)*Number(i.qty),0);
      let allocated=0;
      for(const [index,item] of items.entries()){
        const productKey=item.product??item.name;
        const p=productGroups.get(productKey)||{name:item.name,units:0,sales:0};
        const netCents=Math.round((Number(s.total)-Number(s.delivery||0))*100);
        const itemCents=index===items.length-1?netCents-allocated:subtotal?Math.round(netCents*Number(item.price)*Number(item.qty)/subtotal):0;
        allocated+=itemCents;p.units+=Number(item.qty);p.sales+=itemCents/100;productGroups.set(productKey,p);
      }
      const customerKey = s.customer || 'walk-in';
      const c = customerGroups.get(customerKey) || { name: db.customers.find(c => c.id === s.customer)?.name || 'Walk-in', orders: 0, sales: 0 };
      c.orders++; c.sales += Number(s.total); customerGroups.set(customerKey, c);
    }
    const revenue = sum(sales, 'total'), received = sum(sales, 'paid'), expenseTotal = sum(expenses, 'amount');
    return { from, to, sales, expenses, deliveries, revenue, received, outstanding: revenue - received, expenseTotal,
      orders: sales.length, averageOrder: sales.length ? revenue / sales.length : 0,
      delivered: deliveries.filter(s => s.status === 'Delivered').length,
      inTransit: deliveries.filter(s => s.status === 'Out for delivery').length,
      pending: deliveries.filter(s => s.status === 'Pending').length,
      timedDeliveries: tracked.length,
      averageMinutes: tracked.length ? Math.round(tracked.reduce((n, s) => n + duration(s.deliveryTracking), 0) / tracked.length) : null,
      products: [...productGroups.values()].sort((a, b) => b.sales - a.sales),
      customers: [...customerGroups.values()].sort((a, b) => b.sales - a.sales) };
  }
  function csvCell(value) {
    let text = String(value ?? '');
    // Spreadsheet programs interpret leading formula characters, even in quoted CSV.
    if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function csv(rows) { return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; }
  function exportRows(db, kind, from, to) {
    const r = report(db, from, to);
    if (kind === 'payments') return [['Reference','Order','Payment date','Type','Method','Amount GHS','Opening balance'], ...(db.payments||[]).filter(p=>dateRange(from,to)(p.date)).map(p=>[p.reference,p.sale,p.date,p.kind,p.method,p.amount,p.opening?'Yes':'No'])];
    if (kind === 'stock') return [['Batch','Product','Packed quantity','Unallocated quantity','Lot status','Batch status'], ...db.moves.map(l=>[l.batch,db.products[l.product]?.name,l.qty,l.remaining,l.status,db.batches.find(b=>b.id===l.batch)?.status])];
    const customer = s => db.customers.find(c => c.id === s.customer)?.name || 'Walk-in';
    if (kind === 'sales') return [['Order', 'Order date', 'Customer', 'Product', 'Quantity', 'Sales GHS', 'Paid to date GHS', 'Balance GHS', 'Status', 'Payment method'], ...r.sales.map(s => [s.id, s.date, customer(s), s.name, s.qty, s.total, s.paid, Number(s.total) - Number(s.paid), s.status, s.method])];
    if (kind === 'deliveries') return [['Order', 'Order date', 'Customer', 'Location', 'Status', 'Rider name', 'Rider contact', 'Left at (UTC)', 'Arrived at (UTC)', 'Journey minutes'], ...r.deliveries.map(s => [s.id, s.date, customer(s), db.customers.find(c => c.id === s.customer)?.location, s.status, s.deliveryTracking?.riderName, s.deliveryTracking?.riderContact, s.deliveryTracking?.leftAt, s.deliveryTracking?.arrivedAt, duration(s.deliveryTracking)])];
    if (kind === 'expenses') return [['Date', 'Description', 'Amount GHS'], ...r.expenses.map(e => [e.date, e.name, e.amount])];
    if (kind === 'analysis') return [['Metric', 'Value'], ['From', from || 'All time'], ['To', to || 'All time'], ['Orders', r.orders], ['Recorded sales GHS', r.revenue], ['Paid to date on selected orders GHS', r.received], ['Outstanding GHS', r.outstanding], ['Recorded expenses GHS', r.expenseTotal], ['Average order GHS', r.averageOrder.toFixed(2)], ['Delivered', r.delivered], ['Out for delivery', r.inTransit], ['Pending', r.pending], ['Deliveries with journey times', r.timedDeliveries], ['Average journey minutes', r.averageMinutes ?? ''], [], ['Product', 'Units', 'Sales GHS'], ...r.products.map(p => [p.name, p.units, p.sales]), [], ['Customer', 'Orders', 'Sales GHS'], ...r.customers.map(c => [c.name, c.orders, c.sales]), [], ['Basis', 'Sales use order date. Payments are cumulative on selected orders. Deliveries use arrival date, then departure date, then order date. Expenses use expense date.']];
    throw validationError('Unknown export.');
  }
  return { dateRange, duration, validateDelivery, applyDelivery, report, csv, exportRows };
});
