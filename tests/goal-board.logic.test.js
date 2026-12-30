const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

const read=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');
const html=read('index.html'),sw=read('sw.js'),source=read('goal-board.js');

function load(extra={}){
  const context={console,...extra};context.window=context;
  vm.createContext(context);vm.runInContext(source,context);return context;
}
const L=load().EditflowGoalBoard.logic;
const day=L.dayNum;
const ctx=(today,auto=()=>null)=>({today:day(today),auto});
const evalOf=(nodes,id,today,auto)=>{const ix=L.buildIndex(nodes);return L.evaluate(ix.by.get(id),ix,ctx(today,auto));};
// 見本の木（実在の目標ではない）
const SAMPLE=[
  {id:'gb_mp_sub',kind:'kgi',title:'見本の人数',unit:'人',measure:'level',source:'',startValue:0,target:80000,start:'2026-12-04',end:'2027-12-04',order:1,checkpoints:[{d:'2027-02-04',v:500},{d:'2027-06-04',v:10000}]},
  {id:'gb_mp_short',kind:'kpi',parentId:'gb_mp_sub',title:'見本の回数',unit:'回',measure:'month',source:'',startValue:0,target:9000,start:'2026-12-04',end:'2027-06-30',order:1},
  {id:'gb_ad',kind:'kgi',title:'見本の掛け算',unit:'円',measure:'month',source:'mul',startValue:0,target:8000,start:'2027-01-01',end:'2027-12-31',order:2},
  {id:'gb_ad_ch',kind:'kpi',parentId:'gb_ad',title:'見本の数',unit:'個',measure:'level',source:'',startValue:0,target:4,start:'2027-01-01',end:'2027-12-31',order:1},
  {id:'gb_ad_per',kind:'kpi',parentId:'gb_ad',title:'見本の単価',unit:'円',measure:'month',source:'',startValue:0,target:2000,start:'2027-01-01',end:'2027-12-31',order:2},
  ...L.TEMPLATE,
];
const sub=()=>JSON.parse(JSON.stringify(SAMPLE.find(n=>n.id==='gb_mp_sub')));

test('数字と日付の読み取り',()=>{
  assert.equal(L.parseNum('1,000'),1000);assert.equal(L.parseNum('５００万'),5000000);assert.equal(L.parseNum('1.2億'),120000000);assert.equal(L.parseNum('¥3,000'),3000);
  assert.equal(L.parseNum(''),null);assert.ok(Number.isNaN(L.parseNum('たくさん')));
  assert.equal(L.dayNum('2027-02-30'),null);assert.equal(L.dayStr(day('2027-02-28')+1),'2027-03-01');
  assert.equal(L.dayStr(L.weekStart(day('2026-12-29'))),'2026-12-27','週は日曜始まり');
  const cp=L.parseCheckpoints('2027/6/4 1万\n2027-02-04 500\nだめ');
  assert.deepEqual(JSON.parse(JSON.stringify(cp)),{points:[{d:'2027-02-04',v:500},{d:'2027-06-04',v:10000}],bad:['だめ']});
});

test('計画の線は途中の目標を通り、遅れ・順調を記録した日で判定する',()=>{
  const n=sub();
  assert.equal(L.planAt(n,day('2027-02-04')),500);assert.equal(L.planAt(n,day('2027-06-04')),10000);assert.equal(L.planAt(n,day('2027-12-04')),80000);
  n.logs=[{d:'2027-01-18',v:212}];
  let ev=evalOf([n],n.id,'2027-01-20');
  assert.equal(ev.status,'late');assert.deepEqual([ev.next.v,L.dayStr(ev.next.d)],[500,'2027-02-04']);
  n.logs=[{d:'2027-01-18',v:370}];assert.equal(evalOf([n],n.id,'2027-01-20').status,'on');
  assert.equal(evalOf([n],n.id,'2027-02-10').status,'stale','10日より古い記録で順調と言わない');
  n.logs=[];assert.equal(evalOf([n],n.id,'2027-01-20').status,'norecord');
  n.logs=[{d:'2027-03-01',v:80000}];assert.equal(evalOf([n],n.id,'2027-03-02').status,'done');
  assert.equal(L.dayStr(Math.round(L.planDay(n,500))),'2027-02-04','ガントの塗りは計画上の位置');
});

