// 会長 2026-12-25：クライアントへ出す請求書は内税（税込）に固定。外税（税を足す）の道を作らない。
// LG の例：明細5行・単価 750〜3000・内税。合計は明細の単価の合計（税込）になる。
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {source,extract}=require('./helpers/owner-progress-source.cjs');

const LG_PRICES=[750,1200,1500,2000,3000];
const LG_TOTAL=LG_PRICES.reduce((s,n)=>s+n,0); // 8450（税込）
const LG_PRETAX=Math.round(LG_TOTAL/1.1);      // 7682
const LG_TAX=LG_TOTAL-LG_PRETAX;                // 768

function fixture(issuer){
 const jobs=[{id:'lg',biz:'edit',clientId:'client',title:'LG',subtasks:LG_PRICES.map((p,i)=>({id:'s'+i,title:'本'+(i+1),unitPrice:p,invoiceDate:'2026-11-30'}))}];
 const rows=[];
 const els={};
 const document={
  querySelectorAll:sel=>sel==='#inv-items tr[data-item]'?rows:[],
  getElementById:id=>els[id]||null,
 };
 const c=vm.createContext({S:{jobs,clients:[{id:'client',name:'LG'}]},PBIZ:'edit',window:{},document,jobBiz:j=>j.biz,_withOwnerJobFinance:j=>j,BJOBS:()=>jobs,_canViewFinancials:()=>true,_ownerFinanceLedgersReady:()=>true,LEGACY_FINANCE_CORRECTION_WARNINGS:[],_issuer:()=>Object.assign({name:'Fixture',defaultWithholding:false,paymentTerms:'発行日の翌月末'},issuer||{}),esc:String,secTitle:String,_isOwner:()=>true,today:()=> '2026-11-30',_renderInvoiceEditor:()=>{},_endNextMonth:()=>'2026-12-31',toast:()=>{},bizCfgOf:()=>({label:'other'})});
 for(const n of ['_clientInvoiceJobs','_invoicePrepaid','_invoiceBusinessLabel','_invoiceSubtasks','_invAmt','_invoiceLineName','_subInvoiceDate','_subInvoicedAt','_jobInvDate','_invoiceJobs','openInvoiceEditor','_invFmt','_calcWithholding','_invRecalc','genInvoiceText'])vm.runInContext(extract(n),c);
 // 編集画面の DOM の代わり：行と税の選択欄
 const setRows=prices=>{rows.length=0;prices.forEach(p=>rows.push({querySelector:q=>({'.ii-name':{value:'x'},'.ii-qty':{value:'1'},'.ii-unit':{value:String(p)},'.ii-amt':{textContent:''}})[q]}));};
 const setEl=(id,o)=>{els[id]=Object.assign({textContent:'',style:{}},o);return els[id];};
 return{c,jobs,setRows,setEl,els};
}

test('請求書を作る時の税の既定は、請求元情報の設定に関係なく内税',()=>{
 for(const issuer of [{defaultTax:true},{defaultTax:false},{}]){
  const {c}=fixture(issuer);
  c.openInvoiceEditor('client','2026-11');
  assert.equal(c.window._invDraft.taxMode,'in',JSON.stringify(issuer));
  assert.equal(c.window._invDraft.items.length,5);
  assert.equal(c.window._invDraft.items.reduce((s,i)=>s+i.amount,0),LG_TOTAL);
 }
});

test('LGの例：内税で合計＝明細の単価の合計（税込）・税は足さない',()=>{
 const {c,setRows,setEl,els}=fixture({defaultTax:true});
 c.openInvoiceEditor('client','2026-11');
 setRows(LG_PRICES);setEl('inv-taxmode',{value:'in'});setEl('inv-wh-on',{checked:false});
 for(const id of ['inv-subtotal','inv-tax','inv-wh','inv-total','inv-bigamt','inv-subtotal-lbl','inv-tax-lbl','inv-tax-row','inv-wh-row'])setEl(id);
 c._invRecalc();
 const d=c.window._invDraft;
 assert.equal(d.taxMode,'in');
 assert.equal(d.subtotal,LG_TOTAL);assert.equal(d.total,LG_TOTAL);
 assert.equal(d.tax,LG_TAX);assert.equal(d.preTax,LG_PRETAX);
 assert.notEqual(d.total,LG_TOTAL+Math.floor(LG_TOTAL*0.1),'外税の金額になっていない');
 assert.equal(els['inv-total'].textContent,'¥8,450');assert.equal(els['inv-bigamt'].textContent,'¥8,450');
 assert.equal(els['inv-subtotal-lbl'].textContent,'小計（税込）');
 assert.equal(els['inv-tax-lbl'].textContent,'うち消費税（10%）');
});

