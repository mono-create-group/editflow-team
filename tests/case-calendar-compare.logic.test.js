const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

const html=fs.readFileSync(path.resolve(__dirname,'..','index.html'),'utf8');
const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');

function functionSource(name){
  const start=html.indexOf(`function ${name}(`);
  assert.notEqual(start,-1,`${name} must be defined`);
  let depth=0,opened=false;
  for(let i=start;i<html.length;i+=1){
    if(html[i]==='{'){depth+=1;opened=true;}
    if(html[i]==='}'&&opened&&--depth===0)return html.slice(start,i+1);
  }
  assert.fail(`${name} must have a complete function body`);
}
// 状態の初期化（保存値の読み込み）の部分。壊れた保存値でも落ちないことを確かめるために、そのまま動かす。
const stateStart=html.indexOf('let CASE_CAL_COMPARE=false;');
assert.ok(stateStart>0,'CASE_CAL_COMPARE must be declared');
const stateEnd=html.indexOf('}catch(_){}\n',stateStart)+'}catch(_){}\n'.length;
const stateSource=html.slice(stateStart,stateEnd);

const PRIO3=[['clientDraftDate','クライアント初稿'],['editorDraftDate','編集者初稿'],['revisionDate','修正日']];
const PRIO1=[['deliveryDate','契約更新日']];
const FUNCTIONS=['esc','_caseCalendarDays','_caseCalendarMonthShift','_priorityDateShift','_caseScheduleToggle','_caseCalendarPane','rProjCalendar','_caseToolbarHtml','_caseModeToggleHtml','_caseBasisIndex','_caseComparePair','_caseSaveCompare','setCaseCalendarCompare','setCaseCalendarCompareBasis','_caseCalendarDrop','_caseScheduleRowRef','_caseScheduleRowTitle','_caseScheduleRowStatus','_caseScheduleRowAssignee','_caseRevisionDateOf','_caseRevisionChip','_caseRevisionButton'];

function makeContext({prio=PRIO3,jobs=[],storage={}}={}){
  const calls=[];
  const context={
    bizCfg:()=>({prio}),today:()=>'2026-12-09',render:()=>calls.push(['render']),
    localStorage:{getItem:key=>(key in storage?storage[key]:null),setItem:(key,value)=>{storage[key]=String(value);}},
    // 行の取り出しは本物（_caseScheduleRows）を使わず、案件の日付の列から作る（この試験は左右比較の見せ方が対象）
    _caseScheduleScopedRows:field=>jobs.map(job=>({type:'job',job,date:job[field]||''})),
    _caseScheduleOpenAction:row=>`openJob(${JSON.stringify(row.job.id)})`,
    _ownerProgressButton:()=>'',_videoCanEdit:()=>true,
    SCOLBG:{},videoStatusLabel:s=>s,
    _caseScheduleSetDate:(ref,field,date)=>calls.push(['setDate',ref.j,field,date]),
    console,
  };
  vm.createContext(context);
  vm.runInContext(`let CASE_CAL_MONTH='2026-12',CASE_CAL_SCOPE='all',PRIO_IDX=0;\n${stateSource}\n${FUNCTIONS.map(functionSource).join('\n')}`,context);
  return{context,calls,run:code=>vm.runInContext(code,context),storage};
}
const job=(over={})=>({id:'j1',title:'山中様 ショート1',status:'編集中',assignee:'編集者A',_source:'legacy',clientDraftDate:'2026-12-14',editorDraftDate:'2026-12-10',...over});
const panes=text=>text.split('<section class="cal-compare-pane"').slice(1);
const dropEvent=ref=>({preventDefault(){},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>ref}});

test('1つ表示は今までどおり：基準ボタンと担当の切り替えがあり、見方の切り替えが足される。落とし先に基準の列名が付く',()=>{
  const{run}=makeContext({jobs:[job()]});
  const out=run('rProjCalendar()');
  assert.doesNotMatch(out,/cal-compare/);
  assert.match(out,/aria-label="カレンダーの見方"[\s\S]*setCaseCalendarCompare\(false\)">1つで見る[\s\S]*setCaseCalendarCompare\(true\)">左右に並べて比較/);
  assert.match(out,/aria-label="表示する初稿日"[\s\S]*aria-label="表示する担当"[\s\S]*社内対応のみ/);
  assert.match(out,/ondrop="_caseCalendarDrop\(event,'2026-12-14','clientDraftDate'\)"/,'既定の基準＝クライアント初稿');
  assert.equal(out.match(/class="case-calendar-toolbar"/g).length,1);
  // 基準を替えれば、その列名になる
  run('PRIO_IDX=1');
  assert.match(run('rProjCalendar()'),/ondrop="_caseCalendarDrop\(event,'2026-12-10','editorDraftDate'\)"/);
});