test('予測は記録が6日以上そろうまで出さない',()=>{
  const n=sub();n.logs=[{d:'2027-01-17',v:200},{d:'2027-01-18',v:260}];
  assert.equal(evalOf([n],n.id,'2027-01-18').forecast,null);
  n.logs=[{d:'2027-01-08',v:100},{d:'2027-01-18',v:200}];
  assert.equal(evalOf([n],n.id,'2027-01-18').forecast,370,'1日10人 × 17日');
});

test('毎月の目標：売上は入金予定の合計で、台帳の読み込み前は0円と出さない',()=>{
  const n={id:'s',kind:'kgi',title:'売上',measure:'month',source:'sales',biz:'all',target:300000,unit:'円',start:'2026-12-01',end:'2027-12-31'};
  const asked=[];let ev=evalOf([n],'s','2027-01-20',(s,b,f,t)=>{asked.push([s,b,L.dayStr(f),L.dayStr(t)]);return 173400;});
  assert.deepEqual(asked[0],['sales','all','2027-01-01','2027-01-31']);assert.equal(ev.value,173400);assert.equal(ev.status,'late');assert.equal(ev.need.gap,126600);assert.equal(ev.tickPct,null);
  assert.equal(evalOf([n],'s','2027-01-20',()=>300000).status,'done');
  ev=evalOf([n],'s','2027-01-20',()=>null);assert.equal(ev.status,'loading');assert.equal(ev.value,null);
  assert.equal(evalOf([{...n,target:null}],'s','2027-01-20',()=>5).status,'notarget');
  assert.equal(evalOf([{...n,start:'2027-02-01'}],'s','2027-01-20',(s,b,f)=>L.dayStr(f)==='2027-02-01'?70000:0).value,70000,'始まる前でも、先に入っている予定は見える');
});

test('掛け算の目標は下の KPI から計算し、内訳の不足を見つける',()=>{
  const all=JSON.parse(JSON.stringify(SAMPLE)),g=id=>all.find(n=>n.id===id);
  assert.equal(evalOf(all,'gb_ad','2027-01-20').status,'norecord','片方でも記録が無ければ計算しない');
  g('gb_ad_ch').logs=[{d:'2027-01-18',v:2}];g('gb_ad_per').logs=[{d:'2027-01-18',v:30000}];
  assert.equal(evalOf(all,'gb_ad','2027-01-20').value,60000);
  assert.equal(L.breakdownGap(g('gb_ad'),L.buildIndex(all)).diff,0,'4 × 2000 = 8000');
  g('gb_ad_ch').target=3;assert.equal(L.breakdownGap(g('gb_ad'),L.buildIndex(all)).diff,2000);
});

test('親子が輪になっても消えず、止まらない',()=>{
  const ix=L.buildIndex([{id:'a',kind:'kpi',title:'a',parentId:'b',source:'sum'},{id:'b',kind:'kpi',title:'b',parentId:'a',source:'sum'},{id:'x',kind:'action',title:'x',parentId:'missing'},{id:'d',kind:'kpi',title:'d',deleted:true}]);
  assert.equal(ix.live.length,3);assert.ok(ix.roots.length>=2);
  assert.equal(L.evaluate(ix.by.get('a'),ix,ctx('2027-01-01')).value,null);
  const lay=L.layoutMap(ix.roots,ix.children,new Set());assert.equal(lay.pos.size,3);
});

test('マップの箱は重ならない',()=>{
  const nodes=JSON.parse(JSON.stringify(SAMPLE));for(let i=0;i<7;i+=1)nodes.push({id:`a${i}`,kind:'action',title:`施策${i}`,parentId:i<4?'gb_mp_short':'gb_sales'});
  const ix=L.buildIndex(nodes),{pos}=L.layoutMap(ix.roots,ix.children,new Set()),b=[...pos.values()];
  assert.equal(b.length,nodes.length);
  b.forEach((p,i)=>b.slice(i+1).forEach(q=>assert.ok(p.x+p.w<=q.x||q.x+q.w<=p.x||p.y+p.h<=q.y||q.y+q.h<=p.y,'overlap')));
});

