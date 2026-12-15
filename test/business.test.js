const { test } = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../public/business');
const CRM = require('../public/crm');
const State = require('../lib/state');
const path = require('node:path');
const { salePdf, reportPdf } = require('../lib/pdf');
const { createServer } = require('../server');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  return { customers: [{ id: 'c', name: 'Ama, "Honey"', location: 'Accra' }], sales: [
    { id: 'FH-1', customer: 'c', date: '2026-12-01', total: 140, paid: 70, name: '500 ml', qty: 2, product: '0', status: 'Pending', allocations: [] },
    { id: 'FH-2', customer: 'c', date: '2026-11-30', total: 70, paid: 70, name: '500 ml', qty: 1, product: '0', status: 'Delivered', deliveryTracking: { riderName: 'Kojo', riderContact: '0200000000', leftAt: '2026-12-01T10:00:00Z', arrivedAt: '2026-12-01T10:25:00Z' } }
  ], expenses: [{ date: '2026-12-01', name: 'Packaging', amount: 10 }], products: [], batches: [], moves: [], suppliers: [], campaigns: [], settings: { lead: 3 } };
}
test('dispatch allocates once; arrival and corrections do not consume stock again', () => {
  const db = fixture(), s = db.sales[0]; let calls = 0;
  const allocate = (p, q) => { calls++; assert.equal(q, 2); return [{ batch: 'B1', qty: q }]; };
  const rider = { riderName: ' Kojo ', riderContact: '0200000000', leftAt: '2026-12-01T09:00' };
  Business.applyDelivery(db, s, { riderName: 'Kojo' }, allocate);
  assert.equal(calls, 0); assert.equal(s.status, 'Pending');
  Business.applyDelivery(db, s, rider, allocate);
  assert.equal(s.status, 'Out for delivery'); assert.equal(calls, 1);
  Business.applyDelivery(db, s, { ...rider, arrivedAt: '2026-12-01T09:45' }, allocate);
  assert.equal(s.status, 'Delivered'); assert.equal(calls, 1);
  assert.equal(Business.duration(s.deliveryTracking), 45);
  assert.equal(s.deliveryTracking.riderName, 'Kojo');
  assert.throws(() => Business.applyDelivery(db, s, rider, allocate), /keep its arrival/);
});
test('invalid chronology and future times cannot change an order', () => {
  const db = fixture(), s = db.sales[0], before = JSON.stringify(s);
  const allocate = () => { throw Error('must not allocate'); };
  for (const input of [
    { leftAt: 'not a time' },
    { riderName: 'Kojo', riderContact: '020', leftAt: '2026-12-01T10:00Z', arrivedAt: '2026-12-01T09:00Z' },
    { riderName: 'Kojo', riderContact: '020', leftAt: '2099-01-01T09:00Z' }
  ]) assert.throws(() => Business.applyDelivery(db, s, input, allocate));
  assert.equal(JSON.stringify(s), before);
  assert.equal(Business.applyDelivery(db,s,{riderName:'Kojo',riderContact:'020',leftAt:'2026-12-01T09:00Z'},()=>null),false);
  assert.equal(JSON.stringify(s), before);
});

