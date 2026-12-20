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

function makeContext({owner=true,roles=[],plans=[],accounts=[],jobs=[{id:'j1',title:'案件',clientDraftDate:'2026-12-03'}],today='2026-12-09',storage={}}={}){
  const calls=[],form={},els={};
  const context={
    S:{snsPlans:plans,snsAccounts:accounts,jobs,teamPosts:[]},
    FB_USER:{email:'owner@example.com',displayName:'中村'},
    _isOwner:()=>owner,myRoles:()=>roles,_myEmail:()=>'owner@example.com',
    today:()=>today,uid:()=>`id${calls.length}x${Math.random().toString(36).slice(2,6)}`,
    save:()=>calls.push(['save']),render:()=>calls.push(['render']),
    toast:(message,kind)=>calls.push(['toast',message,kind||'']),
    closeModal:()=>calls.push(['closeModal']),
    openModalLg:markup=>{context.modalHtml=markup;calls.push(['modal']);},
    confirm:()=>context.confirmAnswer,confirmAnswer:true,
    _videoReferenceTabIcon:key=>`<svg data-icon="${key}"></svg>`,
    // 入力欄は、form の同じ項目に読み書きできる（編集画面の中で値を書き換える処理を試せるように、同じ要素を返す）
    document:{getElementById:id=>{
      if(!(id in form))return null;
      if(!els[id]){const el={};Object.defineProperty(el,'value',{get:()=>form[id],set:v=>{form[id]=v;}});els[id]=el;}
      return els[id];
    }},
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
  assert.match(shoot,/撮影日は企画ごとに複数入ります/);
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
  assert.deepEqual(Array.from(context.S.snsPlans[0].shootDays),['2026-12-10','2026-12-22'],'撮影日は複数日の列なので、落とすと足される（昔の1日も残る）');
  assert.equal(context.S.snsPlans[0].shootDate,'2026-12-10','shootDate には一番早い日が入る');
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
  Object.assign(form,{'sns-id':'','sns-title':' 新企画 ','sns-format':'長尺','sns-platform':'YouTube','sns-account':'MonoPods','sns-phase':'企画','sns-status':'未着手','sns-owner':'会長','sns-shootDays':'2026-12-30','sns-editDue':'','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'https://example.com/ref','sns-postUrl':'','sns-notes':'メモ'});
  run('snsSavePlan()');
  const created=context.S.snsPlans[2];
  assert.equal(created.no,10,'削除済みの9より後の番号');
  assert.equal(created.title,'新企画');
  assert.equal(created.shootDate,'2026-12-30');assert.deepEqual(Array.from(created.shootDays),['2026-12-30']);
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

test('編集代行の「予定」の部品とSNS管理表のコードは混ざらない（SNSは案件台帳を読まない・書かない）',()=>{
  // 編集代行の予定は、日付基準ぶんの部品（_caseCalendarPane）を1つ／左右比較で使う。SNS側はそれを呼ばない。
  assert.match(functionSource('_caseCalendarPane'),/_caseScheduleScopedRows\(field\)/);
  assert.match(functionSource('_caseCalendarDrop'),/_caseScheduleSetDate\(ref,target,date\)/);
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
  // アカウントを持つ企画が1件も無ければ、切り替えの札（すべて・各アカウント）は出さない。編集できる人には「＋ アカウント追加」だけ出す（会長 2026-12-20）
  const empty=makeContext({plans:[plan({account:''})]});
  assert.doesNotMatch(empty.run('_snsAccountBarHtml()'),/aria-pressed|すべて|未設定/);
  assert.match(empty.run('_snsAccountBarHtml()'),/onclick="snsOpenAccountModal\(\)"[^>]*>＋ アカウント追加<\/button>/);
  assert.equal(makeContext({owner:false,plans:[plan({account:''})]}).run('_snsAccountBarHtml()'),'','編集できない人には、切り替える物も追加の入口も無い');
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
  assert.doesNotMatch(bare('_snsAccountBarHtml()'),/aria-pressed/,'アカウントの切り替えの札は出ない（追加の入口だけ）');
});

// ─── 種別（ショート／長尺）を色とラベルで見分ける（会長 2026-12-09「画面上でショートと長尺の企画なのかが一瞬でわかるようにしたい」） ───
test('種別の印：ショート＝ピンク・長尺＝青のラベルと色が、予定のカード・日付未設定・一覧の3か所に付く',()=>{
  const plans=[
    plan({id:'s1',no:1,title:'ショートの企画',format:'ショート',postDate:'2026-12-14'}),
    plan({id:'l1',no:2,title:'長尺の企画',format:'長尺',postDate:'2026-12-15'}),
    plan({id:'o1',no:3,title:'その他の種別',format:'その他',postDate:'2026-12-16'}),
    plan({id:'su',no:4,title:'日付なしショート',format:'ショート',postDate:''}),
    plan({id:'lu',no:5,title:'日付なし長尺',format:'長尺',postDate:''}),
  ];
  const{run}=makeContext({plans});
  const calendar=run('_snsCalendarHtml()');
  // 予定のカード
  assert.match(calendar,/class="case-calendar-item sns-fmt-card-short [^"]*"[^>]*>(?:(?!<\/button>).)*<em class="sns-fmt sns-fmt-short">ショート<\/em><b>ショートの企画<\/b>/s);
  assert.match(calendar,/class="case-calendar-item sns-fmt-card-long [^"]*"[^>]*>(?:(?!<\/button>).)*<em class="sns-fmt sns-fmt-long">長尺<\/em><b>長尺の企画<\/b>/s);
  // 印を付けた種別は、小さい灰色の行には繰り返さない。印が無い種別（その他）は従来どおり行に出す
  assert.match(calendar,/<b>ショートの企画<\/b><span>YouTube ・ 会長<\/span>/);
  assert.match(calendar,/<b>その他の種別<\/b><span>その他 ・ YouTube ・ 会長<\/span>/);
  assert.doesNotMatch(calendar,/<b>その他の種別<\/b>[\s\S]{0,40}sns-fmt-/,'その他には印を付けない');
  assert.doesNotMatch((calendar.match(/<button type="button" class="case-calendar-item [^"]*"[^>]*>(?:(?!<\/button>).)*その他の種別/s)||[''])[0],/sns-fmt-card/);
  // 日付未設定の欄
  assert.match(calendar,/<button type="button" class="sns-fmt-card-short"[^>]*><em class="sns-fmt sns-fmt-short">ショート<\/em><b>日付なしショート<\/b>/);
  assert.match(calendar,/<button type="button" class="sns-fmt-card-long"[^>]*><em class="sns-fmt sns-fmt-long">長尺<\/em><b>日付なし長尺<\/b>/);
  // 一覧
  run("setSnsTab('list')");
  const list=run('_snsListHtml()');
  assert.match(list,/<tr class="sns-row-short" [^>]*>[\s\S]*?<em class="sns-fmt sns-fmt-short">ショート<\/em>/);
  assert.match(list,/<tr class="sns-row-long" [^>]*>[\s\S]*?<em class="sns-fmt sns-fmt-long">長尺<\/em>/);
  assert.match(list,/<tr class="" [^>]*>[\s\S]*?<td>その他<\/td>/,'印の無い種別は文字のまま');
});

test('種別の印：期限切れの赤が優先でも印は残り、CSS に色と上書きの規則がある。種別の文字は必ずエスケープされる',()=>{
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.sns-fmt-short\{[^}]*#fce7f3[^}]*\}/);
  assert.match(css,/\.sns-fmt-long\{[^}]*#dbeafe[^}]*\}/);
  assert.match(css,/\.case-calendar-item\.sns-fmt-card-short\{[^}]*border-left-color:#ec4899/);
  assert.match(css,/\.case-calendar-item\.sns-fmt-card-long\{[^}]*border-left-color:#2563eb/);
  assert.match(css,/\.case-calendar-item\.sns-fmt-card-short\.overdue,\.case-calendar-item\.sns-fmt-card-long\.overdue\{[^}]*var\(--app-danger\)/,'期限切れは赤が勝つ（上書き規則がある）');
  assert.match(css,/tr\.sns-row-short td:first-child\{box-shadow:inset 4px 0 0 #ec4899\}/);
  assert.match(css,/tr\.sns-row-long td:first-child\{box-shadow:inset 4px 0 0 #2563eb\}/);
  const{run}=makeContext({plans:[plan({id:'late',format:'長尺',status:'進行中',postDate:'2026-12-01'}),plan({id:'x',no:2,title:'変な種別',format:'<script>alert(1)</script>',postDate:'2026-12-14'})]});
  const calendar=run('_snsCalendarHtml()');
  assert.match(calendar,/class="case-calendar-item sns-fmt-card-long\s+overdue"[^>]*>(?:(?!<\/button>).)*sns-fmt-long">長尺/s,'期限切れでも長尺の印が付く');
  assert.doesNotMatch(calendar,/<script>/);
  assert.match(calendar,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

// ─── 企画の複製（会長 2026-12-09「企画複製もできるようにしたい」） ───
test('企画の複製：編集画面の「複製」で、中身をコピーした新規の追加画面が開き、保存するまで何も作らず元も変えない',()=>{
  const original=plan({id:'src',no:7,title:'極寒ラーメン選手権',format:'長尺',platform:'TikTok',account:'MonoPods',owner:'会長',phase:'投稿',status:'完了',shootDate:'2026-12-10',editDue:'2026-12-12',thumbDue:'2026-12-12',postDate:'2026-12-14',refUrl:'https://example.com/ref',postUrl:'https://example.com/posted',notes:'毎回ちがうカップ麺'});
  const{run,context,form,calls}=makeContext({plans:[original]});
  const snapshot=JSON.stringify(context.S.snsPlans);
  // 編集画面には「複製」がある。新規の画面には無い
  run("snsOpenModal('src')");
  assert.match(context.modalHtml,/onclick="snsDuplicatePlan\(&quot;src&quot;\)"[^>]*>複製<\/button>/);
  run('snsOpenModal()');
  assert.doesNotMatch(context.modalHtml,/複製<\/button>/);
  // 複製
  calls.length=0;
  run("snsDuplicatePlan('src')");
  const html=context.modalHtml;
  assert.ok(calls.some(c=>c[0]==='closeModal'),'編集画面は閉じる');
  assert.equal(calls.filter(c=>c[0]==='save').length,0,'保存するまで何も作らない');
  assert.equal(JSON.stringify(context.S.snsPlans),snapshot,'元の企画は変わらず、新しい企画もまだ無い');
  assert.match(html,/企画を複製して追加/);
  assert.match(html,/id="sns-id" value=""/,'新しい企画として保存される（編集対象のIDを持たない）');
  assert.match(html,/id="sns-title" value="極寒ラーメン選手権（コピー）"/);
  assert.match(html,/<option value="長尺" selected>/);assert.match(html,/<option value="TikTok" selected>/);
  assert.match(html,/id="sns-account" value="MonoPods"/);
  assert.match(html,/<select id="sns-owner">[^]*?<option value="会長" selected>/);
  assert.match(html,/<select id="sns-phase">[^]*?<option value="企画" selected>/,'工程は最初に戻す');
  assert.match(html,/<select id="sns-status">[^]*?<option value="未着手" selected>/,'状態は最初に戻す');
  for(const key of['shootDays','editDays','editDue','thumbDue','postDate'])assert.match(html,new RegExp(`id="sns-${key}" value=""`),`${key} はコピーしない`);
  assert.match(html,/id="sns-postUrl" value=""/,'投稿URL（元の投稿のリンク）はコピーしない');
  assert.match(html,/id="sns-refUrl" value="https:\/\/example\.com\/ref"/);
  assert.match(html,/毎回ちがうカップ麺<\/textarea>/);
  assert.doesNotMatch(html,/>削除<\/button>|>複製<\/button>/,'複製の画面には削除も複製も無い');
  // 保存すると新しい番号で別の企画になる
  Object.assign(form,{'sns-id':'','sns-title':'極寒ラーメン選手権（コピー）','sns-format':'長尺','sns-platform':'TikTok','sns-account':'MonoPods','sns-phase':'企画','sns-status':'未着手','sns-owner':'会長','sns-shootDays':'','sns-editDue':'','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'https://example.com/ref','sns-postUrl':'','sns-notes':'毎回ちがうカップ麺'});
  run('snsSavePlan()');
  assert.equal(context.S.snsPlans.length,2);
  const copy=context.S.snsPlans[1];
  assert.equal(copy.no,8,'新しい番号');assert.notEqual(copy.id,'src');
  assert.equal(copy.title,'極寒ラーメン選手権（コピー）');
  assert.equal(copy.postUrl,'');assert.equal(copy.postDate,'');
  assert.equal(JSON.stringify(context.S.snsPlans[0]),JSON.stringify(JSON.parse(snapshot)[0]),'元の企画は1文字も変わらない');
});

test('企画の複製：コピーのコピーでも「（コピー）」は重ならず、権限・見つからない・記号入りの名前も安全',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'c1',title:'企画A（コピー）'}),plan({id:'del',no:2,title:'消した',deleted:true}),plan({id:'ev',no:3,title:'"><img src=x onerror=alert(1)>'})]});
  run("snsDuplicatePlan('c1')");
  assert.match(context.modalHtml,/id="sns-title" value="企画A（コピー）"/,'重ねない');
  assert.doesNotMatch(context.modalHtml,/（コピー）（コピー）/);
  run("snsDuplicatePlan('ev')");
  assert.doesNotMatch(context.modalHtml,/<img/);
  assert.match(context.modalHtml,/id="sns-title" value="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;（コピー）"/);
  // 無い企画・削除済みの企画
  context.modalHtml='';calls.length=0;
  run("snsDuplicatePlan('nothing');snsDuplicatePlan('del')");
  assert.equal(context.modalHtml,'');
  assert.equal(calls.filter(c=>c[0]==='toast'&&c[1]==='企画が見つかりません').length,2);
  // 権限が無い人は複製できない
  const denied=makeContext({owner:false,roles:[],plans:[plan({id:'p9'})]});
  denied.run("snsDuplicatePlan('p9')");
  assert.equal(denied.context.modalHtml,undefined);
  assert.ok(denied.calls.some(c=>c[0]==='toast'&&c[1]==='権限がありません'));
  assert.equal(denied.calls.filter(c=>c[0]==='closeModal').length,0);
});

// ─── 左右に並べて比較（会長 2026-12-09「撮影日と投稿日など、異なる日付のカレンダーを真ん中半分で見比べられるようにしたい」） ───
const panes=htmlText=>htmlText.split('<section class="cal-compare-pane"').slice(1);
const dropEvent=raw=>`{preventDefault(){},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>'${raw}'}}`;

test('左右比較：初期は今までどおり1つ表示で、切り替えボタンがあり、日付の落とし先に基準の列名が付く',()=>{
  const{run}=makeContext({plans:[plan()]});
  const single=run('_snsCalendarHtml()');
  assert.doesNotMatch(single,/cal-compare/);
  assert.match(single,/aria-label="カレンダーの見方"[\s\S]*onclick="setSnsCompare\(false\)">1つで見る[\s\S]*onclick="setSnsCompare\(true\)">左右に並べて比較/);
  assert.match(single,/aria-label="表示する日付"/,'1つ表示では今までの基準ボタンがある');
  assert.match(single,/ondrop="_snsDrop\(event,'2026-12-14','postDate'\)"/,'落とし先に今の基準の列名を持たせる');
  assert.equal(single.match(/class="case-calendar-toolbar"/g).length,1);
});

test('左右比較：同じ月を別々の基準で2つ並べ、同じ企画が左は撮影日・右は投稿日の枠に入る',()=>{
  const{run}=makeContext({plans:[plan({id:'a',title:'極寒ラーメン選手権',shootDate:'2026-12-10',postDate:'2026-12-14'}),plan({id:'b',no:2,title:'撮影だけ決まった企画',shootDate:'2026-12-11',postDate:'',status:'未着手'})]});
  run('setSnsCompare(true)');
  const out=run('_snsCalendarHtml()');
  assert.match(out,/<div class="cal-compare">/);
  const[left,right]=panes(out);
  assert.equal(panes(out).length,2);
  assert.match(left,/aria-label="左：撮影日カレンダー"/);assert.match(right,/aria-label="右：投稿日カレンダー"/);
  // 左（撮影日）：12/10 と 12/11
  assert.match(left.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  assert.match(left.match(/data-calendar-date="2026-12-11"[\s\S]*?<\/section>/)[0],/撮影だけ決まった企画/);
  assert.doesNotMatch(left.match(/data-calendar-date="2026-12-14"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  // 右（投稿日）：12/14 だけ。撮影だけ決まった企画は右の「日付未設定」に出て、左の未設定には出ない
  assert.match(right.match(/data-calendar-date="2026-12-14"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  assert.doesNotMatch(right.match(/data-calendar-date="2026-12-10"[\s\S]*?<\/section>/)[0],/極寒ラーメン選手権/);
  assert.match(right,/case-calendar-unset[\s\S]*撮影だけ決まった企画/);
  assert.doesNotMatch(left,/case-calendar-unset/);
  // 1つ表示の基準ボタンは消え、月の操作は1組だけ（左右で同じ月）
  assert.doesNotMatch(out,/aria-label="表示する日付"/);
  assert.equal(out.match(/class="case-calendar-toolbar"/g).length,1);
  assert.equal((out.match(/2026年12月/g)||[]).length,1+2,'見出し1つ＋左右のカレンダー名');
  assert.match(out,/onclick="setSnsCompare\(false\)">1つで見る/);
  // 各枠の落とし先は、その枠の基準の列名を渡す（左に落とせば撮影日・右に落とせば投稿日）
  assert.match(left,/ondrop="_snsDrop\(event,'2026-12-14','shootDays'\)"/);
  assert.match(right,/ondrop="_snsDrop\(event,'2026-12-14','postDate'\)"/);
  // 件数は枠ごと
  assert.match(left,/cal-compare-count">2件/);assert.match(right,/cal-compare-count">1件/);
});

test('左右比較：月の移動は左右いっしょ。枠ごとの基準ボタンで切り替え、同じ基準を2つ並べない',()=>{
  const{run,context}=makeContext({plans:[plan()]});
  const idx=key=>run(`SNS_DATE_FIELDS.findIndex(f=>f[0]==='${key}')`);
  const pair=()=>JSON.parse(JSON.stringify(run('_snsComparePair()')));
  run('setSnsCompare(true)');
  assert.deepEqual(pair(),[idx('shootDays'),idx('postDate')],'既定は 撮影日｜投稿日');
  run('snsShiftMonth(1)');
  const out=run('_snsCalendarHtml()');
  assert.match(out,/2027年1月/);assert.doesNotMatch(out,/2026年12月/);
  assert.equal((out.match(/2027年1月/g)||[]).length,3);
  // 右を「サムネ納期」に
  run(`setSnsCompareBasis('b',${idx('thumbDue')})`);
  assert.deepEqual(pair(),[idx('shootDays'),idx('thumbDue')]);
  assert.match(panes(run('_snsCalendarHtml()'))[1],/aria-label="右：サムネ納期カレンダー"/);
  // 左を、右と同じ「サムネ納期」にすると、右が左の元の基準（撮影日）に入れ替わる
  run(`setSnsCompareBasis('a',${idx('thumbDue')})`);
  assert.deepEqual(pair(),[idx('thumbDue'),idx('shootDays')]);
  // 範囲外・壊れた値でも、必ず別々の2つに直る
  run('SNS_COMPARE_PAIR=[2,2]');{const p=pair();assert.notEqual(p[0],p[1]);}
  run('SNS_COMPARE_PAIR=[9,-4]');{const p=pair();assert.notEqual(p[0],p[1]);}
  run('SNS_COMPARE_PAIR="x"');assert.equal(run('_snsComparePair()').length,2);
  // 基準ボタンは選択中が btn-p・aria-pressed
  run('SNS_COMPARE_PAIR=[1,0]');
  const[left]=panes(run('_snsCalendarHtml()'));
  assert.match(left,new RegExp(`aria-pressed="true" onclick="setSnsCompareBasis\\('a',${idx('shootDays')}\\)">撮影日`));
  assert.match(left,new RegExp(`aria-pressed="false" onclick="setSnsCompareBasis\\('a',${idx('postDate')}\\)">投稿日`));
  assert.ok(context.S.snsPlans.length===1,'見え方を変えても企画のデータは変わらない');
});

test('左右比較：見方は記憶され、保存値が壊れていても落ちず、データには書かない。旧い（添字の）保存値も読める',()=>{
  const storage={};
  const first=makeContext({plans:[plan()],storage});
  const idx=key=>first.run(`SNS_DATE_FIELDS.findIndex(f=>f[0]==='${key}')`);
  first.run('setSnsCompare(true)');first.run(`setSnsCompareBasis('a',${idx('editDue')})`);
  assert.deepEqual(JSON.parse(storage.ef_sns_compare),{on:true,pair:['editDue','postDate']},'保存は列名（基準が増えても添字がずれない）');
  assert.equal(first.calls.filter(c=>c[0]==='save').length,0,'見方の切り替えは企画のデータを保存しない（localStorage だけ）');
  const again=makeContext({plans:[plan()],storage});
  assert.equal(again.run('SNS_COMPARE'),true);
  assert.deepEqual(JSON.parse(JSON.stringify(again.run('_snsComparePair()'))),[idx('editDue'),idx('postDate')]);
  assert.match(again.run('_snsCalendarHtml()'),/aria-label="左：編集納期カレンダー"/);
  // 版 20261209-05 までは添字で保存していた（0=投稿日・1=撮影日・2=編集納期・3=サムネ納期）。基準が増えても同じ基準として読む
  const legacy=makeContext({plans:[plan()],storage:{ef_sns_compare:'{"on":true,"pair":[2,3]}'}});
  assert.deepEqual(JSON.parse(JSON.stringify(legacy.run('_snsComparePair()'))),[idx('editDue'),idx('thumbDue')],'旧い保存値の 2・3 は 編集納期・サムネ納期');
  assert.match(legacy.run('_snsCalendarHtml()'),/aria-label="左：編集納期カレンダー"[\s\S]*aria-label="右：サムネ納期カレンダー"/);
  for(const bad of['not json','{"on":true,"pair":"x"}','{"on":"yes","pair":[1]}','null','[1,2]','{"on":true,"pair":["nothing","ここにない"]}']){
    const broken=makeContext({plans:[plan()],storage:{ef_sns_compare:bad}});
    assert.doesNotThrow(()=>broken.run('_snsCalendarHtml()'),bad);
    const p=JSON.parse(JSON.stringify(broken.run('_snsComparePair()')));
    assert.equal(p.length,2);assert.notEqual(p[0],p[1],bad);
  }
  assert.equal(makeContext({plans:[plan()],storage:{ef_sns_compare:'{"on":"yes"}'}}).run('SNS_COMPARE'),false,'true 以外は比較をオンにしない');
  first.run('setSnsCompare(false)');
  assert.doesNotMatch(first.run('_snsCalendarHtml()'),/cal-compare/);
});

test('左右比較：落とした側の枠の日付だけが変わり、他の列・別の基準の日付には触れない',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',shootDate:'2026-12-10',postDate:'2026-12-14',editDue:'2026-12-12'})]});
  run('setSnsCompare(true)');
  // 右（投稿日）の枠に落とす → 投稿日だけ
  run(`_snsDrop(${dropEvent('sns:p1')},'2026-12-22','postDate')`);
  let p=context.S.snsPlans[0];
  assert.equal(p.postDate,'2026-12-22');assert.equal(p.shootDate,'2026-12-10');assert.equal(p.editDue,'2026-12-12');
  assert.ok(calls.some(c=>c[0]==='toast'&&/投稿日を2026-12-22に変更しました/.test(c[1])),'どの日付を変えたかが分かる');
  // 左（撮影日）の枠に落とす → 撮影日だけ
  run(`_snsDrop(${dropEvent('sns:p1')},'2026-12-18','shootDays')`);
  p=context.S.snsPlans[0];
  assert.deepEqual(Array.from(p.shootDays),['2026-12-10','2026-12-18'],'撮影日は複数日の列：落とした日が足される（元の日は残る）');
  assert.equal(p.shootDate,'2026-12-10');assert.equal(p.postDate,'2026-12-22');
  assert.ok(calls.some(c=>c[0]==='toast'&&/撮影日に 2026-12-18 を追加しました/.test(c[1])));
  // 列名が無い・知らない値（title など）は、今選んでいる基準（既定＝投稿日）。他の項目は書き換えない
  run(`_snsDrop(${dropEvent('sns:p1')},'2026-12-25')`);
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-25');
  const before=JSON.stringify(context.S.snsPlans[0]);
  run(`_snsDrop(${dropEvent('sns:p1')},'2026-12-26','title')`);
  assert.equal(context.S.snsPlans[0].title,'極寒ラーメン選手権');
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-26');
  assert.notEqual(JSON.stringify(context.S.snsPlans[0]),before);
  // 権限が無い人は動かせない
  const denied=makeContext({owner:false,roles:[],plans:[plan({id:'p1'})]});
  denied.run(`_snsDrop(${dropEvent('sns:p1')},'2026-12-30','shootDays')`);
  assert.equal(denied.context.S.snsPlans[0].shootDate,'2026-12-10');assert.equal(denied.context.S.snsPlans[0].shootDays,undefined);
});

test('左右比較：担当の絞り込み・アカウントの切り替え・種別の色は、左右どちらにも効く',()=>{
  const plans=[plan({id:'a',title:'会長の企画',owner:'会長',format:'ショート',account:'MonoPods'}),plan({id:'b',no:2,title:'AIの企画',owner:'AI',format:'長尺',account:'サブ垢'})];
  const{run}=makeContext({plans});
  run('setSnsCompare(true)');run("setSnsScope('chair')");
  let out=run('_snsCalendarHtml()');
  for(const side of panes(out)){assert.match(side,/会長の企画/);assert.doesNotMatch(side,/AIの企画/);assert.match(side,/sns-fmt-card-short/);}
  assert.match(out,/担当が会長の企画だけを表示しています/);
  run("setSnsScope('all')");run("setSnsAccount('サブ垢')");
  out=run('_snsCalendarHtml()');
  for(const side of panes(out)){assert.match(side,/AIの企画/);assert.doesNotMatch(side,/会長の企画/);assert.match(side,/sns-fmt-card-long/);}
});

test('左右比較：CSS は左右半分・7列を詰める・狭い画面で縦に積む。比較は予定にだけ出て一覧には出ない',()=>{
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.cal-compare\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css,/\.cal-compare \.case-calendar\{grid-template-columns:repeat\(7,minmax\(0,1fr\)\);min-width:0\}/,'半分の幅でも横スクロールしない');
  assert.match(css,/@media\(max-width:820px\)\{\.cal-compare\{grid-template-columns:1fr\}\}/);
  const{run}=makeContext({plans:[plan()]});
  run('setSnsCompare(true)');run("setSnsTab('list')");
  assert.doesNotMatch(run('rSnsBoard()'),/cal-compare|左右に並べて比較/,'一覧には比較は出ない');
  run("setSnsTab('calendar')");
  assert.match(run('rSnsBoard()'),/class="cal-compare"/);
});

// ─── 編集日（会長 2026-12-09「編集日というこうもくも追加。編集納期はその日までにやらないといけない日。編集日は複数設定できて、その日にやる編集。長尺だと1日で終わらないことも多いため」） ───
const SAVE_FORM={'sns-id':'','sns-title':'長尺の企画','sns-format':'長尺','sns-platform':'YouTube','sns-account':'MonoPods','sns-phase':'編集','sns-status':'進行中','sns-owner':'会長','sns-shootDays':'','sns-shootDayNew':'','sns-shootDayTo':'','sns-shootDayChips':'','sns-editDue':'2026-12-20','sns-thumbDue':'','sns-postDate':'','sns-refUrl':'','sns-postUrl':'','sns-notes':'','sns-editDays':'','sns-editDayNew':'','sns-editDayTo':'','sns-editDayChips':''};

test('編集日：基準に「編集日」があり、編集納期とは別の項目として並ぶ（保存する列も別）',()=>{
  const{run}=makeContext({plans:[plan()]});
  assert.deepEqual(JSON.parse(JSON.stringify(run('SNS_DATE_FIELDS'))).map(f=>f[1]),['投稿日','撮影日','編集日','編集納期','サムネ納期']);
  assert.deepEqual(JSON.parse(JSON.stringify(run('SNS_DATE_FIELDS'))).find(f=>f[1]==='編集日'),['editDays','編集日']);
  assert.equal(run("SNS_MULTI_DATE.has('editDays')&&!SNS_MULTI_DATE.has('editDue')"),true,'複数の日付を持つのは編集日だけ');
  const out=run('_snsCalendarHtml()');
  assert.match(out,/onclick="setSnsBasis\(2\)">編集日<\/button>[\s\S]*onclick="setSnsBasis\(3\)">編集納期<\/button>/);
});

test('編集日：入っている日すべてに企画が並び、何日目かが出て、期限切れの赤にはならない（編集納期は今までどおり赤）',()=>{
  const{run}=makeContext({plans:[
    plan({id:'long',no:1,title:'山岡家のカップ麺全制覇',format:'長尺',status:'進行中',editDays:['2026-12-12','2026-12-10','2026-12-11'],editDue:'2026-12-08',postDate:'2026-12-20'}),
    plan({id:'one',no:2,title:'1日で終わる企画',format:'ショート',status:'進行中',editDays:['2026-12-15'],postDate:'2026-12-21'}),
    plan({id:'none',no:3,title:'編集日がまだ',format:'長尺',status:'進行中',editDays:[],postDate:'2026-12-22'}),
    plan({id:'old',no:4,title:'古い企画の保存形（編集日の欄なし）',status:'進行中',postDate:'2026-12-23'}),
    plan({id:'done',no:5,title:'完了で編集日なし',status:'完了',postDate:'2026-12-24'}),
  ]});
  run('setSnsBasis(2)');
  const out=run('_snsCalendarHtml()');
  const cell=d=>out.match(new RegExp(`data-calendar-date="${d}"[\\s\\S]*?</section>`))[0];
  assert.match(cell('2026-12-10'),/山岡家のカップ麺全制覇/);assert.match(cell('2026-12-10'),/<em class="sns-dayno">1\/3日目<\/em>/);
  assert.match(cell('2026-12-11'),/<em class="sns-dayno">2\/3日目<\/em>/);assert.match(cell('2026-12-12'),/<em class="sns-dayno">3\/3日目<\/em>/);
  assert.match(cell('2026-12-15'),/1日で終わる企画/);assert.doesNotMatch(cell('2026-12-15'),/sns-dayno/,'1日だけなら何日目かは出さない');
  // 過ぎた編集日（12/10 は今日 12/9 より後だが、12/8 の編集納期とは別）。編集日は赤にしない
  assert.doesNotMatch(out.match(/<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-from="2026-12-10"/)[0],/overdue/);
  assert.match(out.match(/<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-from="2026-12-10"/)[0],/data-sns-id="long"/);
  assert.match(out,/title="No\.1 山岡家のカップ麺全制覇（編集 2\/3日目）"/);
  // 編集日が無い企画（空・欄なし）は日付未設定へ。完了した企画は未設定に出さない
  const unset=out.match(/case-calendar-unset[\s\S]*$/)[0];
  assert.match(unset,/編集日がまだ/);assert.match(unset,/古い企画の保存形/);assert.doesNotMatch(unset,/完了で編集日なし/);
  assert.doesNotMatch(unset,/山岡家のカップ麺全制覇/);
  assert.match(out,/編集日は企画ごとに複数入ります/);
  // 表示月の件数は「行」の数（長尺3日＋1日企画）
  assert.match(out,/<span>4件<\/span>/);
  // 編集納期の基準は今までどおり（1企画1行・期限切れは赤）
  run('setSnsBasis(3)');
  const due=run('_snsCalendarHtml()');
  assert.match(due.match(/<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-id="long"/)[0],/overdue/);
  assert.doesNotMatch(due,/data-sns-from=/);
});

test('編集日：企画の編集画面に追加欄と一覧があり、編集納期の意味も書いてある。新規は空・複製はコピーしない',()=>{
  const{run,context}=makeContext({plans:[plan({id:'p1',editDays:['2026-12-11','2026-12-10']})]});
  run("snsOpenModal('p1')");
  const html=context.modalHtml;
  assert.match(html,/編集納期（この日までに終える）/);
  assert.match(html,/編集日（その日に編集する日・複数追加できます）/);
  assert.match(html,/id="sns-editDayNew"/);assert.match(html,/id="sns-editDayTo"/);assert.match(html,/onclick="snsDayAdd\('editDays'\)"/);
  assert.match(html,/id="sns-editDays" value="2026-12-10,2026-12-11"/,'古い順にそろえて入る');
  assert.match(html,/<span class="sns-day-chip">12\/10（木）<button[^>]*onclick="snsDayRemove\(&quot;editDays&quot;,&quot;2026-12-10&quot;\)">✕<\/button><\/span><span class="sns-day-chip">12\/11（金）/);
  run('snsOpenModal()');
  assert.match(context.modalHtml,/id="sns-editDays" value=""/);assert.match(context.modalHtml,/まだありません/);
  run("snsDuplicatePlan('p1')");
  assert.match(context.modalHtml,/id="sns-editDays" value=""/,'複製は編集日をコピーしない（日付と同じ扱い）');
});

test('編集日：追加・連続でまとめて追加・外す（編集画面の中。保存するまで企画のデータは変わらない）',()=>{
  const{run,context,form,calls}=makeContext({plans:[plan({id:'p1',editDays:['2026-12-11']})]});
  Object.assign(form,SAVE_FORM,{'sns-editDays':'2026-12-11'});
  const days=()=>form['sns-editDays'];
  // 1日だけ追加
  form['sns-editDayNew']='2026-12-09';run("snsDayAdd('editDays')");
  assert.equal(days(),'2026-12-09,2026-12-11');assert.equal(form['sns-editDayNew'],'','入力欄は空に戻る');
  assert.match(form['sns-editDayChips']||context.document.getElementById('sns-editDayChips').innerHTML,/12\/9（水）/);
  // 連続でまとめて（月またぎ・両端を含む）
  form['sns-editDayNew']='2026-12-30';form['sns-editDayTo']='2027-01-02';run("snsDayAdd('editDays')");
  assert.equal(days(),'2026-12-09,2026-12-11,2026-12-30,2026-12-31,2027-01-01,2027-01-02');
  assert.equal(form['sns-editDayTo'],'');
  // すでにある日を足しても増えない
  form['sns-editDayNew']='2026-12-11';run("snsDayAdd('editDays')");
  assert.equal(days(),'2026-12-09,2026-12-11,2026-12-30,2026-12-31,2027-01-01,2027-01-02');
  // 外す
  run("snsDayRemove('editDays','2026-12-31')");
  assert.equal(days(),'2026-12-09,2026-12-11,2026-12-30,2027-01-01,2027-01-02');
  assert.doesNotMatch(context.document.getElementById('sns-editDayChips').innerHTML,/12\/31/);
  // 間違いは足さず、理由を出す
  const before=days();calls.length=0;
  form['sns-editDayNew']='';run("snsDayAdd('editDays')");
  form['sns-editDayNew']='2026-12-20';form['sns-editDayTo']='2026-12-18';run("snsDayAdd('editDays')");
  form['sns-editDayNew']='2026-12-20';form['sns-editDayTo']='へんな日付';run("snsDayAdd('editDays')");
  form['sns-editDayNew']='2026-01-01';form['sns-editDayTo']='2026-12-31';run("snsDayAdd('editDays')");   // 62日を超える
  assert.equal(days(),before);
  assert.deepEqual(calls.filter(c=>c[0]==='toast').map(c=>c[1]),['追加する編集日を選んでください','最後の日は、最初の日より後にしてください','最後の日は日付で入力してください','一度に追加できるのは62日までです']);
  assert.deepEqual(JSON.parse(JSON.stringify(context.S.snsPlans[0].editDays)),['2026-12-11'],'保存するまで企画のデータは変わらない');
  assert.equal(calls.filter(c=>c[0]==='save').length,0);
});

test('編集日：保存すると、正しい日付だけが重複なし・古い順で入り、他の日付とは別に持つ',()=>{
  const{run,context,form}=makeContext({plans:[plan({id:'p1',shootDate:'2026-12-10',editDue:'2026-12-12',editDays:['2026-12-11']})]});
  Object.assign(form,SAVE_FORM,{'sns-id':'p1','sns-title':'極寒ラーメン選手権','sns-shootDays':'2026-12-10','sns-editDue':'2026-12-12','sns-editDays':'2026-12-14,2026-12-11,bad,2026-12-11,,2026-13-45'});
  run('snsSavePlan()');
  const p=context.S.snsPlans[0];
  assert.deepEqual(JSON.parse(JSON.stringify(p.editDays)),['2026-12-11','2026-12-14']);
  assert.equal(p.editDue,'2026-12-12','編集納期は編集日とは別のまま');assert.equal(p.shootDate,'2026-12-10');
  // 新しい企画：編集日つきで保存できる。編集日の欄が無い画面（古い形）でも保存できる
  Object.assign(form,SAVE_FORM,{'sns-title':'新しい長尺','sns-editDays':'2026-12-15,2026-12-16'});
  run('snsSavePlan()');
  assert.deepEqual(JSON.parse(JSON.stringify(context.S.snsPlans[1].editDays)),['2026-12-15','2026-12-16']);
  Object.assign(form,SAVE_FORM,{'sns-title':'編集日なし'});delete form['sns-editDays'];
  run('snsSavePlan()');
  assert.deepEqual(JSON.parse(JSON.stringify(context.S.snsPlans[2].editDays)),[]);
});

test('編集日：日付へドラッグすると、その日へ移る（日付未設定や別の枠から落とすと足す）。他の項目には触れない',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',shootDate:'2026-12-10',postDate:'2026-12-14',editDays:['2026-12-11','2026-12-12']})]});
  const ev=raw=>`{preventDefault(){},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>'${raw}'}}`;
  const days=()=>JSON.parse(JSON.stringify(context.S.snsPlans[0].editDays));
  // カードを作る時に「どの日か」を持たせ、ドラッグ開始で荷物に入る
  const out=(()=>{run('setSnsBasis(2)');return run('_snsCalendarHtml()');})();
  assert.match(out,/data-sns-id="p1" data-sns-from="2026-12-11"/);
  let payload='';
  run(`_snsDragStart({currentTarget:{dataset:{snsId:'p1',snsFrom:'2026-12-11'},classList:{add(){}}},dataTransfer:{setData:(t,v)=>{globalThis.__payload=v},effectAllowed:''}})`);
  payload=run('globalThis.__payload');assert.equal(payload,'sns:p1@2026-12-11');
  run(`_snsDragStart({currentTarget:{dataset:{snsId:'p1'},classList:{add(){}}},dataTransfer:{setData:(t,v)=>{globalThis.__payload=v},effectAllowed:''}})`);
  assert.equal(run('globalThis.__payload'),'sns:p1','日付なしのカードは「どの日から」を持たない');
  // 12/11 の枠のカードを 12/15 の編集日の枠へ → 12/11 が 12/15 に移る（12/12 はそのまま）
  run(`_snsDrop(${ev('sns:p1@2026-12-11')},'2026-12-15','editDays')`);
  assert.deepEqual(days(),['2026-12-12','2026-12-15']);
  assert.ok(calls.some(c=>c[0]==='toast'&&/編集日 12\/11 を 2026-12-15 に移しました/.test(c[1])));
  // 日付なしのカード（または別の枠のカード）を落とすと、その日が足される
  run(`_snsDrop(${ev('sns:p1')},'2026-12-18','editDays')`);
  assert.deepEqual(days(),['2026-12-12','2026-12-15','2026-12-18']);
  assert.ok(calls.some(c=>c[0]==='toast'&&/編集日に 2026-12-18 を追加しました/.test(c[1])));
  // すでに編集日の日に足そうとしても増えず、知らせる
  calls.length=0;run(`_snsDrop(${ev('sns:p1')},'2026-12-18','editDays')`);
  assert.deepEqual(days(),['2026-12-12','2026-12-15','2026-12-18']);
  assert.ok(calls.some(c=>c[0]==='toast'&&/すでに編集日です/.test(c[1])));
  // 編集日のカードを別の基準（投稿日）の枠に落とすと、投稿日だけが変わり、編集日には触れない
  run(`_snsDrop(${ev('sns:p1@2026-12-12')},'2026-12-25','postDate')`);
  const p=context.S.snsPlans[0];
  assert.equal(p.postDate,'2026-12-25');assert.deepEqual(days(),['2026-12-12','2026-12-15','2026-12-18']);assert.equal(p.shootDate,'2026-12-10');
  // 日付1つの列に「編集日」の値を書こうとしても、文字列で上書きしない（足すだけ）
  run("snsSetDate('p1','editDays','2026-12-19')");
  assert.deepEqual(days(),['2026-12-12','2026-12-15','2026-12-18','2026-12-19']);
  // 権限が無い人は動かせない・無い企画は見つからない
  const denied=makeContext({owner:false,roles:[],plans:[plan({id:'p1',editDays:['2026-12-11']})]});
  denied.run(`_snsDrop(${ev('sns:p1@2026-12-11')},'2026-12-15','editDays')`);
  assert.deepEqual(JSON.parse(JSON.stringify(denied.context.S.snsPlans[0].editDays)),['2026-12-11']);
  calls.length=0;run(`_snsDrop(${ev('sns:nothing')},'2026-12-15','editDays')`);
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='企画が見つかりません'));
});

test('編集日：一覧に「編集日」の列があり、3日までは全部・それ以上は「ほか◯日」。左右比較でも並ぶ',()=>{
  const{run}=makeContext({plans:[
    plan({id:'a',no:1,title:'3日',editDays:['2026-12-10','2026-12-11','2026-12-12']}),
    plan({id:'b',no:2,title:'5日',editDays:['2026-12-10','2026-12-11','2026-12-12','2026-12-13','2026-12-14']}),
    plan({id:'c',no:3,title:'なし',editDays:[]}),
  ]});
  run("setSnsTab('list')");
  const list=run('_snsListHtml()');
  assert.match(list,/<th>撮影日<\/th><th>編集日<\/th><th>編集納期<\/th>/);
  assert.match(list,/<td>12\/10・12\/11・12\/12<\/td><td>12\/12<\/td>/);
  assert.match(list,/<td>12\/10・12\/11 ほか3日<\/td>/);
  assert.match(list,/<td><\/td><td>12\/12<\/td>/,'編集日が無い企画は空');
  // 左右比較：左＝編集日・右＝編集納期
  run("setSnsTab('calendar')");run('setSnsCompare(true)');
  run(`setSnsCompareBasis('a',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDays')")})`);run(`setSnsCompareBasis('b',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDue')")})`);
  const[left,right]=panes(run('_snsCalendarHtml()'));
  assert.match(left,/aria-label="左：編集日カレンダー"/);assert.match(right,/aria-label="右：編集納期カレンダー"/);
  assert.match(left.match(/data-calendar-date="2026-12-11"[\s\S]*?<\/section>/)[0],/<em class="sns-dayno">2\/3日目<\/em>/);
  assert.equal((left.match(/data-sns-from=/g)||[]).length,8,'3日＋5日の8枚');
  assert.doesNotMatch(right,/data-sns-from=/);
  assert.match(left,/ondrop="_snsDrop\(event,'2026-12-11','editDays'\)"/);
  assert.match(right,/ondrop="_snsDrop\(event,'2026-12-11','editDue'\)"/);
});

test('編集日：日付の部品（正規化・曜日・連続の日付）と CSS・ガイド',()=>{
  const{run}=makeContext({plans:[plan()]});
  const j=v=>JSON.parse(JSON.stringify(v));
  assert.deepEqual(j(run("_snsDays(' 2026-12-12 ,2026-12-10,2026-12-10,x,')")),['2026-12-10','2026-12-12']);
  assert.deepEqual(j(run("_snsDays(['2026-12-12','2026-12-10',null,'2026-02-30x'])")),['2026-12-10','2026-12-12']);
  assert.equal(run("_snsValidDate('2026-13-45')||_snsValidDate('2026-02-30')||_snsValidDate('2026-00-10')||_snsValidDate('2027-02-29')"),false,'存在しない日は日付として受け取らない');
  assert.equal(run("_snsValidDate('2028-02-29')&&_snsValidDate('2026-12-31')&&_snsValidDate('2026-01-01')"),true,'うるう日・月末・年初は受け取る');
  assert.deepEqual(j(run('_snsDays(undefined)')),[]);assert.deepEqual(j(run('_snsDays(12345)')),[]);
  assert.equal(run("_snsDayLabel('2026-12-09')"),'12/9（水）');assert.equal(run("_snsDayLabel('2027-01-01')"),'1/1（金）');assert.equal(run("_snsDayLabel('x')"),'');
  assert.deepEqual(j(run("_snsDateRange('2026-12-30','2027-01-02')")),['2026-12-30','2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(j(run("_snsDateRange('2028-02-28','2028-03-01')")),['2028-02-28','2028-02-29','2028-03-01'],'うるう日');
  assert.deepEqual(j(run("_snsDateRange('2026-12-10','')")),['2026-12-10']);assert.deepEqual(j(run("_snsDateRange('2026-12-10','2026-12-01')")),['2026-12-10']);
  assert.deepEqual(j(run("_snsDateRange('bad','2026-12-01')")),[]);
  assert.equal(run("_snsDateRange('2026-01-01','2026-12-31')").length,62,'上限は62日');
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.sns-day-chip\{/);assert.match(css,/\.sns-days-add\{display:flex/);
  assert.match(css,/\.case-calendar-item \.sns-dayno\{/);
  assert.match(css,/\.cal-compare \.case-calendar-items\{grid-template-columns:minmax\(0,1fr\)\}/,'半分の幅でも、札の幅で日付の枠が広がらない');
  assert.match(html,/編集日は、その日に編集する日です（複数追加できます）。編集納期は、その日までに終える日です。/,'使い方ガイドに書いてある');
});

// ─── 編集日を Option（Windows は Alt）+ドラッグでコピー（会長 2026-12-09「編集日は、カレンダー上で複製できるようにする。複製というのは企画を複製するのではなく、編集日は複数日程を入れる必要があるので、option+ドラッグ&ドロップで編集日のみ複製できるようにしたい」） ───
const copyEv=(raw,{alt=false,dropEffect}={})=>`{preventDefault(){},altKey:${alt},currentTarget:{classList:{remove(){}}},dataTransfer:{getData:()=>'${raw}'${dropEffect?`,dropEffect:'${dropEffect}'`:''}}}`;
const norm=v=>JSON.parse(JSON.stringify(v));

test('編集日コピー：ドラッグ開始はコピーも許し、編集日の枠の上で Option を押している間だけ「コピー」の見た目と動きになる',()=>{
  const{run}=makeContext({plans:[plan({id:'p1',editDays:['2026-12-11']})]});
  assert.equal(run(`globalThis.__dt={setData(){},effectAllowed:''};_snsDragStart({currentTarget:{dataset:{snsId:'p1',snsFrom:'2026-12-11'},classList:{add(){}}},dataTransfer:globalThis.__dt});globalThis.__dt.effectAllowed`),'copyMove');
  run(`globalThis.__cls=new Set();globalThis.__over=(field,alt)=>{const dt={dropEffect:''};let prevented=false;_snsDragOver({dataTransfer:dt,altKey:alt,preventDefault(){prevented=true},currentTarget:{classList:{add:c=>globalThis.__cls.add(c),toggle:(c,on)=>on?globalThis.__cls.add(c):globalThis.__cls.delete(c)}}},field);return{effect:dt.dropEffect,prevented,cls:[...globalThis.__cls].sort()}}`);
  const over=(field,alt)=>norm(run(`__over('${field}',${alt})`));
  assert.deepEqual(over('editDays',true),{effect:'copy',prevented:true,cls:['drag-copy','drag-over']},'編集日の枠＋Option＝コピー');
  assert.deepEqual(over('editDays',false),{effect:'move',prevented:true,cls:['drag-over']},'Option を離したら、同じ枠でも移動の見た目に戻る');
  assert.deepEqual(over('shootDays',true),{effect:'copy',prevented:true,cls:['drag-copy','drag-over']},'撮影日の枠＋Option＝コピー');
  assert.deepEqual(over('shootDays',false),{effect:'move',prevented:true,cls:['drag-over']});
  assert.deepEqual(over('postDate',true),{effect:'move',prevented:true,cls:['drag-over']},'撮影日・編集日以外の枠では Option を押してもコピーにならない');
  assert.deepEqual(over('editDue',true),{effect:'move',prevented:true,cls:['drag-over']});
  assert.doesNotThrow(()=>run('_snsDragOver({preventDefault(){throw new Error("呼ばれない")}},"editDays")'),'ドラッグの荷物が無い（外部のドラッグ）時は何もしない');
});

test('編集日コピー：Option を押して落とすと、元の日を残したまま、落とした日にも編集日が入る（企画は増えない）',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',title:'山岡家',shootDate:'2026-12-10',editDue:'2026-12-20',postDate:'2026-12-25',editDays:['2026-12-11','2026-12-12']})]});
  const days=()=>norm(context.S.snsPlans[0].editDays);
  const drop=(raw,date,field,opt)=>run(`_snsDrop(${copyEv(raw,opt)},'${date}','${field}')`);
  const toasts=()=>calls.filter(c=>c[0]==='toast').map(c=>c.slice(1));
  const saves=()=>calls.filter(c=>c[0]==='save').length;
  const beforeUpdated=context.S.snsPlans[0].updatedAt;
  // 12/11 のカードを Option で 12/15 へ → 12/11 も 12/12 も残り、12/15 が増える
  drop('sns:p1@2026-12-11','2026-12-15','editDays',{alt:true});
  assert.deepEqual(days(),['2026-12-11','2026-12-12','2026-12-15']);
  assert.equal(toasts().at(-1)[0],'編集日 12/11 を 12/15 にもコピーしました（12/11 も残しています）');
  assert.equal(saves(),1);
  assert.equal(context.S.snsPlans.length,1,'企画は複製しない');assert.equal(context.S.snsPlans[0].id,'p1');
  const p=context.S.snsPlans[0];
  assert.deepEqual([p.title,p.shootDate,p.editDue,p.postDate,p.status],['山岡家','2026-12-10','2026-12-20','2026-12-25','進行中'],'編集日以外の項目には触れない');
  assert.ok(p.updatedAt>=beforeUpdated&&p.updatedBy,'更新者・更新時刻は付く（チームの同期のため）');
  // コピーしたものをさらにコピー → 続けて増やせる
  drop('sns:p1@2026-12-15','2026-12-16','editDays',{alt:true});
  assert.deepEqual(days(),['2026-12-11','2026-12-12','2026-12-15','2026-12-16']);
  // すでに編集日の日に Option で落としても増えない・保存しない・知らせる
  calls.length=0;
  drop('sns:p1@2026-12-11','2026-12-12','editDays',{alt:true});
  assert.deepEqual(days(),['2026-12-11','2026-12-12','2026-12-15','2026-12-16']);
  assert.deepEqual(toasts().at(-1),['12/12は、すでに編集日です','warn']);
  // 同じ日に Option で落とした時も同じ（移動の時は何も起きないが、コピーは理由を伝える）
  drop('sns:p1@2026-12-11','2026-12-11','editDays',{alt:true});
  assert.deepEqual(toasts().at(-1),['12/11は、すでに編集日です','warn']);
  assert.equal(saves(),0);
  // Option なしなら今までどおり「移す」
  drop('sns:p1@2026-12-16','2026-12-18','editDays',{});
  assert.deepEqual(days(),['2026-12-11','2026-12-12','2026-12-15','2026-12-18'],'Option が無ければ移動（12/16 が 12/18 に移る）');
  assert.match(toasts().at(-1)[0],/編集日 12\/16 を 2026-12-18 に移しました/);
});

test('編集日コピー：「日付未設定」や別の基準の枠から Option で落としても足されるだけ。編集日以外の日付では Option は効かない。権限が無い人は動かせない',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',postDate:'2026-12-25',editDays:['2026-12-11']})]});
  const days=()=>norm(context.S.snsPlans[0].editDays);
  const drop=(raw,date,field,opt)=>run(`_snsDrop(${copyEv(raw,opt)},'${date}','${field}')`);
  // 日付未設定のカード（どの日からかを持たない）を Option で落とす＝足す
  drop('sns:p1','2026-12-14','editDays',{alt:true});
  assert.deepEqual(days(),['2026-12-11','2026-12-14']);
  assert.match(calls.filter(c=>c[0]==='toast').at(-1)[1],/編集日に 2026-12-14 を追加しました/);
  // ブラウザが「コピー」と判断しただけ（altKey は取れない環境）でもコピー
  drop('sns:p1@2026-12-11','2026-12-17','editDays',{alt:false,dropEffect:'copy'});
  assert.deepEqual(days(),['2026-12-11','2026-12-14','2026-12-17'],'dropEffect が copy ならコピー');
  // 投稿日の枠に Option で落とす＝今までどおり投稿日だけ変わる（編集日はコピーも移動もしない）
  drop('sns:p1@2026-12-11','2026-12-27','postDate',{alt:true});
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-27');assert.deepEqual(days(),['2026-12-11','2026-12-14','2026-12-17']);
  // 編集納期でも同じ
  drop('sns:p1@2026-12-11','2026-12-19','editDue',{alt:true});
  assert.equal(context.S.snsPlans[0].editDue,'2026-12-19');assert.deepEqual(days(),['2026-12-11','2026-12-14','2026-12-17']);
  // 権限が無い人は動かせない
  const denied=makeContext({owner:false,roles:[],plans:[plan({id:'p1',editDays:['2026-12-11']})]});
  denied.run(`_snsDrop(${copyEv('sns:p1@2026-12-11',{alt:true})},'2026-12-15','editDays')`);
  assert.deepEqual(norm(denied.context.S.snsPlans[0].editDays),['2026-12-11']);
  // 直接呼んでも、無い企画・変な日付は何もしない
  calls.length=0;
  run("snsMoveDay('nothing','editDays','2026-12-11','2026-12-15',true)");
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='企画が見つかりません'));
  run("snsMoveDay('p1','editDays','2026-12-11','not-a-date',true)");
  assert.deepEqual(days(),['2026-12-11','2026-12-14','2026-12-17']);
});

test('編集日コピー：枠は専用の dragover を持ち、左右比較でも編集日の枠だけコピーできる。説明・ガイド・CSS にも書いてある',()=>{
  const{run}=makeContext({plans:[plan({id:'p1',editDays:['2026-12-11']})]});
  run('setSnsBasis(2)');
  const one=run('_snsCalendarHtml()');
  assert.match(one,/data-calendar-date="2026-12-11" ondragover="_snsDragOver\(event,'editDays'\)" ondragleave="_caseCalendarDragLeave\(event\)" ondrop="_snsDrop\(event,'2026-12-11','editDays'\)"/);
  assert.match(one,/Option（Windows は Alt）を押しながらドラッグして落とすと、元の日を残したまま、その日にも編集日をコピーできます/);
  run('setSnsBasis(0)');
  const post=run('_snsCalendarHtml()');
  assert.match(post,/ondragover="_snsDragOver\(event,'postDate'\)"/);assert.doesNotMatch(post,/Option/,'編集日以外の基準では Option の説明は出さない');
  // 左右比較：左＝編集日・右＝編集納期
  run('setSnsCompare(true)');
  run(`setSnsCompareBasis('a',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDays')")})`);run(`setSnsCompareBasis('b',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDue')")})`);
  const cmp=run('_snsCalendarHtml()');
  const[left,right]=panes(cmp);
  assert.match(left,/ondragover="_snsDragOver\(event,'editDays'\)"/);assert.match(right,/ondragover="_snsDragOver\(event,'editDue'\)"/);
  assert.match(cmp,/編集日は、Option（Windows は Alt）を押しながらドラッグして落とすと、元の日を残したままコピーできます/);
  // 複数日の列（撮影日・編集日）が入っていない組み合わせ（投稿日｜編集納期）では説明を出さない
  run(`setSnsCompareBasis('a',0)`);run(`setSnsCompareBasis('b',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDue')")})`);
  assert.doesNotMatch(run('_snsCalendarHtml()'),/Option/);
  assert.match(html,/予定の画面では、編集日のカードを Option（Windows は Alt）を押しながら別の日にドラッグすると、元の日を残したまま編集日をコピーできます/,'使い方ガイド');
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.case-calendar-day\.drag-over\.drag-copy\{[^}]*#16a34a/);assert.match(css,/\.case-calendar-day\.drag-over\.drag-copy::after\{content:'＋ コピー'/);
  // 編集代行の案件カレンダーは今までどおり（SNS専用の dragover に変えていない）
  assert.match(html,/ondragover="_caseCalendarDragOver\(event\)"/);
});

// ─── 撮影日も複数日（会長 2026-12-10「1ヶ月企画とかは複数日で撮影するから、複数日撮影日を設定できるようにしたい。編集日と同じ感じで入れられるようにして」） ───
test('撮影日（複数日）：保存の形は shootDays。昔の企画（shootDate だけ）は1日の撮影日として読み、空の配列なら昔の日を復活させない',()=>{
  const{run}=makeContext({plans:[plan()]});
  const days=p=>norm(run(`_snsPlanDays(${JSON.stringify(p)},'shootDays')`));
  assert.deepEqual(days({shootDate:'2026-12-10'}),['2026-12-10'],'shootDays が無い昔の企画は、shootDate を1日として読む');
  assert.deepEqual(days({shootDays:['2026-12-12','2026-12-10'],shootDate:'2026-12-10'}),['2026-12-10','2026-12-12'],'shootDays があればそれが正（古い順）');
  assert.deepEqual(days({shootDays:[],shootDate:'2026-12-10'}),[],'最後の1日を外した企画に、昔の撮影日が復活しない');
  assert.deepEqual(days({shootDate:''}),[]);assert.deepEqual(days({}),[]);assert.deepEqual(days({shootDate:'2026-13-45'}),[]);
  assert.deepEqual(norm(run("_snsPlanDays(null,'shootDays')")),[]);
  assert.deepEqual(norm(run("_snsPlanDays({editDays:['2026-12-11'],shootDate:'2026-12-10'})")),['2026-12-11'],'列を決めない時は今までどおり編集日');
  // 書く時は shootDays と shootDate（一番早い日）が必ず揃う
  const w=norm(run("(()=>{const p={};_snsSetPlanDays(p,'shootDays',['2026-12-10','2026-12-12']);const a={...p};_snsSetPlanDays(p,'shootDays',[]);return{a,b:{...p}}})()"));
  assert.deepEqual(w.a,{shootDays:['2026-12-10','2026-12-12'],shootDate:'2026-12-10'});
  assert.deepEqual(w.b,{shootDays:[],shootDate:''});
  assert.deepEqual(norm(run("(()=>{const p={};_snsSetPlanDays(p,'editDays',['2026-12-11']);return p})()")),{editDays:['2026-12-11']},'編集日は shootDate に触れない');
  assert.equal(run("SNS_MULTI_DATE.has('shootDays')&&SNS_MULTI_DATE.has('editDays')&&!SNS_MULTI_DATE.has('postDate')"),true);
  assert.deepEqual(norm(run("SNS_DATE_FIELDS")).map(f=>f[1]),['投稿日','撮影日','編集日','編集納期','サムネ納期'],'並びは変えない');
});

test('撮影日（複数日）：入っている日すべてに企画が並び、何日目かが出る。昔の企画（1日）も同じ日に出る。期限切れの赤にはしない',()=>{
  const{run}=makeContext({plans:[
    plan({id:'month',no:1,title:'1か月企画',format:'長尺',status:'進行中',shootDays:['2026-12-12','2026-12-10','2026-12-11'],shootDate:'2026-12-10'}),
    plan({id:'old',no:2,title:'昔の保存形（shootDate だけ）',status:'進行中',shootDate:'2026-12-15',postDate:'2026-12-21'}),
    plan({id:'none',no:3,title:'撮影日がまだ',status:'進行中',shootDays:[],shootDate:'',postDate:'2026-12-22'}),
    plan({id:'done',no:4,title:'完了で撮影日なし',status:'完了',shootDays:[],shootDate:'',postDate:'2026-12-24'}),
  ]});
  run('setSnsBasis(1)');
  const out=run('_snsCalendarHtml()');
  const cell=d=>out.match(new RegExp(`data-calendar-date="${d}"[\\s\\S]*?</section>`))[0];
  assert.match(cell('2026-12-10'),/<em class="sns-dayno">1\/3日目<\/em>/);assert.match(cell('2026-12-11'),/<em class="sns-dayno">2\/3日目<\/em>/);assert.match(cell('2026-12-12'),/<em class="sns-dayno">3\/3日目<\/em>/);
  assert.match(cell('2026-12-15'),/昔の保存形/);assert.doesNotMatch(cell('2026-12-15'),/sns-dayno/,'1日だけなら何日目かは出さない');
  assert.match(out,/title="No\.1 1か月企画（撮影 2\/3日目）"/,'撮影日のカードの説明は「撮影 n/m日目」');
  assert.doesNotMatch(out,/title="[^"]*（編集 \d\/\d日目）"/,'編集日の言葉は混ざらない');
  assert.match(out.match(/<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-from="2026-12-10"[^>]*>/)[0],/data-sns-field="shootDays"/,'どの列のカードかを持つ');
  assert.doesNotMatch(out.match(/<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-from="2026-12-10"/)[0],/overdue/,'撮影日は赤にしない（過ぎた日でも）');
  const unset=out.match(/case-calendar-unset[\s\S]*$/)[0];
  assert.match(unset,/撮影日がまだ/);assert.doesNotMatch(unset,/完了で撮影日なし/);assert.doesNotMatch(unset,/1か月企画/);
  assert.match(out,/撮影日は企画ごとに複数入ります。撮影する日すべてに企画が並び、「撮影 2\/3日目」のように何日目かも出ます/);
  assert.match(out,/元の日を残したまま、その日にも撮影日をコピーできます。企画を開くと撮影日を足したり外したりできます/);
  assert.match(out,/<span>4件<\/span>/,'件数は行の数（1か月企画3日＋昔の1日）');
});

test('撮影日（複数日）：企画の編集画面に追加欄と一覧がある。昔の撮影日も入って見える。新規は空・複製はコピーしない',()=>{
  const{run,context}=makeContext({plans:[plan({id:'multi',shootDays:['2026-12-11','2026-12-10'],shootDate:'2026-12-10'}),plan({id:'old',no:2,shootDate:'2026-12-18'})]});
  run("snsOpenModal('multi')");
  let html=context.modalHtml;
  assert.match(html,/撮影日（その日に撮影する日・何日かに分けて撮る時は複数追加できます）/);
  assert.match(html,/id="sns-shootDayNew"/);assert.match(html,/id="sns-shootDayTo"/);assert.match(html,/id="sns-shootDayChips"/);assert.match(html,/onclick="snsDayAdd\('shootDays'\)"/);
  assert.match(html,/id="sns-shootDays" value="2026-12-10,2026-12-11"/,'古い順にそろえて入る');
  assert.match(html,/onclick="snsDayRemove\(&quot;shootDays&quot;,&quot;2026-12-10&quot;\)">✕/);
  assert.doesNotMatch(html,/id="sns-shootDate"/,'1日だけの入力欄はもう無い');
  assert.ok(html.indexOf('id="sns-shootDays"')<html.indexOf('id="sns-editDays"'),'撮影日 → 編集日 の順');
  assert.match(html,/編集納期（この日までに終える）[\s\S]*サムネ納期[\s\S]*投稿日/);
  run("snsOpenModal('old')");
  assert.match(context.modalHtml,/id="sns-shootDays" value="2026-12-18"/,'昔の企画の撮影日が1日として入って見える');
  assert.match(context.modalHtml,/<span class="sns-day-chip">12\/18（金）/);
  run('snsOpenModal()');assert.match(context.modalHtml,/id="sns-shootDays" value=""/);
  run("snsDuplicatePlan('multi')");assert.match(context.modalHtml,/id="sns-shootDays" value=""/,'複製は撮影日をコピーしない');
});

test('撮影日（複数日）：追加・連続でまとめて追加・外す。編集日の欄とは別々に動き、保存するまで企画は変わらない',()=>{
  const{run,context,form,calls}=makeContext({plans:[plan({id:'p1',shootDate:'2026-12-10'})]});
  Object.assign(form,SAVE_FORM,{'sns-shootDays':'2026-12-10','sns-editDays':'2026-12-20'});
  form['sns-shootDayNew']='2026-12-05';form['sns-shootDayTo']='2026-12-07';run("snsDayAdd('shootDays')");
  assert.equal(form['sns-shootDays'],'2026-12-05,2026-12-06,2026-12-07,2026-12-10');
  assert.equal(form['sns-shootDayNew'],'');assert.equal(form['sns-shootDayTo'],'');
  assert.match(context.document.getElementById('sns-shootDayChips').innerHTML,/12\/6（日）/);
  assert.equal(form['sns-editDays'],'2026-12-20','編集日の欄は変わらない');
  run("snsDayRemove('shootDays','2026-12-06')");
  assert.equal(form['sns-shootDays'],'2026-12-05,2026-12-07,2026-12-10');assert.equal(form['sns-editDays'],'2026-12-20');
  calls.length=0;form['sns-shootDayNew']='';run("snsDayAdd('shootDays')");
  assert.deepEqual(calls.filter(c=>c[0]==='toast').map(c=>c.slice(1)),[['追加する撮影日を選んでください','warn']],'メッセージは「撮影日」');
  run("snsDayAdd('postDate')");run("snsDayRemove('editDue','2026-12-10')");
  assert.equal(calls.filter(c=>c[0]==='toast').length,1,'複数日の列ではない名前は何もしない');
  assert.equal(context.S.snsPlans[0].shootDays,undefined,'保存するまで企画のデータは変わらない');assert.equal(calls.filter(c=>c[0]==='save').length,0);
});

test('撮影日（複数日）：保存すると shootDays と shootDate（一番早い日）が揃って入る。外しきれば空になり、昔の日は復活しない',()=>{
  const{run,context,form}=makeContext({plans:[plan({id:'p1',shootDate:'2026-12-10'})]});
  // 昔の企画を、撮影日をいじらずに保存しても1日の撮影日が残る（画面は shootDate を shootDays として見せている）
  run("snsOpenModal('p1')");
  const hidden=context.modalHtml.match(/id="sns-shootDays" value="([^"]*)"/)[1];
  Object.assign(form,SAVE_FORM,{'sns-id':'p1','sns-title':'極寒ラーメン選手権','sns-shootDays':hidden});
  run('snsSavePlan()');
  let p=context.S.snsPlans[0];
  assert.deepEqual(norm(p.shootDays),['2026-12-10']);assert.equal(p.shootDate,'2026-12-10');
  // 複数日に（正しい日付だけ・重複なし・古い順）
  Object.assign(form,SAVE_FORM,{'sns-id':'p1','sns-title':'極寒ラーメン選手権','sns-shootDays':'2026-12-20,2026-12-10,bad,2026-12-20,,2026-13-45,2026-12-15'});
  run('snsSavePlan()');
  p=context.S.snsPlans[0];
  assert.deepEqual(norm(p.shootDays),['2026-12-10','2026-12-15','2026-12-20']);assert.equal(p.shootDate,'2026-12-10','shootDate は一番早い日');
  // 全部外す
  Object.assign(form,SAVE_FORM,{'sns-id':'p1','sns-title':'極寒ラーメン選手権','sns-shootDays':''});
  run('snsSavePlan()');
  p=context.S.snsPlans[0];
  assert.deepEqual(norm(p.shootDays),[]);assert.equal(p.shootDate,'');
  assert.deepEqual(norm(run("_snsPlanDays(S.snsPlans[0],'shootDays')")),[],'昔の撮影日が復活しない');
  // 新しい企画
  Object.assign(form,SAVE_FORM,{'sns-title':'新しい1か月企画','sns-shootDays':'2026-12-12,2026-12-05'});
  run('snsSavePlan()');
  assert.deepEqual(norm(context.S.snsPlans[1].shootDays),['2026-12-05','2026-12-12']);assert.equal(context.S.snsPlans[1].shootDate,'2026-12-05');
  assert.equal(context.S.snsPlans[1].editDue,'2026-12-20','他の日付は別のまま');
});

test('撮影日（複数日）：ドラッグで移す・足す。Option で落とすと元の日を残してコピー。ほかの項目と編集日には触れない',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',title:'1か月企画',shootDays:['2026-12-10','2026-12-11'],shootDate:'2026-12-10',editDays:['2026-12-20'],postDate:'2026-12-30'})]});
  const shoot=()=>norm(context.S.snsPlans[0].shootDays),edit=()=>norm(context.S.snsPlans[0].editDays);
  const drop=(raw,date,field,opt)=>run(`_snsDrop(${copyEv(raw,opt)},'${date}','${field}')`);
  const toast=()=>calls.filter(c=>c[0]==='toast').at(-1).slice(1);
  // 移す：12/11 のカード → 12/15
  drop('sns:p1@2026-12-11@shootDays','2026-12-15','shootDays');
  assert.deepEqual(shoot(),['2026-12-10','2026-12-15']);assert.equal(toast()[0],'撮影日 12/11 を 2026-12-15 に移しました');
  // 一番早い日を動かしたら shootDate も追いかける
  drop('sns:p1@2026-12-10@shootDays','2026-12-18','shootDays');
  assert.deepEqual(shoot(),['2026-12-15','2026-12-18']);assert.equal(context.S.snsPlans[0].shootDate,'2026-12-15');
  // Option でコピー
  drop('sns:p1@2026-12-15@shootDays','2026-12-16','shootDays',{alt:true});
  assert.deepEqual(shoot(),['2026-12-15','2026-12-16','2026-12-18']);assert.equal(toast()[0],'撮影日 12/15 を 12/16 にもコピーしました（12/15 も残しています）');
  // 日付未設定のカード（from なし）は足す・すでにある日は増えない
  drop('sns:p1','2026-12-01','shootDays');
  assert.deepEqual(shoot(),['2026-12-01','2026-12-15','2026-12-16','2026-12-18']);assert.equal(context.S.snsPlans[0].shootDate,'2026-12-01');
  drop('sns:p1','2026-12-01','shootDays',{alt:true});
  assert.deepEqual(toast(),['12/1は、すでに撮影日です','warn']);
  // 編集日・投稿日・企画の数には触れない
  assert.deepEqual(edit(),['2026-12-20']);assert.equal(context.S.snsPlans[0].postDate,'2026-12-30');assert.equal(context.S.snsPlans.length,1);
  // snsSetDate（日付1つの書き方）でも、文字列で上書きせず足す
  run("snsSetDate('p1','shootDays','2026-12-25')");
  assert.deepEqual(shoot(),['2026-12-01','2026-12-15','2026-12-16','2026-12-18','2026-12-25']);
  // 権限が無い人は動かせない
  const denied=makeContext({owner:false,roles:[],plans:[plan({id:'p1',shootDays:['2026-12-10'],shootDate:'2026-12-10'})]});
  denied.run(`_snsDrop(${copyEv('sns:p1@2026-12-10@shootDays',{alt:true})},'2026-12-15','shootDays')`);
  assert.deepEqual(norm(denied.context.S.snsPlans[0].shootDays),['2026-12-10']);
});

test('撮影日と編集日を左右に並べた時：別の列のカードを落としても、同じ日付の元の日を消さず、落とした列に足すだけ',()=>{
  // 撮影日にも編集日にも 12/11 がある企画。編集日の 12/11 のカードを撮影日の枠へ（その逆も）落とす
  const{run,context}=makeContext({plans:[plan({id:'p1',shootDays:['2026-12-10','2026-12-11'],shootDate:'2026-12-10',editDays:['2026-12-11','2026-12-12'],postDate:'2026-12-30'})]});
  const shoot=()=>norm(context.S.snsPlans[0].shootDays),edit=()=>norm(context.S.snsPlans[0].editDays);
  const drop=(raw,date,field,opt)=>run(`_snsDrop(${copyEv(raw,opt)},'${date}','${field}')`);
  drop('sns:p1@2026-12-11@editDays','2026-12-14','shootDays');
  assert.deepEqual(shoot(),['2026-12-10','2026-12-11','2026-12-14'],'編集日のカードは、撮影日の 12/11 を動かさない（足すだけ）');
  assert.deepEqual(edit(),['2026-12-11','2026-12-12'],'編集日は変わらない');
  drop('sns:p1@2026-12-11@editDays','2026-12-15','shootDays',{alt:true});
  assert.deepEqual(shoot(),['2026-12-10','2026-12-11','2026-12-14','2026-12-15']);assert.deepEqual(edit(),['2026-12-11','2026-12-12']);
  drop('sns:p1@2026-12-11@shootDays','2026-12-17','editDays');
  assert.deepEqual(edit(),['2026-12-11','2026-12-12','2026-12-17'],'撮影日のカードは、編集日の 12/11 を動かさない（足すだけ）');
  assert.deepEqual(shoot(),['2026-12-10','2026-12-11','2026-12-14','2026-12-15'],'撮影日は変わらない');
  // 同じ列のカードなら今までどおり「移す」
  drop('sns:p1@2026-12-11@shootDays','2026-12-19','shootDays');
  assert.deepEqual(shoot(),['2026-12-10','2026-12-14','2026-12-15','2026-12-19']);
  // 投稿日の枠に落とすと投稿日だけ変わる
  drop('sns:p1@2026-12-11@editDays','2026-12-31','postDate');
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-31');assert.deepEqual(edit(),['2026-12-11','2026-12-12','2026-12-17']);
  // ドラッグ開始の荷物は、どの列のカードかを持つ（古い形＝列なしは「同じ列」として読む）
  run(`_snsDragStart({currentTarget:{dataset:{snsId:'p1',snsFrom:'2026-12-11',snsField:'editDays'},classList:{add(){}}},dataTransfer:{setData:(t,v)=>{globalThis.__payload=v},effectAllowed:''}})`);
  assert.equal(run('globalThis.__payload'),'sns:p1@2026-12-11@editDays');
});

test('撮影日（複数日）：一覧は3日まで全部・それ以上は「ほか◯日」。左右比較に出て、落とす枠の列名は shootDays。保存した左右の基準（古い名前・添字）も同じ撮影日として読む',()=>{
  const{run}=makeContext({plans:[
    plan({id:'a',no:1,title:'3日',shootDays:['2026-12-10','2026-12-11','2026-12-12'],shootDate:'2026-12-10',editDays:[]}),
    plan({id:'b',no:2,title:'5日',shootDays:['2026-12-10','2026-12-11','2026-12-12','2026-12-13','2026-12-14'],shootDate:'2026-12-10',editDays:[]}),
    plan({id:'c',no:3,title:'昔の',shootDate:'2026-12-09',editDays:[]}),
    plan({id:'d',no:4,title:'なし',shootDays:[],shootDate:'',editDays:[]}),
  ]});
  run("setSnsTab('list')");
  const list=run('_snsListHtml()');
  assert.match(list,/<td>12\/10・12\/11・12\/12<\/td><td><\/td><td>12\/12<\/td>/);
  assert.match(list,/<td>12\/10・12\/11 ほか3日<\/td>/);
  assert.match(list,/<td>12\/9<\/td>/,'昔の企画の撮影日は1日として出る');
  run("setSnsTab('calendar')");run('setSnsCompare(true)');
  const[left,right]=panes(run('_snsCalendarHtml()'));
  assert.match(left,/aria-label="左：撮影日カレンダー"/);assert.match(right,/aria-label="右：投稿日カレンダー"/);
  assert.match(left,/ondrop="_snsDrop\(event,'2026-12-11','shootDays'\)"/);assert.match(left,/ondragover="_snsDragOver\(event,'shootDays'\)"/);
  assert.equal((left.match(/data-sns-from=/g)||[]).length,9,'3日＋5日＋昔の1日');
  assert.match(run('_snsCalendarHtml()'),/撮影日は、Option（Windows は Alt）を押しながらドラッグして落とすと、元の日を残したままコピーできます/);
  // 撮影日と編集日を並べる
  run(`setSnsCompareBasis('b',${run("SNS_DATE_FIELDS.findIndex(f=>f[0]==='editDays')")})`);
  assert.match(run('_snsCalendarHtml()'),/撮影日と編集日は、Option（Windows は Alt）を押しながらドラッグして落とすと、元の日を残したままコピーできます/);
  // 保存した左右の基準：今の列名・古い列名（shootDate）・古い添字（1＝撮影日）はどれも 撮影日｜投稿日
  const pairOf=storage=>{const c=makeContext({plans:[plan()],storage});return norm(c.run("_snsComparePair().map(i=>SNS_DATE_FIELDS[i][0])"));};
  assert.deepEqual(pairOf({ef_sns_compare:'{"on":true,"pair":["shootDays","postDate"]}'}),['shootDays','postDate']);
  assert.deepEqual(pairOf({ef_sns_compare:'{"on":true,"pair":["shootDate","postDate"]}'}),['shootDays','postDate'],'版07までに保存した列名');
  assert.deepEqual(pairOf({ef_sns_compare:'{"on":true,"pair":[1,0]}'}),['shootDays','postDate'],'版05までに保存した添字');
  assert.deepEqual(pairOf({ef_sns_compare:'{"on":true,"pair":["editDue","shootDate"]}'}),['editDue','shootDays'],'右側でも読み替える');
  // 保存し直すと新しい列名で書く
  const st={ef_sns_compare:'{"on":true,"pair":["shootDate","postDate"]}'};const c=makeContext({plans:[plan()],storage:st});c.run("setSnsCompareBasis('b',2)");
  assert.deepEqual(JSON.parse(st.ef_sns_compare).pair,['shootDays','editDays']);
});

// ---- 日付の空きをダブルタップして、その日が入った企画を追加する（会長 2026-12-12）----
const tapHelper=ctx=>(date,field,{t=1000,x=10,y=10,card=false}={})=>{
  ctx.context.ev={target:{closest:()=>card?{}:null},clientX:x,clientY:y};
  ctx.run(`Date.now=()=>${t}`);
  ctx.run(`_snsDayTap(ev,'${date}','${field}')`);
};

test('ダブルタップ：日付の枠を同じ場所で素早く2回タップすると、その日が入った「企画を追加」が開く（1回では開かない）',()=>{
  const ctx=makeContext({plans:[plan()]}),tap=tapHelper(ctx),{context,calls}=ctx;
  tap('2026-12-20','postDate',{t:1000});
  assert.equal(calls.filter(c=>c[0]==='modal').length,0,'1回では開かない');
  tap('2026-12-20','postDate',{t:1300,x:14,y:12});
  assert.equal(calls.filter(c=>c[0]==='modal').length,1);
  assert.match(context.modalHtml,/企画を追加（投稿日 12\/20）/,'どの日付を入れて開いたかが題に出る');
  assert.doesNotMatch(context.modalHtml,/複製/);
  assert.match(context.modalHtml,/id="sns-postDate" value="2026-12-20"/);
  assert.match(context.modalHtml,/id="sns-title" value=""/,'企画名は空');
  assert.equal(calls.filter(c=>c[0]==='save').length,0,'保存するまで何も作らない');
  assert.equal(context.S.snsPlans.length,1);
  // 開いたあとは記録を空にする：続けて1回タップしても、また開くことはない
  tap('2026-12-20','postDate',{t:1500});
  assert.equal(calls.filter(c=>c[0]==='modal').length,1);
});

test('ダブルタップ：遅い・遠い・別の日の枠・カードの上は「ダブルタップ」にならない',()=>{
  const ctx=makeContext({plans:[plan()]}),tap=tapHelper(ctx),{calls}=ctx,opened=()=>calls.filter(c=>c[0]==='modal').length;
  tap('2026-12-20','postDate',{t:1000});tap('2026-12-20','postDate',{t:1600});
  assert.equal(opened(),0,'0.45秒より遅い');
  tap('2026-12-20','postDate',{t:5000,x:10,y:10});tap('2026-12-20','postDate',{t:5200,x:90,y:10});
  assert.equal(opened(),0,'30px より離れている');
  tap('2026-12-21','postDate',{t:7000});tap('2026-12-22','postDate',{t:7100});
  assert.equal(opened(),0,'別の日の枠');
  tap('2026-12-23','postDate',{t:9000,card:true});tap('2026-12-23','postDate',{t:9100,card:true});
  assert.equal(opened(),0,'企画のカード・ボタンの上のタップは対象外');
  // 別の日を間にはさんでも、その日の枠で素早く2回なら開く
  tap('2026-12-24','postDate',{t:11000});tap('2026-12-25','postDate',{t:11100});tap('2026-12-25','postDate',{t:11200});
  assert.equal(opened(),1);
  // 日付の列が違う（左右に並べた別の側）なら、同じ日でも別の枠
  tap('2026-12-26','postDate',{t:13000});tap('2026-12-26','shootDays',{t:13100});
  assert.equal(opened(),1);
});

test('ダブルタップ：撮影日・編集日の枠なら、その日を1日だけ入れた状態で開く（チップと隠し欄にも入る）。納期の枠はその納期に入る',()=>{
  const ctx=makeContext({plans:[plan()]}),{context,run}=ctx;
  run("snsAddOnDate('shootDays','2026-12-20')");
  assert.match(context.modalHtml,/企画を追加（撮影日 12\/20）/);
  assert.match(context.modalHtml,/id="sns-shootDays" value="2026-12-20"/);
  assert.match(context.modalHtml,/12\/20（日）/,'チップにも出る');
  assert.match(context.modalHtml,/id="sns-editDays" value=""/,'ほかの日付は入らない');
  assert.match(context.modalHtml,/id="sns-postDate" value=""/);
  run("snsAddOnDate('editDays','2026-12-21')");
  assert.match(context.modalHtml,/企画を追加（編集日 12\/21）/);
  assert.match(context.modalHtml,/id="sns-editDays" value="2026-12-21"/);
  assert.match(context.modalHtml,/id="sns-shootDays" value=""/);
  run("snsAddOnDate('editDue','2026-12-22')");
  assert.match(context.modalHtml,/id="sns-editDue" value="2026-12-22"/);
  run("snsAddOnDate('thumbDue','2026-12-23')");
  assert.match(context.modalHtml,/id="sns-thumbDue" value="2026-12-23"/);
  assert.match(context.modalHtml,/id="sns-editDue" value=""/);
});

test('ダブルタップ：見ているアカウントが最初から入る。間違った日付・知らない列では開かない。複製の題は今までどおり',()=>{
  const ctx=makeContext({plans:accountPlans()}),{context,run,calls}=ctx;
  run("setSnsAccount('MonoPods')");run("snsAddOnDate('postDate','2026-12-20')");
  assert.match(context.modalHtml,/id="sns-account" value="MonoPods"/);
  run("setSnsAccount('__none__')");run("snsAddOnDate('postDate','2026-12-20')");
  assert.match(context.modalHtml,/id="sns-account" value=""/);
  const before=calls.filter(c=>c[0]==='modal').length;
  run("snsAddOnDate('postDate','2026-02-30')");run("snsAddOnDate('なにか','2026-12-20')");run("snsAddOnDate('postDate','')");
  assert.equal(calls.filter(c=>c[0]==='modal').length,before);
  run("snsDuplicatePlan('b1')");
  assert.match(context.modalHtml,/企画を複製して追加/);
  // タイトルに入る文字は無害化される
  run("snsOpenModal('',{modalTitle:'<img src=x onerror=alert(1)>'})");
  assert.doesNotMatch(context.modalHtml,/<img/);
});

test('ダブルタップ：編集できる人の日付の枠だけが反応する。1つで見る時も左右に並べる時も、その側の日付の列が入る',()=>{
  const owner=makeContext({plans:[plan()]});
  const one=owner.run('_snsCalendarHtml()');
  assert.match(one,/class="case-calendar-day sns-cal-day [^"]*"[^>]*data-calendar-date="2026-12-14"[^>]*onclick="_snsDayTap\(event,'2026-12-14','postDate'\)"/);
  assert.match(one,/ダブルタップ（ダブルクリック）すると、その日を投稿日にした企画の追加画面が開きます/);
  owner.run('setSnsBasis(2)');
  assert.match(owner.run('_snsCalendarHtml()'),/_snsDayTap\(event,'2026-12-14','editDays'\)/);
  owner.run('setSnsCompare(true)');
  const cmp=owner.run('_snsCalendarHtml()'),[ia,ib]=JSON.parse(JSON.stringify(owner.run('_snsComparePair()'))),fields=[ia,ib].map(i=>JSON.parse(JSON.stringify(owner.run('SNS_DATE_FIELDS')))[i][0]);
  fields.forEach(f=>assert.match(cmp,new RegExp(`_snsDayTap\\(event,'2026-12-14','${f}'\\)`),`${f} の側の枠`));
  assert.match(cmp,/その側の日付/);
  assert.match(cmp,/空いている所|空いている/);
  // 閲覧だけの人：反応する枠も説明も出さない・呼ばれても作らない
  const viewer=makeContext({owner:false,plans:[plan()]});
  const v=viewer.run('_snsCalendarHtml()');
  assert.doesNotMatch(v,/_snsDayTap|ダブルタップ/);
  viewer.run("snsAddOnDate('postDate','2026-12-20')");
  assert.equal(viewer.context.modalHtml,undefined);
  assert.ok(viewer.calls.some(c=>c[0]==='toast'&&c[1]==='権限がありません'));
});

test('ダブルタップ：日付の枠は指のダブルタップで拡大されず、ダブルクリックで文字が選択されない（CSS）・使い方ガイドにも書いてある',()=>{
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.sns-cal-day\{[^}]*touch-action:manipulation[^}]*user-select:none/);
  assert.match(html,/snsboard:\{purpose:[^\n]*日付の空いている所をダブルタップ/);
});

// ─── 日付の前後の確認（会長 2026-12-17「投稿日よりも後に編集日が来たら警告／撮影日よりも編集日が前に来たら警告」） ───
const issues=(run,p)=>JSON.parse(JSON.stringify(run(`_snsDateIssues(${JSON.stringify(p)})`)));

test('日付の前後：編集日が撮影日（初日）より前・投稿日より後の2つだけを警告する。同じ日・撮影の合間の編集・欠けている日付は警告しない',()=>{
  const{run}=makeContext({plans:[]});
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],editDays:['2026-12-18'],postDate:'2026-12-25'}),['編集日（12/18）が撮影日（12/20）より前です']);
  assert.deepEqual(issues(run,{shootDays:['2026-12-10'],editDays:['2026-12-12','2026-12-22'],postDate:'2026-12-20'}),['編集日（12/22）が投稿日（12/20）より後です'],'編集日は最後の日を投稿日と比べる');
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],editDays:['2026-12-18','2026-12-26'],postDate:'2026-12-25'}),['編集日（12/18）が撮影日（12/20）より前です','編集日（12/26）が投稿日（12/25）より後です'],'両方なら2つ');
  // 同じ日は矛盾にしない（撮った日に編集・編集した日に投稿）
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],editDays:['2026-12-20'],postDate:'2026-12-20'}),[]);
  // 何日かに分けて撮る企画：撮影の合間に編集するのは普通（撮影日の初日と比べる）
  assert.deepEqual(issues(run,{shootDays:['2026-12-10','2026-12-20'],editDays:['2026-12-12'],postDate:'2026-12-25'}),[]);
  // 昔の企画（撮影日が shootDate の1つだけ）も比べる
  assert.deepEqual(issues(run,{shootDate:'2026-12-10',editDays:['2026-12-08']}),['編集日（12/8）が撮影日（12/10）より前です']);
  // 比べる相手が無ければ何も言わない
  assert.deepEqual(issues(run,{editDays:['2026-12-08'],postDate:''}),[]);
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],postDate:'2026-12-25'}),[],'編集日が無い');
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],editDays:['bad'],postDate:'2026-13-45'}),[],'日付でない値は比べない');
  // 指示の2つ以外は比べない（投稿日と撮影日・編集納期・サムネ納期）
  assert.deepEqual(issues(run,{shootDays:['2026-12-20'],editDue:'2026-12-01',thumbDue:'2026-12-31',postDate:'2026-12-05'}),[]);
  assert.deepEqual(issues(run,{shootDays:['2026-12-10'],editDays:['2026-12-15'],editDue:'2026-12-12',postDate:'2026-12-20'}),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(run('_snsDateIssues(null)'))),[]);
});