test('今週の一手は、前の作業待ちと先の予定を出さず、遅れに効く物を先にする',()=>{
  const n=sub();n.logs=[{d:'2027-01-18',v:50}];
  const act=(id,o)=>({id,kind:'action',title:id,parentId:n.id,start:'2027-01-18',end:'2027-02-10',impact:2,effort:2,...o});
  const nodes=[n,act('big',{impact:3,effort:1}),act('small',{impact:1,effort:3}),act('late',{end:'2027-01-19',impact:1}),act('wait',{dependsOn:'big'}),act('far',{start:'2027-03-01',end:'2027-03-05'}),act('fin',{done:true}),act('star',{pinned:true,impact:1,effort:3})];
  const ix=L.buildIndex(nodes),c=ctx('2027-01-20'),evs=new Map(ix.live.map(x=>[x.id,L.evaluate(x,ix,c)]));
  assert.deepEqual(L.nextMoves(ix,evs,c).map(m=>m.node.id),['star','big','late','small']);
  assert.equal(evs.get('wait').status,'blocked');assert.equal(evs.get('late').status,'late');
  assert.ok(L.alerts(ix,evs).some(a=>a.id==='wait'));
});

test('公開の置き場に、会社の目標の数字を書かない',()=>{
  assert.equal(new Set(L.TEMPLATE.map(n=>n.id)).size,L.TEMPLATE.length);
  L.TEMPLATE.forEach(n=>{assert.equal(n.target,null,`${n.title} の目標は空`);assert.equal((n.checkpoints||[]).length,0);});
  assert.equal(evalOf([{...SAMPLE[1],parentId:''}],'gb_mp_short','2027-01-20').next.est,true,'直線で補った値は目安');
});

function page({owner=true,loaded=true,nodes=[],warn=false}={}){
  return load({LEGACY_FINANCE_CORRECTION_WARNINGS:[],S:{goalNodes:nodes,jobs:[
      {id:'j1',status:'完了',subtasks:[{unitPrice:3000,paymentDate:'2027-01-10',paidAt:'2027-01-12'},{unitPrice:4000,paymentDate:'2027-02-10'}]},
      {id:'j2',status:'キャンセル',unitPrice:9999,paymentDate:'2027-01-10'},{id:'j3',status:'進行中',unitPrice:5000,paymentDate:'2027-01-20'},{id:'j4',status:'進行中',unitPrice:7777}]},
    today:()=>'2027-01-20',uid:()=>'u1',save(){},render(){},toast(){},_isOwner:()=>owner,_teamCloudLoaded:loaded,_ownerFinanceLedgersReady:()=>true,_ownerPerformanceSourcesReady:()=>true,_withOwnerJobFinance:j=>j,PORTAL_JOBS:[],SELF_WID:'__self',jobBiz:()=>'edit',
    jobMainIn:j=>(j.subtasks||[]).reduce((a,s)=>a+(s.unitPrice||0),0)||j.unitPrice||0,isJobPaid:j=>!!j.paidAt,
    _profitSubcaseRows:j=>j.subtasks?j.subtasks.map((s,index)=>({index,inAmount:s.unitPrice,outAmount:0,paymentDate:s.paymentDate})):[{index:-1,inAmount:j.unitPrice,outAmount:0,paymentDate:j.paymentDate||''}]}).EditflowGoalBoard;
}
test('画面：オーナー以外と読み込み前は中身を出さず、名前の記号は文字として出す',()=>{
  assert.match(page({owner:false}).renderPage(),/オーナー専用/);assert.match(page({loaded:false}).renderPage(),/読み込み中/);assert.match(page().renderPage(),/目標がまだありません/);
  const evil='<img src=x onerror=alert(1)>',nodes=[{id:'k',kind:'kgi',title:evil,measure:'month',source:'sales',biz:'all',target:10000,unit:'円',start:'2027-01-01',end:'2027-12-31'},{id:'a',kind:'action',title:evil,parentId:'k',start:'2027-01-01',end:'2027-01-31'},{id:'gbr_2027-01-10',kind:'review',week:'2027-01-10',good:evil,snap:[{id:'k',s:'late'}]}],b=page({nodes});
  for(const tab of ['today','map','gantt','review']){b.ui.tab=tab;const out=b.renderPage();assert.doesNotMatch(out,/<img src=x/,tab);assert.match(out,/&lt;img src=x/,tab);}
  b.ui.tab='today';assert.match(b.renderPage(),/¥8,000/,'利益タブと同じ拾い方（キャンセル・入金予定日なしの進行中は入れない）');
  assert.doesNotMatch(JSON.stringify(nodes),/8000/,'金額の実績は保存しない');
  assert.equal(b.value('sales','all','2027-01-01','2027-01-31'),8000);assert.equal(b.value('paid','all','2027-01-01','2027-01-31'),3000);
  nodes[0].unit='<b>';b.ui.tab='map';assert.doesNotMatch(b.renderPage(),/<b><\/b>|万<b>|[0-9]<b>/,'単位の記号も画面を壊さない');
});