test('左右比較：同じ案件が左は編集者初稿・右はクライアント初稿の枠に入り、基準ボタンは枠ごと・担当の切り替えは共通',()=>{
  const{run}=makeContext({jobs:[job(),job({id:'j2',title:'山中様 ショート2',clientDraftDate:'',editorDraftDate:'2026-12-11'})]});
  run('setCaseCalendarCompare(true)');
  assert.deepEqual(JSON.parse(JSON.stringify(run('_caseComparePair(bizCfg().prio)'))),[1,0],'既定は 編集者初稿｜クライアント初稿');
  const out=run('rProjCalendar()');
  const[left,right]=panes(out);
  assert.equal(panes(out).length,2);
  assert.match(left,/aria-label="左：編集者初稿カレンダー"/);assert.match(right,/aria-label="右：クライアント初稿カレンダー"/);
  assert.match(left.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/山中様 ショート1/);
  assert.match(left.match(/data-calendar-date="2026-12-11"[\s\S]*?<\/section>/)[0],/山中様 ショート2/);
  assert.match(right.match(/data-calendar-date="2026-12-14"[\s\S]*?<\/section>/)[0],/山中様 ショート1/);
  assert.doesNotMatch(right.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/山中様 ショート1/);
  // 日付未設定は枠ごと：クライアント初稿が空の案件2は右にだけ出る
  assert.match(right,/case-calendar-unset[\s\S]*山中様 ショート2/);
  assert.doesNotMatch(left,/case-calendar-unset/);
  // 落とし先は枠の基準の列名
  assert.match(left,/ondrop="_caseCalendarDrop\(event,'2026-12-14','editorDraftDate'\)"/);
  assert.match(right,/ondrop="_caseCalendarDrop\(event,'2026-12-14','clientDraftDate'\)"/);
  // 1つ表示の基準ボタンは消え、担当の切り替えと月の操作は1組だけ
  assert.doesNotMatch(out,/aria-label="表示する初稿日"/);
  assert.equal((out.match(/aria-label="表示する担当"/g)||[]).length,1);
  assert.equal(out.match(/class="case-calendar-toolbar"/g).length,1);
  assert.match(out,/編集者初稿とクライアント初稿を、同じ月で左右に半分ずつ並べて見比べます/);
  assert.match(left,/cal-compare-count">2件/);assert.match(right,/cal-compare-count">1件/);
});