test('日付の前後：保存は止めずに警告の知らせを出す。合っていれば今までどおりの知らせ',()=>{
  const{run,context,calls,form}=makeContext({plans:[]});
  Object.assign(form,SAVE_FORM,{'sns-title':'撮る前に編集','sns-shootDays':'2026-12-20','sns-editDays':'2026-12-18','sns-postDate':'2026-12-25'});
  run('snsSavePlan()');
  assert.equal(context.S.snsPlans.length,1,'保存はされる');
  assert.deepEqual(calls.filter(c=>c[0]==='toast').pop(),['toast','企画を保存しました（注意：編集日（12/18）が撮影日（12/20）より前です）','warn']);
  Object.assign(form,SAVE_FORM,{'sns-title':'両方合わない','sns-shootDays':'2026-12-20','sns-editDays':'2026-12-18,2026-12-26','sns-postDate':'2026-12-25'});
  run('snsSavePlan()');
  assert.deepEqual(calls.filter(c=>c[0]==='toast').pop(),['toast','企画を保存しました（注意：編集日（12/18）が撮影日（12/20）より前です ほか1件）','warn']);
  Object.assign(form,SAVE_FORM,{'sns-title':'順番どおり','sns-shootDays':'2026-12-10','sns-editDays':'2026-12-11','sns-postDate':'2026-12-14'});
  run('snsSavePlan()');
  assert.deepEqual(calls.filter(c=>c[0]==='toast').pop(),['toast','企画を保存しました','']);
});

