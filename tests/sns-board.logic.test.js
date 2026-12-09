const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

const html=fs.readFileSync(path.resolve(__dirname,'..','index.html'),'utf8');
const sw=fs.readFileSync(path.resolve(__dirname,'..','sw.js'),'utf8');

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
// SNS管理表のブロック全体（定数＋関数）。次の節の見出しまでを切り出す。
const blockStart=html.indexOf('// ===SNS管理表===');
const blockEnd=html.indexOf('// ===ドキュメント管理（チーム共有）===');
assert.ok(blockStart>0&&blockEnd>blockStart,'SNS管理表 block must sit before the document section');
const block=html.slice(blockStart,blockEnd);

function makeContext({owner=true,roles=[],plans=[],jobs=[{id:'j1',title:'案件',clientDraftDate:'2026-12-03'}],today='2026-12-09',storage={}}={}){
  const calls=[],form={};
  const context={
    S:{snsPlans:plans,jobs,teamPosts:[]},
    FB_USER:{email:'owner@example.com',displayName:'中村'},
    _isOwner:()=>owner,myRoles:()=>roles,_myEmail:()=>'owner@example.com',
    today:()=>today,uid:()=>`id${calls.length}x${Math.random().toString(36).slice(2,6)}`,
    save:()=>calls.push(['save']),render:()=>calls.push(['render']),
    toast:(message,kind)=>calls.push(['toast',message,kind||'']),
    closeModal:()=>calls.push(['closeModal']),
    openModalLg:markup=>{context.modalHtml=markup;calls.push(['modal']);},
    confirm:()=>context.confirmAnswer,confirmAnswer:true,
    _videoReferenceTabIcon:key=>`<svg data-icon="${key}"></svg>`,
    document:{getElementById:id=>(id in form?{value:form[id]}:null)},
    localStorage:{getItem:key=>(key in storage?storage[key]:null),setItem:(key,value)=>{storage[key]=String(value);}},
    console,
  };
  vm.createContext(context);
  vm.runInContext(`${functionSource('esc')}\n${functionSource('_caseCalendarDays')}\n${functionSource('_caseCalendarMonthShift')}\n${block}`,context);
  return{context,calls,form,run:code=>vm.runInContext(code,context)};
}
const plan=(overrides={})=>({id:'p1',no:1,title:'極寒ラーメン選手権',format:'ショート',platform:'YouTube',account:'MonoPods',phase:'撮影',status:'進行中',owner:'会長',shootDate:'2026-12-10',editDue:'2026-12-12',thumbDue:'',postDate:'2026-12-14',refUrl:'',postUrl:'',notes:'',updatedAt:1,...overrides});

test('SNS管理表は データ・ナビ・ガイド・権限・版の全部に登録されている',()=>{
  assert.match(html,/const TEAM_KEYS=\[[^\]]*'snsPlans'/,'shared/mcapp で共有するため TEAM_KEYS に入る');
  assert.match(html,/function defState\(\)\{return\{[\s\S]{0,800}snsPlans:\[\]/);
  assert.match(html,/\['tasks','habits'[^\]]*'snsPlans'[^\]]*\]\.forEach\(k=>\{if\(!Array\.isArray\(S\[k\]\)\)/,'クラウド取り込み後も配列を保証する');
  assert.match(html,/\{id:'snsboard',label:'SNS管理表',icon:'🗓️'\}/);
  assert.match(html,/snsboard:rSnsBoard,posts:rPosts/);
  assert.match(html,/\{id:'info',label:'共通資料',views:\[[^\]]*'snsboard'\]\}/);
  assert.match(html,/\{label:'共通資料',ids:\[[^\]]*'snsboard'[^\]]*\]\}/);
  assert.match(html,/\n  snsboard:\{purpose:'[^']+',steps:\[/);
  assert.match(html,/\n  snsboard:'[^']+',\n  posts:'投稿日、確認状況/);
  assert.match(html,/\n    snsboard:'<rect /);
  assert.match(html,/'SNSマーケター':\[[^\]]*'snsboard'/);
  const version=html.match(/const APP_VERSION='([^']+)'/)[1];
  assert.equal(sw.match(/const CACHE='mcshanai-([^']+)'/)[1],version,'index.html の版と sw.js のキャッシュ版は同じ');
});

