const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const CRM=require('../public/crm');

function browser(select){
  const nodes=new Map(),notices=[],commands=[];
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:'',textContent:'',hidden:false,disabled:false,
      focus(){},querySelectorAll(){return [];},dispatchEvent(event){this['on'+event.type]?.(event);}});
    return nodes.get(id);
  };
  const db={customers:[{id:'c1',name:'Existing customer',phone:'0540000001',location:'Accra'}],products:[{name:'Honey',price:70,stock:10}]};
  const context=vm.createContext({CRM,db,$:node,navigator:select?{contacts:{select}}:{},isSecureContext:true,Event,
    esc:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    notice:message=>notices.push(message),money:value=>String(value),row:()=>'',field:()=>'',select:()=>'',
    today:()=> '2026-12-15',form:(title,body,submit)=>{context.body=body;context.submit=submit;node('field-customer').value='';},
    runCommand:async(action,payload)=>{commands.push({action,payload});return {id:'o1',customerId:'c2'};}});
  for(const file of ['customers','operations'])vm.runInContext(fs.readFileSync('public/'+file+'.js','utf8'),context);
  // Full total rendering is independent of contact selection and needs the rest of the app DOM.
  vm.runInContext('updateOrderTotal=()=>{}',context);
  return {context,node,notices,commands,db};
}

test('phone contacts request only one selected name and phone; cancellation and unavailable browsers preserve entries',async()=>{
  let request;
  const contact={name:['Phone customer'],tel:['0540000002']};
  const h=browser(async(...args)=>{request=args;return [contact];});
  assert.equal(await h.context.pickPhoneContact(),contact);
  assert.deepEqual(Array.from(request[0]),['name','tel']);assert.equal(request[1].multiple,false);
  assert.equal(h.commands.length,0);
  const unsupported=browser();unsupported.node('field-newName').value='Unsaved name';
  await unsupported.context.importOrderContact();assert.equal(unsupported.node('field-newName').value,'Unsaved name');assert.match(unsupported.notices[0],/unavailable/);
  for(const result of [async()=>[],async()=>{throw Object.assign(Error('Cancelled'),{name:'AbortError'});}]){
    const cancelled=browser(result);cancelled.node('field-newPhone').value='0200000000';
    await cancelled.context.importOrderContact();assert.equal(cancelled.node('field-newPhone').value,'0200000000');assert.equal(cancelled.notices.length,0);assert.equal(cancelled.commands.length,0);
  }
});

test('imported order contacts can choose among numbers and reuse the matching customer when submitted',async()=>{
  const h=browser(async()=>[{name:['Phone name'],tel:['0540000002','+233 54 000 0001']}]);
  h.context.sale();await h.context.importOrderContact();
  assert.equal(h.node('field-customer').value,'__new__');assert.equal(h.node('field-newName').value,'Phone name');assert.equal(h.node('field-newPhone').value,'0540000002');
  assert.match(h.node('phone-contact-numbers').innerHTML,/Choose a phone number/);assert.equal(h.commands.length,0,'Picking a contact must not save a profile or order');
  h.node('phone-contact-number').value='+233 54 000 0001';h.node('phone-contact-number').onchange();
  assert.match(h.node('order-customer-match').textContent,/Existing customer/);
  await h.context.submit({customer:'__new__',newName:'Phone name',newPhone:h.node('field-newPhone').value});
  assert.equal(h.commands[0].action,'sale.create');assert.equal(h.commands[0].payload.values.newCustomer.phone,'+233 54 000 0001');
});

test('search matches phone formats, escapes contact text, and typed details become a new customer',()=>{
  const h=browser();h.context.sale();h.context.searchOrderCustomers('+233540000001');
  assert.match(h.node('order-customer-results').innerHTML,/Existing customer/);
  h.context.selectOrderCustomer(0);assert.equal(h.node('field-customer').value,'c1');
  h.context.clearOrderCustomer();h.context.searchOrderCustomers('Unknown');
  assert.equal(h.node('field-customer').value,'');assert.match(h.node('order-customer-results').innerHTML,/No matching/);
  h.context.orderStep(1);assert.match(h.node('form-error').textContent,/Choose a customer/);
  h.node('order-customer-search').value='New caller';h.context.newOrderCustomer();assert.equal(h.node('field-newName').value,'New caller');assert.equal(h.node('order-new-customer').disabled,false);
  h.node('order-customer-search').value='0540000003';h.context.newOrderCustomer();assert.equal(h.node('field-newPhone').value,'0540000003');assert.equal(h.node('field-newName').value,'');
  h.db.customers[0].name='<img src=x onerror=alert(1)>';h.context.searchOrderCustomers('');assert.doesNotMatch(h.node('order-customer-results').innerHTML,/<img/);
});

test('import into a new customer form retains editable fields and handles missing contact data and picker errors',async()=>{
  const h=browser(async()=>[{name:['Imported customer'],tel:['0200000004']}]);
  h.context.addCustomer();await h.context.importCustomerDetails();
  assert.equal(h.node('field-name').value,'Imported customer');assert.equal(h.node('field-phone').value,'0200000004');assert.equal(h.commands.length,0);
  h.context.fillPhoneContact({name:[],tel:[]},'field-name','field-phone');assert.equal(h.node('field-phone').value,'');assert.match(h.notices.at(-1),/did not share a phone number/);
  const denied=browser(async()=>{throw Object.assign(Error('Denied'),{name:'NotAllowedError'});});await denied.context.pickPhoneContact();assert.match(denied.notices[0],/manually/);
});