test('日付の前後：カレンダーでドラッグして前後が逆になっても動かせて、知らせに警告が付く',()=>{
  const{run,context,calls}=makeContext({plans:[plan({id:'p1',shootDays:['2026-12-10'],shootDate:'2026-12-10',editDays:['2026-12-11'],postDate:'2026-12-14'})]});
  const last=()=>calls.filter(c=>c[0]==='toast').pop();
  run("snsSetDate('p1','postDate','2026-12-09')");
  assert.equal(context.S.snsPlans[0].postDate,'2026-12-09','移動は止めない');
  assert.deepEqual(last(),['toast','投稿日を2026-12-09に変更しました（注意：編集日（12/11）が投稿日（12/9）より後です）','warn']);
  run("snsSetDate('p1','postDate','2026-12-14')");
  assert.deepEqual(last(),['toast','投稿日を2026-12-14に変更しました','']);
  run("snsMoveDay('p1','shootDays','2026-12-10','2026-12-12')");
  assert.deepEqual(last(),['toast','撮影日 12/10 を 2026-12-12 に移しました（注意：編集日（12/11）が撮影日（12/12）より前です）','warn']);
  run("snsMoveDay('p1','editDays','2026-12-11','2026-12-13')");
  assert.deepEqual(last(),['toast','編集日 12/11 を 2026-12-13 に移しました','']);
  run("snsMoveDay('p1','editDays','2026-12-13','2026-12-16',true)");
  assert.deepEqual(last(),['toast','編集日 12/13 を 12/16 にもコピーしました（12/13 も残しています）（注意：編集日（12/16）が投稿日（12/14）より後です）','warn']);
});