test('delivery rider details and individual timestamps are optional',()=>{
  const departure=Business.validateDelivery({leftAt:'2026-12-01T09:00Z'});
  assert.equal(departure.riderName,'');assert.equal(departure.riderContact,'');
  const arrival=Business.validateDelivery({arrivedAt:'2026-12-01T09:30Z',provider:'Bolt'});
  assert.equal(arrival.leftAt,'');assert.equal(arrival.provider,'Bolt');assert.equal(Business.duration(arrival),null);
  const db=fixture();let allocated=0;Business.applyDelivery(db,db.sales[0],arrival,()=>{allocated++;return [{batch:'b1',qty:2}]});assert.equal(allocated,1);assert.equal(db.sales[0].status,'Delivered');
});
test('date filters include boundaries and delivery activity independent of order date', () => {
  const r = Business.report(fixture(), '2026-12-01', '2026-12-01');
  assert.equal(r.orders, 1); assert.equal(r.revenue, 140); assert.equal(r.received, 70);
  assert.equal(r.outstanding, 70); assert.equal(r.expenseTotal, 10);
  assert.equal(r.delivered, 1); assert.equal(r.averageMinutes, 25);
  assert.equal(r.products[0].units, 2); assert.equal(r.customers[0].orders, 1);
  const empty = Business.report(fixture(), '2027-01-01', '2027-01-31');
  assert.equal(empty.revenue, 0); assert.equal(empty.averageMinutes, null);
  assert.throws(() => Business.report(fixture(), '2026-12-02', '2026-12-01'));
  assert.throws(() => Business.dateRange('2026-02-30', ''));
});
test('CSV preserves quoted names and phone numbers and neutralizes formulas', () => {
  assert.match(Business.csv(Business.exportRows(fixture(), 'sales', '', '')), /"Ama, ""Honey"""/);
  const csv = Business.csv([['=SUM(A1:A2)', '+233200000000', '@evil', 'ordinary', 'a\nb']]);
  assert.match(csv, /"'=SUM/); assert.match(csv, /"'\+233/); assert.match(csv, /"'@evil"/);
  assert.match(csv, /"a\nb"/);
});
test('PDF invoice, partial receipt and large report generate valid PDF bytes', async () => {
  const db = fixture();
  for (const type of ['Invoice', 'Receipt']) {
    const bytes = await salePdf(db, db.sales[0], type);
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  }
  await assert.rejects(salePdf(db, { ...db.sales[0], paid: 0 }, 'Receipt'));
  for (let i = 0; i < 70; i++) {
    db.customers.push({id:'long'+i,name:'Customer '+i+' with a long name '.repeat(5)});
    db.sales.push({...db.sales[0],id:'long'+i,customer:'long'+i});
  }
  const bytes = await reportPdf(db, '', '');
  fs.mkdirSync('tmp/pdfs', { recursive: true });
  fs.writeFileSync('tmp/pdfs/long-report.pdf', bytes);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
});
test('frontend renders delivery, report and document flows without changing stored data', () => {
  const nodes = new Map();
  const node = id => nodes.get(id) || (nodes.set(id, { innerHTML: '', open: false, showModal(){this.open=true;}, close(){this.open=false;} }), nodes.get(id));
  const db = fixture();
  const context = vm.createContext({
    document: {getElementById:node}, Business, CRM, console,
    XMLHttpRequest: class { open(){} setRequestHeader(){} send(){this.status=200;this.responseText=JSON.stringify(db);} },
    alert: message => {throw Error(message);}, setTimeout, URLSearchParams
  });
  vm.runInContext(fs.readFileSync('public/app.js','utf8'),context);
  vm.runInContext(fs.readFileSync('public/customers.js','utf8'),context);
  vm.runInContext(fs.readFileSync('public/operations.js','utf8'),context);
  vm.runInContext(fs.readFileSync('public/reports.js','utf8'),context);
  context.fixtureData=State.normalize(db);vm.runInContext('db=fixtureData;render()',context);
  vm.runInContext("go('Sales','Deliveries')",context);
  assert.match(node('main').innerHTML,/Rider/); assert.match(node('main').innerHTML,/25 min/);
  vm.runInContext("deliveryForm('FH-1')",context);
  assert.match(node('modal').innerHTML,/Rider contact/); assert.match(node('modal').innerHTML,/datetime-local/);
  assert.doesNotMatch(node('modal').innerHTML,/name="rider(?:Name|Contact)"[^>]*required/);
  assert.match(node('modal').innerHTML,/Open Bolt/);assert.match(node('modal').innerHTML,/Copy destination/);
  vm.runInContext("go('Sales','Orders')",context);assert.match(node('main').innerHTML,/View order/);assert.match(node('main').innerHTML,/Receipt/);assert.doesNotMatch(node('main').innerHTML,/Return \/ failed delivery/);
  context.deviceState={aliases:{'local-order':'FH-1'}};vm.runInContext("orderDetail('local-order')",context);assert.match(node('modal').innerHTML,/FH-1/);assert.match(node('modal').innerHTML,/Payment history/);
  vm.runInContext("inspect('b1')",context);for(const name of ['moisture','brix','refractiveIndex'])assert.match(node('modal').innerHTML,new RegExp('name="'+name+'"'));
  vm.runInContext("receipt('FH-1','Invoice')",context);
  assert.match(node('modal').innerHTML,/Download PDF/); assert.doesNotMatch(node('modal').innerHTML,/Share text file/);
  vm.runInContext("go('More','Reports')",context);
  assert.match(node('main').innerHTML,/Summary PDF/); assert.match(node('main').innerHTML,/Deliveries CSV/);
});
test('download endpoints return PDF/CSV attachments and reject invalid dates or unpaid receipts', async t => {
  fs.mkdirSync('tmp',{recursive:true});const folder=fs.mkdtempSync(path.resolve('tmp/download-test-'));const dataFile=path.join(folder,'business.json');const fixtureDb=fixture();fixtureDb.sales[0].paid=0;fs.writeFileSync(dataFile,JSON.stringify(fixtureDb));
  const server = createServer({dataFile,auth:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));fs.unlinkSync(dataFile);fs.rmdirSync(folder);});
  const base = 'http://127.0.0.1:'+server.address().port;
  for (const url of ['/api/reports/summary.pdf','/api/reports/sales.csv','/api/reports/deliveries.csv','/api/reports/expenses.csv','/api/reports/analysis.csv']) {
    const res = await fetch(base+url); assert.equal(res.status,200);
    assert.match(res.headers.get('content-disposition'),/attachment/);
    if(url.endsWith('.pdf')) assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    else assert.match(res.headers.get('content-type'),/text\/csv/);
  }
  assert.equal((await fetch(base+'/api/reports/summary.pdf?from=invalid')).status,400);
  assert.equal((await fetch(base+'/api/documents/missing/invoice.pdf')).status,404);
  const db = fixtureDb;
  if(db.sales.length){
    const s=db.sales[0], res=await fetch(base+'/api/documents/'+encodeURIComponent(s.id)+'/invoice.pdf');
    assert.equal(res.status,200); assert.match(res.headers.get('content-type'),/application\/pdf/);
    if(!s.paid)assert.equal((await fetch(base+'/api/documents/'+encodeURIComponent(s.id)+'/receipt.pdf')).status,400);
  }
});