test('古い外税の下書き（taxMode が ex）や選択欄が ex でも、内税として計算する',()=>{
 {
  const {c,setRows,setEl}=fixture();
  c.openInvoiceEditor('client','2026-11');
  setRows(LG_PRICES);setEl('inv-taxmode',{value:'ex'});setEl('inv-wh-on',{checked:false});
  c._invRecalc();
  assert.equal(c.window._invDraft.taxMode,'in');assert.equal(c.window._invDraft.total,LG_TOTAL);assert.equal(c.window._invDraft.tax,LG_TAX);
 }
 {
  const {c,setRows,setEl}=fixture();
  c.openInvoiceEditor('client','2026-11');
  c.window._invDraft.taxMode='ex';setRows(LG_PRICES); // 選択欄が無い時は下書きの値を使う
  setEl('inv-wh-on',{checked:false});
  c._invRecalc();
  assert.equal(c.window._invDraft.taxMode,'in');assert.equal(c.window._invDraft.total,LG_TOTAL);
 }
});

test('「なし」を選んでも税を足さない（合計＝明細の合計）',()=>{
 const {c,setRows,setEl}=fixture();
 c.openInvoiceEditor('client','2026-11');
 setRows(LG_PRICES);setEl('inv-taxmode',{value:'none'});setEl('inv-wh-on',{checked:false});
 c._invRecalc();
 assert.equal(c.window._invDraft.taxMode,'none');assert.equal(c.window._invDraft.total,LG_TOTAL);assert.equal(c.window._invDraft.tax,0);
});

test('源泉徴収を差し引く時は税抜（内税を除いた額）を基準にする',()=>{
 const {c,setRows,setEl}=fixture();
 c.openInvoiceEditor('client','2026-11');
 setRows(LG_PRICES);setEl('inv-taxmode',{value:'in'});setEl('inv-wh-on',{checked:true});
 c._invRecalc();
 const wh=Math.floor(LG_PRETAX*0.1021);
 assert.equal(c.window._invDraft.withholding,wh);assert.equal(c.window._invDraft.total,LG_TOTAL-wh);
});

test('テキストでコピーも内税：請求元情報が旧設定（税をON）でも合計は税込のまま',()=>{
 for(const issuer of [{defaultTax:true},{defaultTax:false},{}]){
  const {c}=fixture(issuer);
  const t=c.genInvoiceText('client','2026-11');
  assert.match(t,/小計（税込）　¥8,450/);
  assert.match(t,/うち消費税\(10%\)　¥768/);
  assert.match(t,/合計　¥8,450\n/);
  assert.doesNotMatch(t,/9,295/);
 }
});

test('ソースに外税の道が残っていない（選択肢・税を足す計算・初期ONの設定）',()=>{
 const parts=['openInvoiceEditor','_invRecalc','_renderInvoiceEditor','genInvoiceText','openInvoiceInfo','saveInvoiceInfo','_issuer'].map(extract).join('\n');
 assert.doesNotMatch(parts,/value="ex"/);
 assert.doesNotMatch(parts,/'ex'/);
 assert.doesNotMatch(parts,/外税（/);
 assert.doesNotMatch(parts,/sub\+tax/);
 assert.doesNotMatch(parts,/Math\.floor\(sub\*0\.1\)/);
 assert.doesNotMatch(parts,/defaultTax/);
 assert.doesNotMatch(parts,/ii-deftax/);
 assert.match(extract('openInvoiceEditor'),/taxMode:'in'/);
});

test('編集者側の請求書は元から税込（旧・税別は提出も承認もできない）のまま',()=>{
 const editor=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../editor.html'),'utf8');
 const manager=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../manager-features.js'),'utf8');
 assert.match(editor,/if\(x\.taxInclusive!==true\)return toast\('旧方式の税別請求書は提出できません/);
 assert.match(manager,/if\(next==='承認済み'&&x\.taxInclusive!==true\)return toast\('旧方式の税別請求書は承認できません/);
 assert.ok(source.includes("taxInclusive:true"));
});