test('日付の前後：カード・日付未設定・一覧に「日付要確認」の印、上に件数と企画の一覧（絞り込みに合わせる）。合っている企画には何も出ない',()=>{
  const{run}=makeContext({plans:[
    plan({id:'bad',no:1,title:'撮る前に編集',account:'MonoPods',shootDays:['2026-12-20'],editDays:['2026-12-18'],postDate:'2026-12-25'}),
    plan({id:'ok',no:2,title:'順番どおり',account:'MonoPods',shootDays:['2026-12-10'],editDays:['2026-12-11'],postDate:'2026-12-14'}),
    plan({id:'late',no:3,title:'投稿の後に編集',account:'別アカ',shootDays:['2026-12-10'],editDays:['2026-12-16'],postDate:''}),
  ]});
  // 投稿日の基準：日付のあるカードと、日付未設定の欄の両方に印
  const cal=run('_snsCalendarHtml()');
  const card=id=>cal.match(new RegExp(`<button type="button" class="case-calendar-item[^"]*"[^>]*data-sns-id="${id}"[\\s\\S]*?</button>`))[0];
  assert.match(card('bad'),/<em class="sns-date-flag" title="編集日（12\/18）が撮影日（12\/20）より前です">日付要確認<\/em>/);
  assert.match(card('bad'),/title="No\.1 撮る前に編集\n編集日（12\/18）が撮影日（12\/20）より前です"/,'カードに重ねると何が合わないかが出る');
  assert.doesNotMatch(card('ok'),/sns-date-flag/);
  // 編集日の基準：何日目のカードにも印（企画ごとの判定）
  run('setSnsBasis(2)');
  assert.match(run('_snsCalendarHtml()'),/data-sns-id="bad" data-sns-from="2026-12-18"[\s\S]*?sns-date-flag/);
  // 投稿日が無い企画は投稿日の基準では日付未設定の欄に出る（ここでは編集日と投稿日は比べられないので印なし）
  run('setSnsBasis(0)');
  assert.doesNotMatch(run('_snsCalendarHtml()').match(/case-calendar-unset[\s\S]*$/)[0],/sns-date-flag/);
  // 一覧
  run("setSnsTab('list')");
  const list=run('_snsListHtml()');
  assert.match(list,/<td class="sns-title-cell"><b>撮る前に編集<\/b><em class="sns-date-flag"/);
  assert.doesNotMatch(list.match(/<b>順番どおり<\/b>[\s\S]*?<\/tr>/)[0],/sns-date-flag/);
  // 上の件数：予定にも一覧にも出る。企画を開くボタン付き
  const board=run('rSnsBoard()');
  assert.match(board,/<details class="sns-issue-bar"><summary>日付の前後が合わない企画が 1件 あります<\/summary>/);
  assert.match(board,/onclick="snsOpenModal\(&quot;bad&quot;\)">No\.1 撮る前に編集<\/button><span>編集日（12\/18）が撮影日（12\/20）より前です<\/span>/);
  run("setSnsTab('calendar')");
  assert.match(run('rSnsBoard()'),/sns-issue-bar/);
  // アカウントの絞り込みに合わせる
  run("setSnsAccount('別アカ')");
  assert.doesNotMatch(run('rSnsBoard()'),/sns-issue-bar/,'別アカの企画は合っている');
  run("setSnsAccount('')");
  // 全部合っていれば何も出さない
  const clean=makeContext({plans:[plan({id:'ok',shootDays:['2026-12-10'],editDays:['2026-12-11'],postDate:'2026-12-14'})]});
  assert.doesNotMatch(clean.run('rSnsBoard()'),/sns-issue-bar|sns-date-flag/);
});