test('記録の要る物：0も記録として数え、7日たつか月が替わるまで出さない',()=>{
  const st=(n,t)=>L.recordState(n,day(t)),n={measure:'level',logs:[]};
  assert.equal(st(n,'2026-12-29').due,true);
  n.logs=[{d:'2026-12-29',v:0}];
  assert.equal(st(n,'2026-12-29').due,false,'0を入れたら記録済み');assert.equal(st(n,'2026-12-29').last.v,0);
  assert.equal(st(n,'2027-01-04').due,false);assert.equal(st(n,'2027-01-05').due,true);
  assert.equal(st({...n,measure:'month'},'2027-01-02').due,true,'毎月の合計は、月が替わったら新しい月の分を聞く');
});

test('目標の並び：次の期限が近い順。毎月の目標はその月の末日で比べる。手動はその順を守る',()=>{
  const g=(id,o)=>({id,kind:'kgi',title:id,measure:'level',source:'',unit:'件',target:5,start:'2026-12-29',...o});
  const nodes=[g('far',{end:'2028-06-30'}),g('b',{end:'2028-02-29',start:'2028-01-01'}),g('a',{end:'2028-02-29'}),g('month',{measure:'month',start:'2027-01-01',end:'2028-12-31'}),g('gate',{end:'2029-01-01',checkpoints:[{d:'2027-06-01',v:2}]}),g('nodate',{end:''}),{id:'act',kind:'action',title:'act',end:'2026-12-30'}];
  const order=()=>{const ix=L.buildIndex(nodes),c=ctx('2026-12-29');return Array.from(L.sortRoots(ix.roots,new Map(ix.live.map(n=>[n.id,L.evaluate(n,ix,c)]))),n=>n.id);};
  assert.deepEqual(order(),['month','gate','a','b','far','nodate','act']);
  ['far','a','month','b','gate'].forEach((id,i)=>{const n=nodes.find(x=>x.id===id);n.byHand=true;n.pos=i+1;});
  assert.deepEqual(order(),['far','a','month','b','gate','nodate','act'],'後から足した目標は最後に付く');
  nodes.forEach(n=>{n.byHand=false;});assert.deepEqual(order(),['month','gate','a','b','far','nodate','act'],'日付順に戻る');
});

