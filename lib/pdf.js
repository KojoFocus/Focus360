const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const Business = require('../public/business');
const money = value => 'GHS ' + Number(value || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function setup(title) {
  const doc = new PDFDocument({ size: 'A4', margin: 54, bufferPages: true, info: { Title: title, Author: 'Focus Honey' } });
  const brandAssets = path.join(__dirname, '../public/assets/brand');
  const fonts = [
    [path.join(brandAssets, 'inter-400.ttf'), path.join(brandAssets, 'inter-600.ttf')],
    ['C:/Windows/Fonts/arial.ttf', 'C:/Windows/Fonts/arialbd.ttf'],
    ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']
  ].find(pair => pair.every(file => fs.existsSync(file)));
  doc.registerFont('Regular', fonts ? fonts[0] : 'Helvetica');
  doc.registerFont('Bold', fonts ? fonts[1] : 'Helvetica-Bold');
  doc.registerFont('Display', path.join(brandAssets, 'playfair-display-400.ttf'));
  doc.font('Regular').fillColor('#1f1f1f');
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  return { doc, result };
}
function heading(doc, title, reference, date) {
  doc.save().rect(54, 48, 78, 66).fill('#1f1f1f').restore();
  doc.image(path.join(__dirname, '../public/assets/brand/logo.png'), 62, 55, { fit: [62, 52] });
  doc.font('Bold').fontSize(11).fillColor('#1f1f1f').text('Focus Honey', 152, 52);
  doc.font('Regular').fontSize(9).fillColor('#666660').text('+233 540 484 052', 152, 70);
  doc.text('info@focushoney.com', 152, 84);
  doc.text('www.focushoney.com', 152, 98);
  doc.font('Display').fontSize(30).fillColor('#1f1f1f').text(title, 54, 139);
  doc.moveDown(.4).font('Regular').fontSize(10).fillColor('#666660').text(reference);
  if (date) doc.text(date);
  doc.fillColor('#1f1f1f').moveDown(2);
}
function ensureSpace(doc, height = 50) { if (doc.y + height > 740) doc.addPage(); }
function section(doc, title) {
  ensureSpace(doc, 85);
  doc.moveDown(1).font('Bold').fontSize(12).fillColor('#1f1f1f').text(title).moveDown(.7);
}
function line(doc, label, value, strong = false, gap = 15) {
  doc.font(strong ? 'Bold' : 'Regular').fontSize(strong ? 14 : 10);
  const width = 487, valueWidth = 165;
  const height = Math.max(doc.heightOfString(String(label), { width: width - valueWidth - 18 }), doc.heightOfString(String(value), { width: valueWidth }));
  ensureSpace(doc, height + 18);
  const y = doc.y;
  doc.text(String(label), 54, y, { width: width - valueWidth - 18 });
  doc.text(String(value), 54 + width - valueWidth, y, { width: valueWidth, align: 'right' });
  doc.x = 54; doc.y = y + height + gap;
}
function finish(doc) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.save().moveTo(54, 771).lineTo(541, 771).lineWidth(.6).stroke('#f5d08c').restore();
    doc.font('Regular').fontSize(9).fillColor('#666660').text('www.focushoney.com', 54, 785, { lineBreak: false });
    doc.text(`${i + 1} / ${range.count}`, 475, 785, { lineBreak: false });
  }
  doc.end();
}
async function salePdf(db, sale, type, payment) {
  if (type === 'Receipt' && !payment && Number(sale.paid) <= 0) throw Error('Record a payment before issuing a receipt.');
  const reference = payment?.reference || (type === 'Receipt' ? 'RCP-' : 'INV-') + sale.id;
  const { doc, result } = setup(`${type} ${reference}`);
  const title = type === 'Invoice' && ['Draft','Pending'].includes(sale.status) ? 'Draft invoice' : type;
  heading(doc, title, reference, payment ? `Payment date: ${payment.date}` : `Order date: ${sale.date}`);
  doc.fontSize(9).fillColor('#70756c').text(type === 'Receipt' ? 'RECEIVED FROM' : 'BILL TO').moveDown(.5);
  const customer = db.customers.find(c => c.id === sale.customer);
  doc.fontSize(13).fillColor('#1f1f1f').text(payment?.customerName || sale.invoiceCustomerName || customer?.name || 'Walk-in', { width: 487 });
  const customerLocation=payment ? payment.customerLocation : sale.invoiceCustomerLocation ?? customer?.location;
  if (customerLocation) doc.moveDown(.3).fontSize(10).fillColor('#70756c').text(customerLocation, { width: 487 });
  doc.moveDown(2).fillColor('#242820');
  if (type === 'Invoice') {
    const subtotal = Number(sale.total) + Number(sale.discount || 0) - Number(sale.delivery || 0);
    if (sale.items?.length) for (const item of sale.items) line(doc, `${item.name}  x  ${item.qty}`, money(item.price*item.qty));
    else line(doc, `${sale.name}  x  ${sale.qty}`, money(subtotal));
    if (Number(sale.discount)) line(doc, 'Discount', '- ' + money(sale.discount));
    if (Number(sale.delivery)) line(doc, 'Delivery', money(sale.delivery));
    line(doc, 'Total', money(sale.total), true);
    line(doc, 'Paid to date', money(sale.paid));
    line(doc, 'Balance due', money(Number(sale.total) - Number(sale.paid)), true);
  } else {
    line(doc, 'Order', sale.id);
    line(doc, payment?.opening?'Opening payment balance':payment?'Amount received':'Amount received to date', money(payment?.amount ?? sale.paid), true);
    line(doc, 'Payment method', payment?.method || sale.method || '-');
    if (payment && payment.balanceAfter !== undefined) line(doc, 'Balance after this payment', money(payment.balanceAfter));
    ensureSpace(doc, 65);
    doc.fontSize(9).fillColor('#666660').text(payment?.opening?'Migrated opening balance. The original payment date was not recorded.':payment?'Acknowledgement of this individual payment.':'Cumulative payment acknowledgement for this order.');
  }
  ensureSpace(doc, 55);
  doc.moveDown(2).font('Regular').fontSize(10).fillColor('#70756c').text('Thank you for choosing Focus Honey.');
  finish(doc);
  return result;
}
async function reportPdf(db, from, to) {
  const r = Business.report(db, from, to);
  const { doc, result } = setup('Focus Honey business report');
  const reportLine = (label, value, strong = false) => line(doc, label, value, strong, 10);
  heading(doc, 'Business report', `${from || 'Beginning'} to ${to || 'today'}`, `Generated: ${new Date().toISOString().slice(0, 10)}`);
  section(doc, 'Sales & payments');
  reportLine('Recorded sales', money(r.revenue), true);
  reportLine('Paid to date on selected orders', money(r.received));
  reportLine('Outstanding balance', money(r.outstanding));
  reportLine('Orders', r.orders);
  reportLine('Average order', money(r.averageOrder));
  reportLine('Recorded expenses', money(r.expenseTotal));
  section(doc, 'Delivery performance');
  reportLine('Delivered / In transit / Pending', `${r.delivered} / ${r.inTransit} / ${r.pending}`);
  reportLine('Average journey', r.averageMinutes === null ? 'No timed deliveries' : `${r.averageMinutes} min (${r.timedDeliveries} deliveries)`);
  section(doc, 'Product analysis');
  if (!r.products.length) reportLine('No sales in this period', '-');
  for (const p of r.products) reportLine(`${p.name} (${p.units} units)`, money(p.sales));
  section(doc, 'Customer analysis');
  if (!r.customers.length) reportLine('No customers in this period', '-');
  for (const c of r.customers) reportLine(`${c.name} (${c.orders} orders)`, money(c.sales));
  section(doc, 'Report basis');
  doc.font('Regular').fontSize(9).fillColor('#70756c').text('Sales use the order date. Payments are cumulative amounts on the selected orders, not cash received during the period. Deliveries use the arrival date, then departure date, then order date if neither is recorded (UTC). Expenses use their recorded date. Purchase costs and stock valuation are not included; this is not a profit statement.', { width: 487 });
  finish(doc);
  return result;
}
module.exports = { salePdf, reportPdf };