test('日付の前後：企画を開くと何が合わないかが出て、日付を変える・撮影日や編集日を足すたびに出し直す（保存はしない）',()=>{
  const{run,context,form,calls}=makeContext({plans:[plan({id:'p1',shootDays:['2026-12-20'],shootDate:'2026-12-20',editDays:['2026-12-18'],postDate:'2026-12-25'})]});
  run("snsOpenModal('p1')");
  assert.match(context.modalHtml,/<div class="sns-date-warn" id="sns-date-warn" role="status" aria-live="polite"><b>日付の前後を確認してください<\/b><ul><li>編集日（12\/18）が撮影日（12\/20）より前です<\/li><\/ul><span>このままでも保存できます。<\/span><\/div>/);
  assert.match(context.modalHtml,/id="sns-postDate" value="2026-12-25" onchange="snsCheckModalDates\(\)"/,'1つの日付の欄は変えたら確かめ直す');
  assert.ok(context.modalHtml.indexOf('id="sns-postDate"')<context.modalHtml.indexOf('id="sns-date-warn"'),'日付の欄の下に出す');
  // 新しい企画（合っている・空）は枠が空（CSS で見えない）
  run("snsOpenModal()");
  assert.match(context.modalHtml,/id="sns-date-warn" role="status" aria-live="polite"><\/div>/);
  // 画面の中で日付を変える
  Object.assign(form,SAVE_FORM,{'sns-date-warn':'','sns-shootDays':'2026-12-20','sns-editDays':'2026-12-18','sns-postDate':'2026-12-25'});
  const box=()=>context.document.getElementById('sns-date-warn').innerHTML;
  run('snsCheckModalDates()');
  assert.match(box(),/編集日（12\/18）が撮影日（12\/20）より前です/);
  // 撮影日を 12/15 に足す → 初日が 12/15 になり合う
  Object.assign(form,{'sns-shootDayNew':'2026-12-15','sns-shootDayTo':''});
  run("snsDayAdd('shootDays')");
  assert.equal(box(),'','撮影日を足すと出し直す');
  // 編集日を 12/26 に足す → 投稿日より後
  Object.assign(form,{'sns-editDayNew':'2026-12-26','sns-editDayTo':''});
  run("snsDayAdd('editDays')");
  assert.match(box(),/編集日（12\/26）が投稿日（12\/25）より後です/);
  run("snsDayRemove('editDays','2026-12-26')");
  assert.equal(box(),'','外しても出し直す');
  form['sns-postDate']='2026-12-17';run('snsCheckModalDates()');
  assert.match(box(),/編集日（12\/18）が投稿日（12\/17）より後です/);
  assert.equal(calls.filter(c=>c[0]==='save').length,0,'確かめるだけで保存しない');
  // 画面が開いていなければ何もしない
  delete form['sns-date-warn'];assert.doesNotThrow(()=>run('snsCheckModalDates()'));
});