const FUTURE={id:'gbf_1',kind:'vision',ym:'2030-04',tod:'asa',createdAt:'2026-12-30T00:00:00Z',a:{where:'見本の家の2階',who:'一人',doing:'窓ぎわで本を読んでいる',see:'朝日が海に光っている',hear:'波の音',smell:'コーヒー',touch:'冷たい',taste:'',feel:'静かな安心\nここまで来た'},say:['毎朝 海を見ている','','私は落ち着いている'],wall:'見本の壁',plan:'見本の対策'};
test('理想の未来：答えの言葉を変えずに文にし、文になっている答えには何も足さない',()=>{
  assert.deepEqual([...L.storyLines(FUTURE)],['2030年4月の朝。','私は今 見本の家の2階にいる。','私は一人でいる。','窓ぎわで本を読んでいる。','朝日が海に光っている。','聞こえるのは 波の音。','コーヒーの匂いがする。','冷たい。','静かな安心。','ここまで来た。']);
  assert.deepEqual([...L.storyLines({...FUTURE,story:'直した文。二つ目'})],['直した文。','二つ目。']);assert.deepEqual([...L.storyLines({a:{}})],[]);
  for(const x of ['海の近く','家族の笑い','深い安心','コーヒーの匂い'])assert.equal(L.isSentence(x),false,x);
  assert.equal(L.answered(FUTURE),9);assert.equal(L.parseYm('2030年13月'),'');assert.equal(L.futureLeft(FUTURE,day('2026-12-30')),'あと3年4か月');assert.equal(L.futureLeft(FUTURE,day('2031-01-01')),'');
});
test('理想の未来：アファメーションは日付で決まる1本。どの端末でも同じで、消した場面は出さない',()=>{
  assert.deepEqual([...L.says(FUTURE)],['私は毎朝 海を見ている','私は落ち着いている']);assert.equal(L.isWish('暮らしたい'),true);assert.equal(L.isWish('暮らしている'),false);
  const d=day('2027-01-01'),a=L.dailySay([FUTURE],d).t,b=L.dailySay([FUTURE],d+1).t;assert.notEqual(a,b);assert.equal(L.dailySay([FUTURE],d+2).t,a);
  assert.equal(L.dailySay([{...FUTURE,deleted:true}],d),null);assert.equal(L.dailySay([],d),null);
});
test('理想の未来：ひたる時間は約2分で、最後まで順に進む',()=>{
  const p=L.soakPlan(FUTURE),total=L.soakTotal(p);assert.ok(total>=100&&total<=125,String(total));assert.equal(L.soakPlan({a:{}}).length,0);
  let last=-1;for(let t=0;t<total+1;t+=0.5){const i=L.soakAt(p,t).i;assert.ok(i===last||i===last+1);last=i;}assert.equal(last,p.length);
});
test('理想の未来：絵の文は本人と実在の人の顔を描かせない・書いていない問いは出さない',()=>{
  const t=L.imagePrompt(FUTURE);assert.match(t,/本人の姿と顔は描かない/);assert.match(t,/特定の人に似せない/);assert.doesNotMatch(t,/味は/);assert.doesNotMatch(t,/undefined|null/);
});
test('理想の未来：目標の木・ガント・要注意・並びに混ざらない。目標が0件でも「未来」は開く',()=>{
  const ix=L.buildIndex([sub(),FUTURE]);assert.equal(ix.live.length,1);assert.equal(ix.by.has('gbf_1'),false);
  const page=(goalNodes,tab)=>{const c=load({S:{goalNodes,jobs:[]},_isOwner:()=>true,_teamCloudLoaded:true,today:()=>'2027-01-20',toast(){},save(){},render(){}});c.EditflowGoalBoard.ui.tab=tab;return c.EditflowGoalBoard.renderPage();};
  assert.match(page([],'future'),/書きはじめる/);assert.doesNotMatch(page([],'future'),/数字を記録/);
  const bad=JSON.parse(JSON.stringify(FUTURE));bad.a.where='<img src=x onerror=1>';const h=page([sub(),bad],'future');assert.doesNotMatch(h,/<img src=x/);assert.match(h,/&lt;img src=x/);
  assert.match(page([sub(),FUTURE],'today'),/class="gb-say"/);assert.match(page([FUTURE],'today'),/目標がまだありません/);
  for(const tab of ['map','gantt','review'])assert.doesNotMatch(page([sub(),FUTURE],tab),/見本の家/,tab);
});
test('理想の未来：壁と対策は一手として1つだけ入り、消した一手は押すまで戻さない',()=>{
  const v=JSON.parse(JSON.stringify({...FUTURE,goalId:'gb_mp_sub'})),S={goalNodes:[sub(),v],jobs:[]};let n=0;
  const c=load({S,today:()=>'2027-01-20',uid:()=>`u${n+=1}`,toast(){},save(){},render(){}}),acts=()=>S.goalNodes.filter(x=>x.kind==='action'&&!x.deleted),A=c.EditflowGoalBoard.actions;
  A.pushMove({id:v.id});A.pushMove({id:v.id});assert.equal(acts().length,1);assert.equal(acts()[0].parentId,'gb_mp_sub');assert.equal(acts()[0].title,'見本の対策');assert.equal(acts()[0].end,'2027-01-26');
  acts()[0].done=true;A.pushMove({id:v.id});assert.equal(acts().length,2);assert.equal(acts().filter(x=>!x.done).length,1);
});
test('理想の未来：絵の中身は共有の台帳に入れず、場面ごとの別の文書に置く',()=>{
  assert.match(source,/collection\('shared'\)\.doc\(`goal_vision_\$\{id\}`\)/);assert.match(source,/now\.img = \{ at \};/);assert.match(source,/IMG_MAX = 700000/);
});
// 見本の入金（実在の案件ではない）
const PAYDAYS=[['2026-12-31',9000],['2027-01-07',1000],['2027-01-15',2000],['2027-01-18',400],['2027-01-31',7000]];
const payAuto=(src,biz,from,to)=>PAYDAYS.filter(([d])=>day(d)>=from&&day(d)<=to).reduce((a,[,v])=>a+v,0);
test('入金の目標：数え始めの日から期限までの入金だけを数え、月末の分と次の期限の分は混ざらない',()=>{
  const g=(id,o)=>({id,kind:'kgi',title:id,unit:'円',measure:'level',source:'sales',biz:'all',start:'2026-12-30',...o}),first=g('p1',{target:6000,end:'2027-01-15',countFrom:'2027-01-01'}),second=g('p2',{target:300,end:'2027-01-20',countFrom:'2027-01-16'});
  const ev=evalOf([first,second],'p1','2026-12-30',payAuto);
  assert.equal(ev.value,3000);assert.equal(ev.status,'late');assert.equal(ev.label,'足りない');assert.deepEqual([ev.need.gap,ev.need.perDay,ev.tickPct],[3000,null,null]);
  const b=evalOf([first,second],'p2','2026-12-30',payAuto);assert.equal(b.value,400);assert.equal(b.status,'done');assert.equal(b.label,'足りる','入る予定の段階で達成と言わない');
  assert.equal(evalOf([{...first,target:3100}],'p1','2026-12-30',payAuto).label,'足りない','少しでも足りなければ足りない');
  assert.equal(evalOf([{...first,start:'2027-01-10'}],'p1','2026-12-30',payAuto).label,'足りない','始める日が先でも 今の不足を出す');
  assert.equal(evalOf([first],'p1','2027-01-16',payAuto).status,'late');assert.equal(evalOf([first],'p1','2027-01-16',payAuto).label,undefined);
  assert.equal(evalOf([g('old',{target:6000,end:'2027-01-15'})],'old','2026-12-30',payAuto).value,12000,'数え始めが空の目標は今までどおり');
  assert.equal(evalOf([{...first,measure:'month'}],'p1','2027-01-02',payAuto).value,10400,'毎月の合計は月ぜんぶを数える');
});
test('入金の目標：数え始めの初期値は月の1日か、同じ月の前の期限の翌日',()=>{
  const g=(end,o)=>({id:end,kind:'kgi',measure:'level',source:'sales',end,...o});
  assert.equal(L.payFrom('2027-01-15',[g('2026-12-31')]),'2027-01-01');assert.equal(L.payFrom('2027-01-20',[g('2027-01-15'),g('2027-01-31')]),'2027-01-16');
  assert.equal(L.payFrom('2027-01-20',[g('2027-01-15',{source:''}),g('2027-01-16',{measure:'month'})]),'2027-01-01','入金と関係ない目標は見ない');assert.equal(L.payFrom('',[]),'');
  assert.equal(L.payFrom('2027-01-31',[g('2027-01-15'),g('2027-01-20')]),'2027-01-01','月末の目標は1か月ぜんぶ');assert.equal(L.payFrom('2027-02-28',[g('2027-02-15')]),'2027-02-01');
});
test('入金の目標：余りだけを同じ月の次の期限へ繰り越す。不足は送らず、二重にも足さない',()=>{
  const g=(id,target,countFrom,end,o)=>({id,kind:'kgi',title:id,unit:'円',measure:'level',source:'sales',biz:'all',start:'2026-12-30',target,countFrom,end,...o}),at=(list,id)=>evalOf(list,id,'2026-12-30',payAuto);
  const a=g('a',1000,'2027-01-01','2027-01-15'),b=g('b',5000,'2027-01-16','2027-01-20'),c=g('c',7000,'2027-01-21','2027-01-25'),all=[a,b,c];
  assert.equal(at(all,'a').value,3000);assert.deepEqual([at(all,'b').value,at(all,'b').carry,at(all,'b').need.gap],[2400,2000,2600],'400円の入金と余り2000円');
  assert.equal(at(all,'c').value,0,'足りなかった期限からは何も来ない');
  assert.equal(at([a,{...b,target:900},c],'c').value,1500,'余りは順に次へ送る');
  assert.equal(at([{...a,target:6000},b],'b').value,400,'前の期限が不足でも 次から引かない');
  assert.equal(at([a,g('d',500,'2027-01-01','2027-01-15'),b],'b').carry,1500,'同じ期限が2つあれば 両方の必要額を引く');
  const m=g('m',20000,'2027-01-01','2027-01-31');assert.deepEqual([at([a,b,m],'m').value,at([a,b,m],'m').carry],[10400,0],'月末の目標には二重に足さない');
  assert.equal(at([g('dec',100,'2026-12-01','2026-12-31'),a],'a').carry,0,'月をまたいでは送らない');
  assert.equal(at([a,{...b,biz:'edit'}],'b').carry,0,'事業が違えば送らない');assert.equal(at([{...a,countFrom:''},b],'b').carry,0);
});
test('入金の目標：カードと詳細に、何を数えたかが出る',()=>{
  const jobs=PAYDAYS.map(([paymentDate,unitPrice],i)=>({id:`j${i}`,status:'進行中',unitPrice,paymentDate})),nodes=[{id:'p1',kind:'kgi',title:'見本',unit:'円',measure:'level',source:'sales',biz:'all',target:6000,start:'2026-12-30',end:'2027-01-15',countFrom:'2027-01-01'},{id:'p2',kind:'kgi',title:'見本2',unit:'円',measure:'level',source:'sales',biz:'all',target:500,start:'2026-12-30',end:'2027-01-25',countFrom:'2027-01-20'}];let modal='';
  const c=load({S:{goalNodes:nodes,jobs},LEGACY_FINANCE_CORRECTION_WARNINGS:[],_isOwner:()=>true,_teamCloudLoaded:true,_ownerFinanceLedgersReady:()=>true,_withOwnerJobFinance:j=>j,jobMainIn:j=>j.unitPrice,jobBiz:()=>'edit',isJobPaid:()=>false,_profitSubcaseRows:j=>[{index:-1,inAmount:j.unitPrice,outAmount:0,paymentDate:j.paymentDate}],today:()=>'2026-12-30',openModalLg:h=>{modal=h;},toast(){},save(){},render(){}}),b=c.EditflowGoalBoard;
  b.ui.tab='today';const h=b.renderPage();assert.match(h,/数える入金日<\/dt><dd>1\/1〜1\/15/);assert.match(h,/¥3,000/);assert.doesNotMatch(h,/¥12,000/);
  nodes[0].target=22704;assert.match(b.renderPage(),/<dt>あと<\/dt><dd>¥19,704</,'足りない額は丸めない');nodes[0].target=6000;
  b.actions.open({id:'p1'});assert.match(modal,/入金予定 2件/);assert.match(modal,/<td>1\/7<\/td><td>1件<\/td><td>¥1,000/);
  b.actions.open({id:'p2'});assert.match(modal,/入金予定は まだありません（次は 1\/31 の ¥7,000）/);
});
test('アプリへの登録',()=>{
  assert.match(html,/\{id:'goalboard',label:'目標管理'/);assert.match(html,/id:'mgmt',label:'経営',views:\['goalboard','bizboard'\]/);assert.match(html,/goalboard:\(\)=>window\.EditflowGoalBoard/);
  assert.match(html,/v==='bizboard'\|\|v==='goalboard'\)return false/,'オーナー以外は開けない');
  assert.match(html,/const TEAM_KEYS=\[[^\]]*'goalNodes'/);assert.match(html,/function defState\(\)\{return\{[\s\S]{0,900}goalNodes:\[\]/);
  assert.match(html,/\['tasks','habits'[^\]]*'goalNodes'[^\]]*\]\.forEach\(k=>\{if\(!Array\.isArray\(S\[k\]\)\)/);
  const v=/const APP_VERSION='([^']+)'/.exec(html)[1];
  for(const f of ['goal-board.js','goal-board.css']){assert.ok(html.includes(`${f}?v=${v}`),f);assert.equal(sw.split(`'./${f}'`).length-1,2,`${f} は必須の事前保存にも入る`);}
});