test('左右比較：修正日の枠では未設定の案件から修正日を入れられ、初稿の枠には修正日の印が出る（枠ごとの基準で決まる）',()=>{
  const{run}=makeContext({jobs:[job({revisionDate:'2026-12-12',id:'jr'}),job({id:'jn',title:'修正中・日付なし',status:'修正中',editorDraftDate:'',clientDraftDate:'',revisionDate:''})]});
  run('setCaseCalendarCompare(true)');run("setCaseCalendarCompareBasis('b',2)");   // 右＝修正日
  assert.deepEqual(JSON.parse(JSON.stringify(run('_caseComparePair(bizCfg().prio)'))),[1,2]);
  const[left,right]=panes(run('rProjCalendar()'));
  assert.match(right,/aria-label="右：修正日カレンダー"/);
  assert.match(right.match(/data-calendar-date="2026-12-12"[\s\S]*?<\/section>/)[0],/山中様 ショート1/);
  assert.doesNotMatch(right,/case-calendar-revision/,'修正日の枠には修正日の印は付けない');
  assert.match(right,/case-calendar-unset[\s\S]*openRevisionDateModal\(/,'修正日の枠の未設定は、修正日の入力へ');
  assert.match(left,/case-calendar-revision/,'初稿の枠には修正日の印が出る');
  assert.match(right,/ondrop="_caseCalendarDrop\(event,'2026-12-14','revisionDate'\)"/);
});

test('左右比較：基準が1つしかない事業では出ない。事業を替えて基準が減っても壊れない',()=>{
  const one=makeContext({prio:PRIO1,jobs:[job({deliveryDate:'2026-12-20'})]});
  one.run('CASE_CAL_COMPARE=true');
  const out=one.run('rProjCalendar()');
  assert.doesNotMatch(out,/cal-compare|左右に並べて比較/);
  assert.match(out,/data-calendar-date="2026-12-20"/);
  // 3つの基準で [2,1] を保存した後に、2つしか無い事業へ替わっても、必ず別々の2つに直る
  const two=makeContext({prio:PRIO3.slice(0,2),jobs:[job()]});
  two.run('CASE_CAL_COMPARE=true;CASE_CAL_PAIR=[2,1]');
  const pair=JSON.parse(JSON.stringify(two.run('_caseComparePair(bizCfg().prio)')));
  assert.equal(pair.length,2);assert.notEqual(pair[0],pair[1]);assert.ok(pair.every(i=>i>=0&&i<2));
  assert.equal(panes(two.run('rProjCalendar()')).length,2);
  two.run('CASE_CAL_PAIR=[0,0]');assert.notEqual(two.run('_caseComparePair(bizCfg().prio)')[0],two.run('_caseComparePair(bizCfg().prio)')[1]);
});

test('左右比較：基準ボタンで左右を切り替え、同じ基準を2つ並べず、見方は記憶され、壊れた保存値でも落ちない',()=>{
  const storage={};
  const a=makeContext({jobs:[job()],storage});
  a.run('setCaseCalendarCompare(true)');
  a.run("setCaseCalendarCompareBasis('b',2)");assert.deepEqual(JSON.parse(JSON.stringify(a.run('CASE_CAL_PAIR'))),[1,2]);
  a.run("setCaseCalendarCompareBasis('a',2)");assert.deepEqual(JSON.parse(JSON.stringify(a.run('CASE_CAL_PAIR'))),[2,1],'同じ基準にすると、反対側が元の基準に入れ替わる');
  assert.deepEqual(JSON.parse(storage.ef_case_cal_compare),{on:true,pair:[2,1]});
  const b=makeContext({jobs:[job()],storage});
  assert.equal(b.run('CASE_CAL_COMPARE'),true);assert.deepEqual(JSON.parse(JSON.stringify(b.run('CASE_CAL_PAIR'))),[2,1]);
  for(const bad of['not json','{"on":true,"pair":"x"}','{"on":"yes","pair":[1]}','null','[1,2]']){
    const c=makeContext({jobs:[job()],storage:{ef_case_cal_compare:bad}});
    assert.doesNotThrow(()=>c.run('rProjCalendar()'),bad);
  }
  assert.equal(makeContext({storage:{ef_case_cal_compare:'{"on":"yes"}'}}).run('CASE_CAL_COMPARE'),false,'true 以外は比較をオンにしない');
  a.run('setCaseCalendarCompare(false)');
  assert.doesNotMatch(a.run('rProjCalendar()'),/cal-compare/);
});

test('左右比較：落とした側の枠の日付だけが動き、知らない列名は今選んでいる基準にする',()=>{
  const{context,run,calls}=makeContext({jobs:[job()]});
  context.__ev=dropEvent(JSON.stringify({t:'job',s:'legacy',j:'j1',u:'',sub:'',pj:'',pu:''}));
  run('setCaseCalendarCompare(true)');
  run("_caseCalendarDrop(__ev,'2026-12-22','editorDraftDate')");
  run("_caseCalendarDrop(__ev,'2026-12-23','clientDraftDate')");
  run("_caseCalendarDrop(__ev,'2026-12-24','revisionDate')");
  run("_caseCalendarDrop(__ev,'2026-12-25')");              // 列名なし → 今選んでいる基準（既定＝クライアント初稿）
  run("_caseCalendarDrop(__ev,'2026-12-26','title')");     // 知らない列名 → 同じく今の基準。title などは書かない
  assert.deepEqual(calls.filter(c=>c[0]==='setDate'),[
    ['setDate','j1','editorDraftDate','2026-12-22'],
    ['setDate','j1','clientDraftDate','2026-12-23'],
    ['setDate','j1','revisionDate','2026-12-24'],
    ['setDate','j1','clientDraftDate','2026-12-25'],
    ['setDate','j1','clientDraftDate','2026-12-26'],
  ]);
  // 案件でないものを落としても何も起きない
  calls.length=0;context.__ev=dropEvent('sns:p1');run("_caseCalendarDrop(__ev,'2026-12-27','editorDraftDate')");
  assert.equal(calls.filter(c=>c[0]==='setDate').length,0);
});

test('左右比較：優先度表と共有の担当切り替えは今までどおり。CSS は左右半分で狭い画面は縦積み',()=>{
  const{run}=makeContext({jobs:[job()]});
  const toggle=run("_caseScheduleToggle(bizCfg().prio,1,'説明')");
  assert.match(toggle,/aria-label="表示する初稿日"/,'優先度表など比較を使わない所では、基準ボタンが今までどおり出る');
  assert.doesNotMatch(run("_caseScheduleToggle(bizCfg().prio,1,'説明',true)"),/aria-label="表示する初稿日"/);
  assert.match(run("_caseScheduleToggle(bizCfg().prio,1,'説明',true)"),/aria-label="表示する担当"/);
  assert.match(css,/\.cal-compare\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css,/\.cal-compare \.owner-progress-action,\.cal-compare \.case-revision-action\{display:none\}/,'半分の幅では、案件の小ボタン（ステータス変更・修正日）は出さない');
  assert.match(css,/@media\(max-width:820px\)\{\.cal-compare\{grid-template-columns:1fr\}\}/);
  assert.match(functionSource('rProjPriority'),/_caseScheduleToggle\(/);
});