test('日付の前後：印と警告の見た目（CSS）・使い方ガイド',()=>{
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.sns-date-flag\{[^}]*background:#fff;color:var\(--app-danger\)/,'白地に赤字（赤いカードの上でも読める）');
  assert.match(css,/\.sns-date-warn:empty\{display:none\}/);
  assert.match(css,/\.sns-issue-bar\{/);
  assert.match(html,/snsboard:\{purpose:[^\n]*編集日が撮影日より前、または投稿日より後になっている企画は/);
});

// ─── アカウント追加（会長 2026-12-20「アカウント追加できるようにして」） ───
test('アカウント追加：登録の置き場は共有データ snsAccounts。版・ガイド・CSS にも入っている',()=>{
  assert.match(html,/const TEAM_KEYS=\[[^\]]*'snsPlans','snsAccounts'/,'shared/mcapp で共有する');
  assert.match(html,/function defState\(\)\{return\{[\s\S]{0,800}snsAccounts:\[\]/);
  assert.match(html,/\['tasks','habits'[^\]]*'snsAccounts'[^\]]*\]\.forEach\(k=>\{if\(!Array\.isArray\(S\[k\]\)\)/,'クラウド取り込み後も配列を保証する');
  assert.match(html,/snsboard:\{purpose:[^\n]*「＋ アカウント追加」で、企画がまだ無くてもアカウントを先に登録できます/);
  const css=fs.readFileSync(path.resolve(__dirname,'..','app-ui.css'),'utf8');
  assert.match(css,/\.sns-account-row\{/);assert.match(css,/\.sns-account-list\{/);
});

test('アカウント追加：企画が1件も無くても入口が出て、追加するとそのアカウントに切り替わる',()=>{
  const{context,run,form,calls}=makeContext({plans:[]});
  // 入口は予定にも一覧にも出る
  assert.match(run('rSnsBoard()'),/＋ アカウント追加/);
  run("setSnsTab('list')");assert.match(run('rSnsBoard()'),/＋ アカウント追加/);
  run('snsOpenAccountModal()');
  assert.match(context.modalHtml,/アカウントを追加/);
  assert.match(context.modalHtml,/id="sns-newAccount"[^>]*maxlength="40"/);
  assert.match(context.modalHtml,/onclick="snsAddAccount\(\)">追加<\/button>/);
  assert.match(context.modalHtml,/event\.isComposing/,'日本語の変換を確定する Enter では追加しない');
  assert.doesNotMatch(context.modalHtml,/いまあるアカウント/,'まだ1件も無い');
  // 空・長すぎ・権限なしは追加しない
  form['sns-newAccount']='   ';run('snsAddAccount()');
  assert.equal(context.S.snsAccounts.length,0);assert.equal(calls.filter(c=>c[0]==='save').length,0);
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='アカウント名を入力してください'));
  form['sns-newAccount']='あ'.repeat(41);run('snsAddAccount()');
  assert.equal(context.S.snsAccounts.length,0);
  // 追加：前後の空白は削り、間の空白は1つに。保存して、そのアカウントに切り替える
  form['sns-newAccount']='  Mono   Pods ';run('snsAddAccount()');
  assert.equal(context.S.snsAccounts.length,1);
  const a=context.S.snsAccounts[0];
  assert.equal(a.name,'Mono Pods');assert.ok(a.id&&a.updatedAt>0);assert.equal(a.updatedBy,'owner@example.com');assert.equal(!!a.deleted,false);
  assert.equal(calls.filter(c=>c[0]==='save').length,1);
  assert.ok(calls.some(c=>c[0]==='closeModal'));
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='アカウント「Mono Pods」を追加しました'));
  assert.equal(run('SNS_ACCOUNT'),'Mono Pods');
  assert.equal(run('_snsAccountNow()'),'Mono Pods','企画が0件でも、追加したアカウントは有効なまま（「すべて」に戻されない）');
  // 件数0で札に出る
  const bar=run('_snsAccountBarHtml()');
  assert.match(bar,/aria-pressed="true"[^>]*>Mono Pods <small>0<\/small>/);
  assert.match(bar,/＋ アカウント追加/);
  // 企画の追加画面にも、最初から入って候補にも出る
  run('snsOpenModal()');
  assert.match(context.modalHtml,/id="sns-account" value="Mono Pods"/);
  assert.match(context.modalHtml,/<datalist id="sns-acc-list"><option value="Mono Pods">/);
});

test('アカウント追加：同じ名前（空白・全角半角・大文字小文字の違い）は重ねない。企画に入っている名前とも重ねない',()=>{
  const{context,run,form,calls}=makeContext({plans:accountPlans(),accounts:[{id:'r1',name:'Reg垢',updatedAt:1}]});
  for(const name of['monopods','ＭｏｎｏＰｏｄｓ',' MonoPods ','reg垢','Reg垢']){
    form['sns-newAccount']=name;run('snsAddAccount()');
  }
  assert.equal(context.S.snsAccounts.length,1,'増えない');
  assert.equal(calls.filter(c=>c[0]==='save').length,0);
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='「MonoPods」はすでにあります'));
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='「Reg垢」はすでにあります'));
  // 別の名前なら足せる
  form['sns-newAccount']='新垢';run('snsAddAccount()');
  assert.equal(context.S.snsAccounts.length,2);
});