test('予定カレンダーは編集代行の「予定」と同じ部品で、選んだ基準の日付に企画が並ぶ',()=>{
  const{run}=makeContext({plans:[plan(),plan({id:'p2',no:2,title:'削除済み',deleted:true}),plan({id:'p3',no:3,title:'日付なし',postDate:'',shootDate:'',editDue:'',status:'未着手'}),plan({id:'p4',no:4,title:'完了で日付なし',postDate:'',status:'完了'})]});
  const post=run('_snsCalendarHtml()');
  assert.match(post,/class="case-calendar"/);
  assert.match(post,/case-schedule-toggle/);
  assert.match(post,/case-calendar-toolbar/);
  assert.match(post,/2026年12月/);
  // 投稿日基準：12/14 の枠に入る
  const cell14=post.match(/data-calendar-date="2026-12-14"[\s\S]*?<\/section>/)[0];
  assert.match(cell14,/極寒ラーメン選手権/);
  assert.doesNotMatch(post.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  assert.doesNotMatch(post,/削除済み/,'削除した企画は出ない');
  // 日付未設定：完了していない企画だけ
  const unset=post.match(/case-calendar-unset[\s\S]*$/)[0];
  assert.match(unset,/日付なし/);
  assert.doesNotMatch(unset,/完了で日付なし/);
  assert.match(unset,/1件/);
  // 撮影日基準に切り替えると 12/10 に移る
  run('setSnsBasis(1)');
  const shoot=run('_snsCalendarHtml()');
  assert.match(shoot.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  assert.match(shoot,/撮影日を月ごとに表示します/);
});

test('担当「会長のみ」と検索で企画が絞り込まれる',()=>{
  const{run}=makeContext({plans:[plan(),plan({id:'p2',no:2,title:'切り抜き',owner:'AI',postDate:'2026-12-15'})]});
  assert.match(run('_snsCalendarHtml()'),/切り抜き/);
  run("setSnsScope('chair')");
  const chair=run('_snsCalendarHtml()');
  assert.doesNotMatch(chair,/切り抜き/);
  assert.match(chair,/担当が会長の企画だけを表示しています/);
  run("setSnsScope('all');setSnsQuery('切り抜き')");
  const query=run('_snsCalendarHtml()');
  assert.match(query,/切り抜き/);
  assert.doesNotMatch(query,/極寒ラーメン選手権/);
});

test('ドラッグして日付に落とすと、表示中の日付の列だけが変わり、案件には触れない',()=>{
  const jobs=[{id:'j1',title:'案件',clientDraftDate:'2026-12-03'}],before=JSON.stringify(jobs);
  const{run,context,calls}=makeContext({plans:[plan()],jobs});
  run("snsSetDate('p1','postDate','2026-12-20')");
  const p=context.S.snsPlans[0];
  assert.equal(p.postDate,'2026-12-20');
  assert.equal(p.shootDate,'2026-12-10','他の日付は動かない');
  assert.equal(p.editDue,'2026-12-12');
  assert.ok(p.updatedAt>1&&p.updatedBy==='owner@example.com');
  assert.equal(JSON.stringify(context.S.jobs),before,'編集代行の案件は変わらない');
  assert.ok(calls.some(c=>c[0]==='save')&&calls.some(c=>c[0]==='render'));
  // 落とす先は表示基準（撮影日）の列
  run('setSnsBasis(1)');
  run(`_snsDrop({preventDefault(){},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>'sns:p1'}},'2026-12-22')`);
  assert.equal(context.S.snsPlans[0].shootDate,'2026-12-22');
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-20');
  // 違う種類のドラッグ・不正な日付・未知の列は無視
  const n=calls.length;
  run(`_snsDrop({preventDefault(){},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>'{"t":"job"}'}},'2026-12-23')`);
  run("snsSetDate('p1','postDate','2026-13-45x')");
  run("snsSetDate('p1','notes','2026-12-24')");
  assert.equal(calls.length,n);
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-20');
});

test('追加・編集・削除：企画番号は増え続け、削除は元に戻せる形で残り、再利用しない',()=>{
  const{run,context,form,calls}=makeContext({plans:[plan({no:7}),plan({id:'old',no:9,deleted:true})]});
  Object.assign(form,{'sns-id':'','sns-title':' 新企画 ','sns-format':'長尺','sns-platform':'YouTube','sns-account':'MonoPods','sns-phase':'企画','sns-status':'未着手','sns-owner':'会長','sns-shootDate':'2026-12-30','sns-editDue':'','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'https://example.com/ref','sns-postUrl':'','sns-notes':'メモ'});
  run('snsSavePlan()');
  const created=context.S.snsPlans[2];
  assert.equal(created.no,10,'削除済みの9より後の番号');
  assert.equal(created.title,'新企画');
  assert.equal(created.shootDate,'2026-12-30');
  assert.ok(created.id&&created.updatedAt&&created.createdAt==='2026-12-09');
  assert.ok(calls.some(c=>c[0]==='save'));
  // 編集：番号は変わらない
  form['sns-id']=created.id;form['sns-title']='新企画（改）';form['sns-status']='進行中';
  run('snsSavePlan()');
  assert.equal(context.S.snsPlans.length,3);
  assert.equal(context.S.snsPlans[2].no,10);
  assert.equal(context.S.snsPlans[2].title,'新企画（改）');
  assert.equal(context.S.snsPlans[2].status,'進行中');
  // 削除：確認で「いいえ」なら残る。「はい」なら deleted:true（物理削除しない）
  context.confirmAnswer=false;run(`snsDeletePlan('${created.id}')`);
  assert.equal(!!context.S.snsPlans[2].deleted,false);
  context.confirmAnswer=true;run(`snsDeletePlan('${created.id}')`);
  assert.equal(context.S.snsPlans.length,3,'配列から消さない（同期で復活しないよう印を付ける）');
  assert.equal(context.S.snsPlans[2].deleted,true);
  assert.ok(context.S.snsPlans[2].updatedAt>=created.updatedAt);
  assert.equal(JSON.parse(run('JSON.stringify(_snsPlans().map(p=>p.id))')).includes(created.id),false);
});

test('入力の検査：企画名なし・日付の形・URL の形は保存されない',()=>{
  const{run,context,form,calls}=makeContext();
  const base={'sns-id':'','sns-title':'企画','sns-format':'ショート','sns-platform':'YouTube','sns-account':'','sns-phase':'企画','sns-status':'未着手','sns-owner':'未定','sns-shootDate':'','sns-editDue':'','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'','sns-postUrl':'','sns-notes':''};
  for(const bad of[{'sns-title':'  '},{'sns-postDate':'12/14'},{'sns-refUrl':'javascript:alert(1)'},{'sns-postUrl':'ftp://example.com'}]){
    Object.keys(form).forEach(k=>delete form[k]);Object.assign(form,base,bad);
    run('snsSavePlan()');
  }
  assert.equal(context.S.snsPlans.length,0);
  assert.equal(calls.filter(c=>c[0]==='save').length,0);
  assert.equal(calls.filter(c=>c[0]==='toast'&&c[2]==='warn').length,4);
});

test('危ないURLは一覧にリンクとして出さず、文字は全部エスケープされる',()=>{
  const{run}=makeContext({plans:[plan({title:'<img src=x onerror=alert(1)>',refUrl:'javascript:alert(1)',postUrl:'https://example.com/a?x=1&y=2'})]});
  run("SNS_TAB='list'");
  const list=run('_snsListHtml()');
  assert.doesNotMatch(list,/javascript:/);
  assert.doesNotMatch(list,/<img src=x/);
  assert.match(list,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(list,/href="https:\/\/example\.com\/a\?x=1&amp;y=2"[^>]*rel="noopener"/);
  assert.match(list,/12\/14/,'日付は 月/日 で出る');
});

test('権限：編集できるのはオーナーとSNSマーケターだけ。それ以外は追加・変更・削除できない',()=>{
  for(const viewer of[{owner:false,roles:['営業']},{owner:false,roles:[]}]){
    const{run,context,calls}=makeContext({...viewer,plans:[plan()]});
    assert.doesNotMatch(run('rSnsBoard()'),/＋ 企画追加/);
    run("snsOpenModal()");run("snsSetDate('p1','postDate','2026-12-25')");run("snsDeletePlan('p1')");
    assert.equal(context.S.snsPlans[0].postDate,'2026-12-14');
    assert.equal(!!context.S.snsPlans[0].deleted,false);
    assert.equal(calls.some(c=>c[0]==='save'||c[0]==='modal'),false);
  }
  const marketer=makeContext({owner:false,roles:['SNSマーケター'],plans:[plan()]});
  assert.match(marketer.run('rSnsBoard()'),/＋ 企画追加/);
});

test('画面：編集代行の予定と同じ骨組み（上の検索・タブ・見出し）で、予定と一覧を切り替えられる',()=>{
  const{run,context}=makeContext({plans:[plan()]});
  const calendar=run('rSnsBoard()');
  for(const cls of['ref-owner-page','ref-workspace','ref-workspace-topbar','ref-global-tabs','ref-renderer-heading','ref-renderer-content','case-calendar-day'])assert.match(calendar,new RegExp(cls),cls);
  assert.match(calendar,/予定カレンダー/);
  assert.match(calendar,/aria-current="page"[^>]*onclick="setSnsTab\('calendar'\)"/);
  assert.match(calendar,/＋ 企画追加/);
  run("setSnsTab('list')");
  const list=run('rSnsBoard()');
  assert.match(list,/企画一覧/);
  assert.match(list,/<table class="priority-table sns-table">/);
  assert.match(fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8'),/\.priority-table\.sns-table\{min-width:\d+px\}/,'一覧の表の折り返しを止める CSS がある');
  assert.match(list,/極寒ラーメン選手権/);
  run("setSnsTab('x')");
  assert.match(run('rSnsBoard()'),/予定カレンダー/,'不明なタブは予定に戻る');
  // 企画が0件の一覧
  context.S.snsPlans=[];run("setSnsTab('list')");
  assert.match(run('rSnsBoard()'),/企画がまだありません/);
});

test('編集代行の「予定」本体（rProjCalendar・ドラッグ処理）は書き換えていない',()=>{
  assert.match(functionSource('rProjCalendar'),/_caseScheduleScopedRows\(field\)/);
  assert.match(functionSource('_caseCalendarDrop'),/_caseScheduleSetDate\(ref,prioOpts\[pi\]\[0\],date\)/);
  const code=block.replace(/^\s*\/\/.*$/gm,'');
  assert.doesNotMatch(code,/S\.jobs/,'SNS管理表のコードは案件台帳を読まない・書かない');
  assert.doesNotMatch(code,/teamPosts/,'投稿管理のデータにも触れない');
});

// ─── アカウントの切り替え（会長 2026-12-09「アカウントを切り替えられるようにして」） ───
const accountPlans=()=>[
  plan({id:'a1',no:1,title:'モノ1',account:'MonoPods',owner:'会長',postDate:'2026-12-14'}),
  plan({id:'a2',no:2,title:'モノ2',account:'MonoPods',owner:'AI',postDate:'2026-12-15'}),
  plan({id:'b1',no:3,title:'サブ1',account:'サブ垢',owner:'会長',postDate:'2026-12-16'}),
  plan({id:'n1',no:4,title:'名無し1',account:'',owner:'会長',postDate:'2026-12-17'}),
  plan({id:'d1',no:5,title:'消した',account:'消えた垢',owner:'会長',deleted:true,postDate:'2026-12-18'}),
];

test('アカウントの切り替え：件数つきの切り替えが予定にも一覧にも出て、選んだアカウントの企画だけが並ぶ',()=>{
  const{run}=makeContext({plans:accountPlans()});
  const bar=run('_snsAccountBarHtml()');
  assert.match(bar,/aria-label="表示するアカウント"/);
  assert.match(bar,/aria-pressed="true"[^>]*>すべて <small>4<\/small>/,'既定は「すべて」で、削除済みは数えない');
  assert.match(bar,/>MonoPods <small>2<\/small>/);
  assert.match(bar,/>サブ垢 <small>1<\/small>/);
  assert.match(bar,/>未設定 <small>1<\/small>/);
  assert.doesNotMatch(bar,/消えた垢/,'削除した企画だけのアカウントは出さない');
  // 画面全体（予定・一覧のどちらでも）に切り替えが入っている
  assert.match(run('rSnsBoard()'),/sns-account-bar/);
  run("setSnsTab('list')");
  assert.match(run('rSnsBoard()'),/sns-account-bar/);
  // MonoPods を選ぶ
  run("setSnsAccount('MonoPods')");
  assert.equal(run('_snsFiltered().length'),2);
  const list=run('_snsListHtml()');
  assert.match(list,/モノ1/);assert.match(list,/モノ2/);
  assert.doesNotMatch(list,/サブ1|名無し1/);
  run("setSnsTab('calendar')");
  const calendar=run('_snsCalendarHtml()');
  assert.match(calendar,/モノ1/);assert.doesNotMatch(calendar,/サブ1|名無し1/);
  assert.match(run('rSnsBoard()'),/<h2>予定カレンダー <span[^>]*>2件<\/span>/,'見出しの件数も絞った後の数');
  assert.match(run('_snsAccountBarHtml()'),/aria-pressed="true"[^>]*>MonoPods <small>2<\/small>/);
  // アカウント未設定だけを見る
  run("setSnsAccount('__none__')");
  assert.equal(run('JSON.stringify(_snsFiltered().map(p=>p.id))'),'["n1"]');
  // 「すべて」に戻す
  run("setSnsAccount('')");
  assert.equal(run('_snsFiltered().length'),4);
});

test('アカウントの切り替えは担当・検索と一緒に効き、記憶され、無くなったアカウントでは空の画面に取り残されない',()=>{
  const storage={};
  const first=makeContext({plans:accountPlans(),storage});
  first.run("setSnsAccount('MonoPods');setSnsScope('chair')");
  assert.equal(first.run('JSON.stringify(_snsFiltered().map(p=>p.id))'),'["a1"]','アカウント AND 担当');
  first.run("setSnsScope('all');setSnsQuery('モノ2')");
  assert.equal(first.run('JSON.stringify(_snsFiltered().map(p=>p.id))'),'["a2"]','アカウント AND 検索');
  assert.equal(storage.ef_sns_account,'MonoPods','選んだアカウントを端末に覚える');
  // 開き直しても同じアカウント
  const second=makeContext({plans:accountPlans(),storage});
  assert.equal(second.run('SNS_ACCOUNT'),'MonoPods');
  assert.equal(second.run('_snsFiltered().length'),2);
  // 覚えていたアカウントの企画が無い（消した・名前を直した）時は「すべて」として扱う
  const gone=makeContext({plans:accountPlans(),storage:{ef_sns_account:'消えた垢'}});
  assert.equal(gone.run('_snsAccountNow()'),'');
  assert.equal(gone.run('_snsFiltered().length'),4);
  const noneGone=makeContext({plans:accountPlans().filter(p=>p.account),storage:{ef_sns_account:'__none__'}});
  assert.equal(noneGone.run('_snsAccountNow()'),'','未設定の企画が無くなったら「すべて」');
  // アカウントを持つ企画が1件も無ければ切り替えは出さない
  const empty=makeContext({plans:[plan({account:''})]});
  assert.equal(empty.run('_snsAccountBarHtml()'),'');
});

test('アカウントの切り替え：新しい企画は見ているアカウントが最初から入り、別のアカウントで保存したら「すべて」に切り替わる',()=>{
  const{run,context,form,calls}=makeContext({plans:accountPlans()});
  run("setSnsAccount('MonoPods')");
  run('snsOpenModal()');
  assert.match(context.modalHtml,/id="sns-account" value="MonoPods"/,'見ているアカウントが既定');
  run("setSnsAccount('__none__')");run('snsOpenModal()');
  assert.match(context.modalHtml,/id="sns-account" value=""/,'未設定を見ている時は空');
  run("setSnsAccount('MonoPods')");run("snsOpenModal('b1')");
  assert.match(context.modalHtml,/id="sns-account" value="サブ垢"/,'編集では企画自身のアカウント');
  // 同じアカウントで保存：選択は変わらない
  const base={'sns-id':'','sns-title':'新規','sns-format':'ショート','sns-platform':'YouTube','sns-account':'MonoPods','sns-phase':'企画','sns-status':'未着手','sns-owner':'未定','sns-shootDate':'','sns-editDue':'','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'','sns-postUrl':'','sns-notes':''};
  Object.assign(form,base);run('snsSavePlan()');
  assert.equal(run('SNS_ACCOUNT'),'MonoPods');
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='企画を保存しました'));
  // 別のアカウントで保存：画面から消えないよう「すべて」へ
  Object.assign(form,base,{'sns-title':'別垢の企画','sns-account':'サブ垢'});run('snsSavePlan()');
  assert.equal(run('SNS_ACCOUNT'),'');
  assert.ok(calls.some(c=>c[0]==='toast'&&/「すべて」に切り替えました/.test(c[1])));
  assert.match(run('_snsListHtml()'),/別垢の企画/);
});

test('アカウントの切り替え：アカウント名に記号や引用符があっても、画面が壊れず文字として出る',()=>{
  const evil='A"><img src=x onerror=alert(1)>\'';
  const{run}=makeContext({plans:[plan({id:'e1',title:'企画',account:evil}),plan({id:'e2',no:2,title:'もう1つ',account:'MonoPods'})]});
  const bar=run('_snsAccountBarHtml()');
  assert.doesNotMatch(bar,/<img/);
  assert.match(bar,/&lt;img/);
  // 記号入りの名前のボタンも、開始タグの中に本物の引用符が属性の数ぶん（type・class・aria-pressed・onclick の4つ×2）しか無い＝属性の外に出ていない
  const tag=bar.match(/<button[^>]*setSnsAccount\(&quot;A[^>]*>/);
  assert.ok(tag,'記号入りのアカウントのボタンがある');
  assert.equal((tag[0].match(/"/g)||[]).length,8,'属性の引用符が壊れていない');
  assert.doesNotMatch(tag[0].slice(1),/</,'開始タグの中に生の < が無い');
  run(`setSnsAccount(${JSON.stringify(evil)})`);
  assert.equal(run('_snsFiltered().length'),1,'記号入りの名前でも正しく絞れる');
});

// ─── 担当の切り替えは予定にも一覧にも出す（一覧で担当が絞られていることが見えないのを直す） ───
test('担当の切り替えは予定にも一覧にも1つだけ出て、一覧でも「会長のみ」で絞れて、今どちらかが分かる',()=>{
  const{run}=makeContext({plans:[plan({id:'c1',no:1,title:'会長の企画',owner:'会長'}),plan({id:'c2',no:2,title:'AIの企画',owner:'AI',postDate:'2026-12-15'})]});
  const count=html=>(html.match(/aria-label="表示する担当"/g)||[]).length;
  // 予定
  const calendar=run('rSnsBoard()');
  assert.equal(count(calendar),1,'予定に担当の切り替えは1つ');
  assert.match(calendar,/<span>担当<\/span><button[^>]*aria-pressed="true"[^>]*onclick="setSnsScope\('all'\)">すべて<\/button>/);
  assert.doesNotMatch(run('_snsCalendarHtml()'),/表示する担当/,'予定の本体には持たない（共通の位置に1つだけ）');
  // 一覧
  run("setSnsTab('list')");
  let list=run('rSnsBoard()');
  assert.equal(count(list),1,'一覧にも担当の切り替えがある');
  assert.match(list,/会長の企画/);assert.match(list,/AIの企画/);
  run("setSnsScope('chair')");
  list=run('rSnsBoard()');
  assert.match(list,/aria-pressed="true"[^>]*onclick="setSnsScope\('chair'\)">会長のみ<\/button>/,'一覧でも「会長のみ」が選ばれていると見える');
  assert.match(list,/会長の企画/);assert.doesNotMatch(list,/AIの企画/);
  assert.match(list,/<h2>企画一覧 <span[^>]*>1件<\/span>/);
  // 予定でも同じ状態
  run("setSnsTab('calendar')");
  assert.match(run('rSnsBoard()'),/aria-pressed="true"[^>]*onclick="setSnsScope\('chair'\)">会長のみ<\/button>/);
  assert.match(run('rSnsBoard()'),/担当が会長の企画だけを表示しています/);
  // アカウントが1件も無くても担当の切り替えは出る
  const{run:bare}=makeContext({plans:[plan({account:''})]});
  assert.equal(count(bare('rSnsBoard()')),1);
  assert.equal(bare('_snsAccountBarHtml()'),'');
});