test('アカウント追加：登録だけのアカウントも一覧・件数0・並び（五十音）に出て、企画に使われている名前とは重ならない',()=>{
  const{run}=makeContext({plans:accountPlans(),accounts:[
    {id:'r1',name:'あ新垢',updatedAt:1},
    {id:'r2',name:'monopods',updatedAt:1},                 // 企画の MonoPods と同じ名前（表記ゆれ）→ 別の札にしない
    {id:'r3',name:'消した垢',deleted:true,updatedAt:1},     // 消した印 → 出さない
    {id:'r4',name:'あ新垢',updatedAt:2},                   // 同じ名前の重複登録 → 1つ
    {name:'idなし'},null,                                   // 壊れた行は無視
  ]});
  const list=JSON.parse(run('JSON.stringify(_snsAccounts().list)'));
  assert.deepEqual(list,[['MonoPods',2],['あ新垢',0],['サブ垢',1]]);
  assert.deepEqual(JSON.parse(run('JSON.stringify(_snsRegisteredAccounts().map(a=>a.id))')),['r1','r2']);
  const bar=run('_snsAccountBarHtml()');
  assert.match(bar,/>あ新垢 <small>0<\/small>/);assert.doesNotMatch(bar,/消した垢|idなし/);
  assert.match(bar,/>すべて <small>4<\/small>/,'「すべて」の数は企画の数のまま');
  // 0件のアカウントを選んでも空の画面に取り残されない代わりに、そのアカウントの（0件の）画面になる
  run("setSnsAccount('あ新垢')");
  assert.equal(run('_snsAccountNow()'),'あ新垢');assert.equal(run('_snsFiltered().length'),0);
});

test('アカウント追加：登録だけの（企画が無い）アカウントは取り消せる。企画で使われている物・権限が無い人は取り消せない。消した印で残る',()=>{
  const{context,run,form,calls}=makeContext({plans:accountPlans(),accounts:[
    {id:'r1',name:'空の垢',updatedAt:1},{id:'r2',name:'MonoPods',updatedAt:1},{id:'r3',name:'空の垢',updatedAt:2},
  ]});
  run('snsOpenAccountModal()');
  assert.match(context.modalHtml,/いまあるアカウント/);
  assert.match(context.modalHtml,/<span class="sns-account-name">空の垢<\/span><small>0件<\/small><button[^>]*snsRemoveAccount\(&quot;r1&quot;\)/,'0件の登録だけに取り消しが付く');
  assert.doesNotMatch(context.modalHtml,/MonoPods<\/span><small>2件<\/small><button/,'企画で使われている物には付かない');
  // 企画で使われている名前の登録は取り消せない
  run("snsRemoveAccount('r2')");
  assert.equal(!!context.S.snsAccounts[1].deleted,false);
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='企画で使われているアカウントは取り消せません'));
  // 取り消す：配列から抜かず deleted の印（同期で戻らない）。同じ名前の重複登録もまとめて
  run("setSnsAccount('空の垢')");
  const before=context.S.snsAccounts.length;
  run("snsRemoveAccount('r1')");
  assert.equal(context.S.snsAccounts.length,before,'配列から抜かない');
  assert.equal(context.S.snsAccounts[0].deleted,true);assert.equal(context.S.snsAccounts[2].deleted,true);
  assert.ok(context.S.snsAccounts[0].updatedAt>1&&context.S.snsAccounts[0].updatedBy==='owner@example.com');
  assert.equal(JSON.parse(run('JSON.stringify(_snsAccounts().list.map(x=>x[0]))')).includes('空の垢'),false);
  assert.equal(run('SNS_ACCOUNT'),'','見ていたアカウントを取り消したら「すべて」に戻る');
  assert.ok(calls.some(c=>c[0]==='toast'&&c[1]==='アカウント「空の垢」の登録を取り消しました'));
  assert.ok(calls.filter(c=>c[0]==='modal').length>=2,'取り消した後も画面（一覧）を開き直す');
  // 取り消した名前は、また追加できる
  form['sns-newAccount']='空の垢';run('snsAddAccount()');
  assert.equal(context.S.snsAccounts.length,before+1);assert.equal(context.S.snsAccounts[before].deleted,undefined);
  // 権限が無い人
  const denied=makeContext({owner:false,plans:accountPlans(),accounts:[{id:'r1',name:'空の垢',updatedAt:1}]});
  denied.run('snsOpenAccountModal()');denied.form['sns-newAccount']='新';denied.run('snsAddAccount()');denied.run("snsRemoveAccount('r1')");
  assert.equal(denied.context.S.snsAccounts.length,1);assert.equal(denied.context.S.snsAccounts[0].deleted,undefined);
  assert.equal(denied.calls.filter(c=>c[0]==='toast'&&c[1]==='権限がありません').length,3);
  assert.equal(denied.calls.filter(c=>c[0]==='modal').length,0);
});

test('アカウント追加：登録済みだけのアカウント名に記号や引用符があっても、画面が壊れず文字として出る',()=>{
  const bad='<img src=x onerror=alert(1)>"\'&';
  const{context,run}=makeContext({plans:[],accounts:[{id:'r1',name:bad,updatedAt:1}]});
  const bar=run('_snsAccountBarHtml()');
  assert.doesNotMatch(bar,/<img/);assert.match(bar,/&lt;img src=x onerror=alert\(1\)&gt;/);
  run('snsOpenAccountModal()');
  assert.doesNotMatch(context.modalHtml,/<img/);
});
