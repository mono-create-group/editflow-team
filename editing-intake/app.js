'use strict';
globalThis.MonoEditingIntake = {mount: function mount(mountOptions={}) {
  const embedded=Boolean(mountOptions.root);
  const realDocument=globalThis.document;
  const controller=embedded?new AbortController():null;
  let disposed=false;
  const document=embedded?{
    getElementById:id=>mountOptions.root.getElementById(id),
    querySelector:selector=>mountOptions.root.querySelector(selector),
    querySelectorAll:selector=>mountOptions.root.querySelectorAll(selector),
    createElement:tag=>realDocument.createElement(tag),
    addEventListener:(type,listener)=>mountOptions.root.addEventListener(type,listener,{signal:controller.signal}),
    get body(){return mountOptions.root.querySelector('[data-intake-shell]');},
    get activeElement(){return mountOptions.root.activeElement;},
    get visibilityState(){return realDocument.visibilityState;}
  }:realDocument;
  if(embedded&&(typeof mountOptions.getAuthHeaders!=='function'||!/^https:\/\/mono-editing-intake\.mono-create-group\.workers\.dev\/api\/internal-admin$/.test(mountOptions.apiBase)))throw Error('Invalid internal API configuration');

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const receiptNumber = id => /^order_[a-f0-9]{40}$/.test(id) ? id.slice(-12).toUpperCase().match(/.{4}/g).join('-') : String(id);
  const customerDisplayName = o => o.customerName?.trim()||'お名前未登録';
  const money = n => new Intl.NumberFormat('ja-JP', {style:'currency',currency:'JPY'}).format(n);
  const labels = {inquiry:'相談内容の確認中',quoted:'見積もり確認待ち',accepted:'お手続き・制作中',awaiting:'制作開始前',editing:'編集中',delivered:'納品確認待ち',revision_requested:'修正内容の確認中',revising:'修正中',completed:'完了',cancellation_pending:'キャンセル手続き中',cancelled:'キャンセル完了'};
  const kinds = {customer:'ご希望による修正',provider_error:'制作側の不備',major_change:'大幅な変更の相談'};
  const commandLabels = {create_order:'相談を受け付け',set_video_due_date:'LINEで合意した納期を記録',record_actual_duration:'実際の完成尺を記録',verify_overage_payment:'完成尺の超過分の入金を記録',mark_repeat_order:'追加発注の扱いを更新',remove_videos:'依頼の動画の本数を修正',start_free_trial:'トライアルの見積もりを提示',update_hearing:'ヒアリング回答を更新',update_video_material_details:'動画の呼び名・素材メモを更新',issue_quote:'見積もりを提示',accept_quote:'見積もりを承認',report_payment:'振込を報告',verify_payment:'入金を確認',verify_card_payment:'カード決済の入金を確認',report_materials:'素材提出を報告',verify_materials:'素材を確認',reconfirm_delivery:'納品日の再合意を記録',start_editing:'編集を開始',deliver:'動画を納品',request_revision:'修正を依頼',classify_revision:'修正内容を分類',start_revision:'修正を開始',confirm_delivery:'納品を確認',request_cancellation:'キャンセルの相談を記録',stop_for_cancellation:'作業停止を記録',reconcile_cancellation_payments:'入金総額の照合を記録',issue_cancellation_settlement:'キャンセルの精算案を提示',accept_cancellation_settlement:'精算案への同意を記録',record_cancellation_refund:'返金の実施記録を保存',finalize_cancellation:'キャンセルの完了を記録',issue_revision_quote:'追加見積もりを提示',accept_revision_quote:'追加見積もりへの同意を記録',report_revision_payment:'追加料金の振込を報告',verify_revision_payment:'追加料金の入金確認を記録',reconfirm_revision_delivery:'追加作業の納品日再合意を記録'};
  const state = {user:null,csrf:null,config:null,order:null,orders:[],busy:false,view:'list',filter:'active',search:'',materials:null,pageMeta:null,pageCursor:null,previousCursors:[],nextCursor:null};
  let inquiryDraft=null,repeatDraft=null;const hearingDrafts=new Map();
  const entryKey='editing.entry-intent.v1';
  const entryValues=new Set(['new','additional','materials','orders','support']);
  const entryDescriptions={new:['新規相談','ご希望の動画・編集内容を\u200bお聞かせください。ご相談の登録だけで\u200b料金は発生しません。はじめての方は、最初の1本が\u200bトライアル価格1,000円（税込）です。'],additional:['追加発注','前回と同じ編集内容で、今回の動画の種類と本数を\u200b選ぶだけで\u200b発注できます。内容を確認して、改めて\u200bお見積もりします。'],materials:['素材を提出','お支払い済みの案件を選び、まだ提出していない\u200b動画の素材を\u200bご提出ください。'],orders:['案件を確認','見積もり・お支払い・動画ごとの\u200b進行と納品を\u200b確認できます。'],support:['修正・質問','修正する案件・動画を\u200b選べます。ご質問は公式LINEの\u200bトークでも承ります。']};
  let listPurpose='orders';
  let entryStorageFailed=false;
  function captureEntry() {
    if(embedded)return null;
    const hash=globalThis.location?.hash||'';
    let saved=null;try{saved=sessionStorage.getItem(entryKey);}catch{entryStorageFailed=true;}
    const queryEntry=(globalThis.location?.search||'').match(/(?:^\?|&)entry=([^&]*)/);
    const queryIntent=queryEntry?queryEntry[1]:null;
    const selected=entryValues.has(queryIntent)?queryIntent:hash?hash.slice(1):saved;
    const intent=entryValues.has(selected)?selected:null;
    try{if(intent)sessionStorage.setItem(entryKey,intent);else sessionStorage.removeItem(entryKey);}catch{entryStorageFailed=true;}
    return intent;
  }
  let pendingEntry=captureEntry();
  function consumeEntry(){
    const intent=pendingEntry;pendingEntry=null;if(embedded)return null;
    try{sessionStorage.removeItem(entryKey);}catch{entryStorageFailed=true;}
    if(entryValues.has((globalThis.location?.hash||'').slice(1))||/(?:^\?|&)entry=(?:new|additional|materials|orders|support)(?:&|$)/.test(globalThis.location?.search||'')){try{globalThis.history?.replaceState(null,'',globalThis.location.pathname+(globalThis.location.search||'').replace(/([?&])entry=(?:new|additional|materials|orders|support)(?=&|$)/,'$1').replace('?&','?').replace(/[?&]$/,''));}catch{}}
    return intent;
  }
  async function renderEntry(){
    const intent=consumeEntry();
    if(admin()||!intent){listPurpose='orders';await loadList();return;}
    listPurpose=entryValues.has(intent)?intent:'orders';
    if(intent==='new'){await loadList();renderNew();}
    else if(intent==='additional'){state.filter='all';await loadList();await openRepeat();}
    else await loadList();
    if(entryStorageFailed)notice('画面の移動先を一時保存できません。このページでは選択を保持していますが、ログイン後は公式LINEのメニューから選び直してください。',true);
  }
  let entryApplying=false;
  async function applyEntry({initializing=false}={}){
    if(!state.user||(state.busy&&!initializing)||entryApplying)return;
    entryApplying=true;
    try{do{await renderEntry();}while(pendingEntry&&state.user&&!state.busy);}
    finally{entryApplying=false;}
  }
  function drainEntry(){
    if(!pendingEntry||!state.user||state.busy||entryApplying)return;
    if(admin()){consumeEntry();return;}
    void applyEntry().catch(error=>notice(errorText(error),true));
  }
  if(!embedded)globalThis.addEventListener?.('hashchange',()=>{
    pendingEntry=captureEntry();
    drainEntry();
    if(!state.user&&state.config&&state.view==='login')void loginScreen().catch(error=>notice(errorText(error),true));
    if(!state.user&&pendingEntry&&entryStorageFailed)notice('移動先を一時保存できません。ログイン後は公式LINEのメニューから選び直してください。',true);
  });
  let materialsGeneration=0;
  // Only an opaque SHA-256 fingerprint and random request ID cross a reload.
  // Form values, account IDs and credentials are never put in browser storage.
  const requests = new Map();
  const requestPrefix = 'editing.pending-request.v1.';
  let requestStorageAvailable = true;
  const button = (text, action, primary=false, extra='') => `<button type="button" data-action="${action}" class="${primary?'primary':''}" ${extra}>${esc(text)}</button>`;
  const input = (name,label,type='text',value='',required=true,extra='') => `<label class="field"><span>${esc(label)}${required?'':'（任意）'}</span><input name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${extra}></label>`;
  const area = (name,label,value='',required=true) => `<label class="field full"><span>${esc(label)}</span><textarea name="${name}" ${required?'required':''} maxlength="10000">${esc(value)}</textarea></label>`;
  const legalLinks = () => '<p class="hint"><button type="button" data-legal="terms">取引条件</button> <button type="button" data-legal="privacy">プライバシーポリシー</button></p>';
  document.addEventListener('click',event=>{const target=event.target.closest('[data-legal]');if(!target)return;const dialog=document.getElementById('legal-'+target.dataset.legal);if(dialog&&!dialog.open)dialog.showModal();});
  const submit = text => `<div class="actions"><button class="primary" type="submit">${esc(text)}</button></div>`;
  // Display-only sentence blocks. Escape every fragment, keep URL tokens intact,
  // and balance each sentence without changing saved customer input.
  function sentenceText(value) {
    const source=String(value??'未定'),sentences=[];
    let pending='',hasSentence=false;
    source.split(/(https?:\/\/[^\s<>"']+)/i).forEach((part,index)=>{
      if(index%2){pending+=esc(part);return;}
      part.split(/(。)/).forEach(fragment=>{
        pending+=esc(fragment);
        if(fragment==='。'){sentences.push(pending);pending='';hasSentence=true;}
      });
    });
    if(!hasSentence)return esc(source);
    if(pending.trim())sentences.push(pending);
    else if(pending)sentences[sentences.length-1]+=pending;
    return sentences.map(sentence=>`<span class="detail-sentence">${sentence}</span>`).join('');
  }
  const dl = rows => `<dl class="details">${rows.map(([k,v,title])=>`<dt>${esc(k)}</dt><dd${title?` title="${esc(title)}"`:''}>${sentenceText(v)}</dd>`).join('')}</dl>`;
  const badge = status => `<span class="badge status-${esc(status)}">${esc(labels[status]||status)}</span>`;
  const latest = arr => arr?.[arr.length-1];
  const admin = () => state.user?.role === 'admin';
  const reported = item => Boolean(item?.reported || item?.reports?.length);
  const kindSelect = (value='customer') => `<label class="field"><span>修正の理由</span><select name="kind">${Object.entries(kinds).map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('')}</select></label>`;
  function notice(text,error=false,fullId='') {
    if(disposed)return;
    $('notice').title=fullId;
    $('notice').textContent=text; $('notice').hidden=!text;
    $('notice').className=error?'error':''; $('notice').setAttribute('role',error?'alert':'status');
    if(text) $('notice').focus();
  }
  function heading() { notice(''); $('main').focus({preventScroll:true}); $('main').scrollIntoView?.({block:'start',behavior:'auto'}); }
  function setBusy(value) {
    if(disposed)return;
    state.busy=value; document.body.classList.toggle('busy',value);
    document.querySelectorAll('button,input,select,textarea').forEach(el=>{
      if(value) { el.dataset.wasDisabled=String(el.disabled); el.disabled=true; }
      else if(el.dataset.wasDisabled!==undefined) { el.disabled=el.dataset.wasDisabled==='true'; delete el.dataset.wasDisabled; }
    });
    document.querySelectorAll('form').forEach(el=>el.setAttribute('aria-busy',String(value)));
    if(!value)drainEntry();
  }
  async function api(url,options={}) {
    let response;
    if(disposed)throw Error('画面は閉じられています。');
    if(embedded&&(!url.startsWith('/api/')||/\/notifications(?:\/|$)|\/fixture(?:\/|$)|\/logout$/.test(url)))throw Error('この操作は社内画面では利用できません。');
    const authHeaders=embedded?await mountOptions.getAuthHeaders():{};
    if(disposed)throw Error('画面は閉じられています。');
    try { response=await fetch(embedded?mountOptions.apiBase+url.slice(4):url,{cache:'no-store',...options,credentials:embedded?'omit':'same-origin',...(controller?{signal:controller.signal}:{}),headers:{'Content-Type':'application/json',...(state.csrf&&!embedded?{'X-CSRF-Token':state.csrf}:{}),...options.headers,...authHeaders}}); }
    catch { throw Object.assign(new Error('通信が中断されました。保存結果はまだ確認できません。同じ内容で再度送信すると、重複を防いで確認します。'),{unknown:true}); }
    if(disposed)throw Error('画面は閉じられています。');
    let data;
    try {data=await response.json();} catch {throw Object.assign(new Error('応答を確認できません。同じ内容で再度送信してください。'),{unknown:!(response.status>=400&&response.status<500),status:response.status});}
    if(embedded&&[401,403].includes(response.status))mountOptions.onUnauthorized?.();
    if(!response.ok) throw Object.assign(new Error(data.error?.message||'操作に失敗しました。'),{code:data.error?.code,status:response.status,unknown:response.status>=500});
    return data;
  }
  function errorText(error) {
    const known = {UNAUTHENTICATED:'ログインの有効期限が切れています。ページを再読み込みしてログインしてください。',REVISION_CONFLICT:'別の更新があります。「最新情報に更新」で内容を確認してから操作してください。',FORBIDDEN:'この案件を操作する権限がありません。',ADDITIONAL_QUOTE_REQUIRED:'追加の見積もりが必要です。条件の確認が済むまで修正を開始できません。',PAYMENT_AMOUNT_MISMATCH:'入金額が見積もり総額と一致しません。金額を照合してください。',DELIVERY_RECONFIRMATION_REQUIRED:'入金が期限を過ぎているため、納品日の再合意を記録してください。'};
    return known[error.code] || error.message;
  }
  function requestStorageFailed() {
    requestStorageAvailable=false;
    if($('request-storage-warning'))return;
    const warning=document.createElement('div');
    warning.id='request-storage-warning';warning.className='fixture';
    warning.setAttribute('role','status');warning.setAttribute('aria-live','polite');
    warning.textContent='このブラウザでは再送用の番号を保持できません。ページを開いたままの再送では重複を防ぎますが、再読み込み後の重複防止は保証できません。通信結果が不明な場合は、このページを閉じずに同じ内容で再送して確認してください。';
    $('environment').after(warning);
  }
  function canonical(value) {
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  }
  async function requestFingerprint(url,body,scope) {
    if(!globalThis.isSecureContext||!globalThis.crypto?.subtle||typeof crypto.randomUUID!=='function')throw Error('安全な送信番号を作成できません。HTTPSの画面で開き直してください。');
    if(!state.user?.id)throw Error('ログインしてから、もう一度お試しください。');
    const source=canonical({actorId:state.user.id,role:state.user.role,customerId:state.user.customerId??null,scope,url,body});
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
    return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  function pendingRequest(fingerprint) {
    let id=requests.get(fingerprint);
    if(!id&&requestStorageAvailable) {
      try {
        id=sessionStorage.getItem(requestPrefix+fingerprint);
        if(id!==null&&!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)) {id=null;requestStorageFailed();}
      } catch {requestStorageFailed();}
    }
    if(!id)id=crypto.randomUUID();
    requests.set(fingerprint,id);
    if(requestStorageAvailable) {
      try {
        sessionStorage.setItem(requestPrefix+fingerprint,id);
        if(sessionStorage.getItem(requestPrefix+fingerprint)!==id)requestStorageFailed();
      } catch {requestStorageFailed();}
    }
    return id;
  }
  function forgetRequest(fingerprint) {
    requests.delete(fingerprint);
    if(requestStorageAvailable) {
      try {sessionStorage.removeItem(requestPrefix+fingerprint);}catch {requestStorageFailed();}
    }
  }
  async function mutation(url,body,scope) {
    const fingerprint=await requestFingerprint(url,body,scope);
    const requestId=pendingRequest(fingerprint);
    try {
      const data=await api(url,{method:'POST',body:JSON.stringify({...body,requestId})});
      if(!data?.order||typeof data.order.id!=='string'||!Number.isSafeInteger(data.order.revision)||typeof data.eventId!=='string'||typeof data.replayed!=='boolean')throw Object.assign(new Error('保存完了の応答を確認できません。同じ内容で再度送信してください。'),{unknown:true});
      forgetRequest(fingerprint);return data;
    } catch(error) {if(error.status>=400&&error.status<500)forgetRequest(fingerprint);throw error;}
  }
  async function mutateOrder(type,payload) {
    const order=state.order;
    const result=await mutation(`/api/orders/${encodeURIComponent(order.id)}/commands`,{expectedRevision:order.revision,command:{type,payload}},`${order.id}:${type}:${payload.videoId||''}`);
    await showSaved(result,`${commandLabels[type]}しました。`);
  }
  async function showSaved(result,message) {
    state.order=result.order; state.view='detail'; renderDetail();
    try {await loadOrder(result.order.id);notice(message+(result.replayed?' 前回の保存結果を確認しました。':''),false,result.order.id);}
    catch(error) {notice(`${message} 最新情報の取得に失敗しました。「最新情報に更新」で確認してください。\n${errorText(error)}`,true,result.order.id);}
  }
  const decorativeVideo = '<span class="decorative-video" aria-hidden="true"></span>';
  const videoMark = '<span class="video-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><rect x="7" y="10" width="27" height="28" rx="5"/><path d="m34 19 8-5v20l-8-5M18 18l9 6-9 6z"/></svg></span>';
  const lineLink = '<a class="line-link" href="https://line.me/ti/p/@229dbicf" target="_blank" rel="noopener noreferrer">公式LINE</a>';
  function chrome() {
    document.body.classList.toggle('admin-mode',admin());
    document.body.classList.toggle('embedded-intake',embedded);
    document.body.classList.toggle('signed-in',Boolean(state.user));
    $('environment').innerHTML=state.config?.mode==='fixture'?'<div class="fixture">ローカル検証用 · テスト用アカウントと保存データを使用しています。</div>':'';
    $('account').innerHTML=state.user?`<span>${admin()?'管理者':'お客様'}</span>${button(embedded?'社内アプリへ戻る':'ログアウト','logout')}`:'';
    $('navigation').innerHTML=state.user?`<div class="nav-label">${admin()?'案件管理':'ご依頼の状況'}</div>${button('案件一覧','list')}${admin()?button('お客様台帳','customers')+button('入金明細の照合','reconcile'):''}${!admin()?button('素材を提出','entry',false,'data-entry="materials"')+button('修正・質問','entry',false,'data-entry="support"')+button('追加発注','entry',false,'data-entry="additional"')+button('新規相談','new'):''}${embedded&&admin()?button('素材保管先の接続確認','drive-health'):''}${embedded&&admin()&&state.config?.driveRootProvisionAvailable===true?button('非公開の素材保管先を準備','drive-root-provision'):''}${lineLink}`:'';
  }
  async function checkDriveHealth() {
    if(!embedded||!admin())throw Error('社内アプリの管理者のみ確認できます。');
    const result=await api('/api/drive/health');
    if(result.connectionVerified!==true||typeof result.canAddChildren!=='boolean'||typeof result.broadAccess!=='boolean')throw Error('接続確認の結果を取得できませんでした。');
    const message=result.canAddChildren?'素材保管先への接続とフォルダ追加権限を確認しました。':'接続できましたが、フォルダ追加権限がありません。';
    notice(message+(result.broadAccess?' 保管先には広い共有権限があります。非公開の保管先を確認してください。':'')+' お客様の共有アクセスは別途確認が必要です。',!result.canAddChildren||result.broadAccess);
  }
  async function provisionDriveRoot() {
    if(!embedded||!admin()||state.config?.driveRootProvisionAvailable!==true)throw Error('この操作は現在利用できません。');
    const result=await api('/api/maintenance/drive-root',{method:'POST',body:JSON.stringify({})});
    if(typeof result.rootFolderId!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(result.rootFolderId))throw Error('保管先の確認結果を取得できませんでした。');
    notice('非公開の素材保管先を確認しました。保管先ID: '+result.rootFolderId+'。受付先の切り替えはまだ行っていません。');
  }
  async function loginScreen() {
    state.user=null;state.csrf=null;state.orders=[];state.order=null;state.materials=null;state.search='';state.filter='active';state.pageMeta=null;state.pageCursor=null;state.previousCursors=[];state.nextCursor=null;inquiryDraft=null;repeatDraft=null;hearingDrafts.clear();listLoadGeneration++;state.view='login';chrome();
    if(embedded){$('content').innerHTML='<section class="panel"><h1>ログインを確認してください</h1><p>社内アプリへログインし直してください。</p></section>';return;}
    let fixture='';
    if(state.config.mode==='fixture') {
      const data=await api('/api/fixture/users');
      fixture=`<hr class="separator"><form data-form="fixture"><h2>ローカル検証用ログイン</h2><label class="field"><span>テスト用アカウント</span><select name="userId" required>${data.users.map(u=>`<option value="${esc(u.id)}">${esc(u.label)}</option>`).join('')}</select></label>${submit('このアカウントで確認する')}</form>`;
    }
    if(entryStorageFailed&&pendingEntry)notice('移動先を一時保存できません。ログイン後は公式LINEのメニューから選び直してください。',true);
    const entry=entryValues.has(pendingEntry)?pendingEntry:'orders',description=entryDescriptions[entry];
    $('content').innerHTML=`<section class="panel login"><p class="eyebrow">クリエイターズリスト</p><h1>${esc(description[0])}</h1><p class="muted">${esc(description[1])}</p><p>ご自身の案件を安全に表示するため、LINEでログインしてください。</p>${state.config.lineLoginAvailable?`<a class="button primary" href="/auth/line/start?entry=${entry}">LINEでログイン</a>`:'<p class="inline-note">ログインの受付準備中です。</p>'}${fixture}</section>`;
  }
  async function initialize() {
    try {
      state.config=await api('/api/config');if(embedded)state.config.adminNotificationsAvailable=false;
      // Public terms name card payment only while it can actually be used.
      if(!embedded)(document.querySelectorAll?.('[data-card-terms]')||[]).forEach(el=>{el.hidden=(el.dataset.cardTerms==='on')!==(state.config?.cardPaymentAvailable===true);});
      try { const session=await api('/api/session');if(embedded&&session.user?.role!=='admin')throw Error('オーナー権限を確認できません。');state.user=session.user;state.csrf=session.csrfToken;chrome();await applyEntry({initializing:true});await cardReturn();if(admin())loadOpsStatus();else loadPackStatus(); }
      catch(error) {if(error.status===401) await loginScreen(); else throw error;}
    } catch(error) { if(disposed)return;$('content').innerHTML='<h1>案件管理を読み込めませんでした</h1><p>接続先を確認してから、ページを再読み込みしてください。</p>'; notice(errorText(error),true); }
  }
  function cancellationLocked(o) {return Boolean(o.cancellation)||['cancellation_pending','cancelled'].includes(o.status);}
  function settlementAccepted(c,s) {return Boolean(s&&c?.acceptedSettlement?.settlementVersion===s.version);}
  function refundRemaining(c,s) {
    if(!s||!Number.isSafeInteger(s.refundYen))return null;
    const recorded=c?.refund?.settlementVersion===s.version?c.refund.amountYen:0;
    return Math.max(0,s.refundYen-recorded);
  }
  function orderStatus(o) {
    if(o.listSummary)return o.status;
    if(o.status!=='cancelled')return o.status;
    const c=o.cancellation,s=latest(c?.settlements);
    return c?.finalized&&c.reconciliation&&settlementAccepted(c,s)&&refundRemaining(c,s)===0?'cancelled':'cancellation_pending';
  }
  function cancellationNext(o) {
    const c=o.cancellation,s=latest(c?.settlements);
    if(orderStatus(o)==='cancelled')return '精算・返金の確認を終え、キャンセル手続きが完了しました';
    if(!c?.stopped)return admin()?'対象動画の作業を停止し、停止記録を残してください':'キャンセルの相談を受け付けました。制作側が作業の停止を確認します';
    if(!c.reconciliation)return admin()?'未記録の実入金を確認し、入金総額を銀行記録と照合してください':'作業を停止しました。制作側で入金状況を確認しています';
    if(!s||s.receivedYen!==receivedTotal(o))return admin()?'入金額と実施済み作業を確認し、精算案を提示してください':'作業を停止しました。精算の内容をご案内します';
    if(!settlementAccepted(c,s))return admin()?'お客様による精算案の確認待ちです':'返金額と精算の内容をご確認ください';
    if(refundRemaining(c,s)>0)return admin()?'返金を実施した後、金額・日付・根拠を記録してください':'精算案を確認しました。制作側の返金実施記録をお待ちください';
    return admin()?'必要な精算・返金の記録がそろいました。キャンセルを完了できます':'精算・返金の記録を確認し、キャンセルの完了手続きを進めています';
  }
  const receivedTotal = o => Number.isSafeInteger(o.paymentSummary?.totalReceivedYen)&&o.paymentSummary.totalReceivedYen>=0?o.paymentSummary.totalReceivedYen:null;
  function cancellationReconciliation(o) {
    const total=receivedTotal(o);
    if(total===null)return '<p class="inline-note danger-note">入金総額を取得できません。最新情報に更新してください。</p>'+button('入金総額を再取得','refresh');
    const q=latest(o.quotes),missing=[];
    if(o.acceptedQuote&&q&&!o.payment.verified)missing.push(`<details><summary>通常料金の未記録の入金を確認する（${money(q.totalYen)}）</summary><form data-form="payment"><div class="grid">${input('amountYen','実際の入金額（税込円）','number','',true,'min="1" step="1"')}${input('receivedDate','入金日','date')}${area('evidence','照合した入金の根拠（管理者のみ）')}</div>${submit('通常料金の実入金を記録')}</form></details>`);
    (o.videos||[]).forEach(v=>{const x=v.activeRevision?.extra,additional=latest(x?.quotes);if(x?.accepted&&additional&&!x.payment?.verified)missing.push(`<details><summary>${esc(v.title)}の追加料金の未記録入金を確認する（${money(additional.amountYen)}）</summary><form data-form="revision-payment" data-video="${esc(v.id)}"><div class="grid">${input('amountYen','実際の追加入金額（税込円）','number','',true,'min="1" step="1"')}${input('receivedDate','追加入金日','date')}${area('evidence','照合した追加入金の根拠（管理者のみ）')}</div>${submit('追加料金の実入金を記録')}</form></details>`);});
    (o.videos||[]).forEach(v=>{if(v.overage?.amountYen&&!v.overage.payment?.verified)missing.push(`<details><summary>${esc(v.title)}の完成尺の超過分の未記録入金を確認する（${money(v.overage.amountYen)}）</summary>${overagePaymentForm(v)}</details>`);});
    return `<h3>入金状況を照合</h3><p class="inline-note">現在記録されている入金総額：${money(total)}（通常料金と追加料金の合計）</p><p class="hint">銀行の入金記録を確認し、未記録の実入金があれば先に記録してください。振込報告だけでは入金済みにしません。</p>${missing.join('')}<form data-form="cancellation-reconcile"><h3>実際の入金総額を照合</h3><div class="grid">${input('confirmedReceivedYen','銀行記録で確認した実入金総額（税込円）','number','',true,'min="0" step="1"')}${area('evidence','銀行の入金記録を照合した根拠（管理者のみ）')}</div><label class="check"><input type="checkbox" required><span>通常料金・追加料金・未処理の振込を確認しました。未入金の場合も、確認した根拠と0円を記録します。</span></label>${submit('実入金総額の照合記録を保存')}</form>`;
  }
  function settlementEditor(o) {
    const c=o.cancellation,s=latest(c.settlements),received=receivedTotal(o);
    if(received===null)return '<p class="inline-note danger-note">入金総額を取得できません。最新情報に更新してから精算案を作成してください。</p>'+button('入金総額を再取得','refresh');
    const noWork=Array.isArray(c.stopped?.startedVideoIds)&&c.stopped.startedVideoIds.length===0;
    return `<form data-form="settlement"><h3>${s?'精算案を新しい版で提示':'精算案を作成'}</h3><p class="hint">実入金 ${money(received)} を基準に、実施済み作業と事前承認済みの取消できない外部費用を精算します。追加請求は行いません。</p>${noWork?'<p class="inline-note">着手前のため、実施済み作業の精算額は0円です。</p>':''}<div class="grid">${input('performedWorkYen','実施済み作業の精算額（税込円）','number',noWork?0:s?.performedWorkYen??0,true,`min="0" step="1" ${noWork?'readonly':''}`)}${input('externalCostYen','取消できない外部費用（税込円）','number',s?.externalCostYen??0,true,'min="0" step="1"')}${area('workBasis','事前に提示した精算基準・実施済み作業の内訳',s?.workBasis||'')}${area('externalCostDescription','外部費用の内容（お客様に表示・費用がある場合は必須）',s?.externalCostDescription||'',false)}${area('externalCostEvidence','外部費用の実額と取消不能の根拠（管理者のみ）',s?.externalCostEvidence||'',false)}${area('externalCostApprovalEvidence','外部費用をお客様が事前承認した記録（管理者のみ）',s?.externalCostApprovalEvidence||'',false)}${input('refundYen','返金予定額（税込円・自動計算）','number',s?.refundYen??received,true,'min="0" step="1" readonly')}</div><p id="settlement-preview" class="inline-note" aria-live="polite"></p>${submit(s?'新しい版の精算案を提示する':'精算案をお客様に提示する')}</form>`;
  }
  function cancellationPanel(o) {
    const c=o.cancellation;
    if(!c) {
      if(admin()||o.status==='completed'||o.status==='cancelled')return '';
      return `<details class="panel"><summary>キャンセルの相談</summary><form data-form="cancellation-request"><p>この案件のキャンセルをご希望の場合は、理由をお知らせください。相談後に作業の停止と精算内容を確認します。この操作だけでキャンセルや返金が完了することはありません。</p>${area('reason','キャンセルを希望する理由')}${submit('キャンセルを相談する')}</form></details>`;
    }
    const s=latest(c.settlements),accepted=settlementAccepted(c,s),remaining=refundRemaining(c,s),complete=orderStatus(o)==='cancelled',current=Boolean(c.reconciliation&&s?.receivedYen===receivedTotal(o));
    let next='';
    if(!complete&&admin()) {
      if(!c.stopped)next=`<form data-form="cancellation-stop">${area('note','対象動画の作業停止を確認した記録（管理者のみ）')}${submit('作業の停止を記録する')}</form>`;
      else if(!c.reconciliation)next=cancellationReconciliation(o);
      else if(!s||!current)next=settlementEditor(o);
      else if(!accepted)next=`<p class="inline-note">お客様による第${s.version}版の精算案の確認をお待ちしています。</p><details><summary>精算案を修正する</summary>${settlementEditor(o)}</details>`;
      else if(remaining>0)next=`<form data-form="cancellation-refund"><h3>返金の実施記録</h3><p class="hint">実際に返金を行った後に記録してください。この画面から銀行送金は行いません。</p><div class="grid">${input('amountYen','実際に返金した金額（税込円）','number','',true,'min="1" step="1"')}${input('refundedDate','返金を実施した日','date')}${area('evidence','返金を実施した根拠（管理者のみ）')}</div>${submit('返金の実施記録を保存')}</form>`;
      else if(remaining===0)next=`<form data-form="cancellation-finalize"><label class="check"><input type="checkbox" required><span>第${s.version}版の精算への同意と、必要な返金の実施記録を確認しました。</span></label>${submit('キャンセル手続きを完了する')}</form>`;
    } else if(!complete&&s&&current&&!accepted) {
      next=`<form data-form="cancellation-accept"><label class="check"><input type="checkbox" required><span>第${s.version}版の精算内容、精算額 ${money(s.chargedYen)} と返金予定額 ${money(s.refundYen)} を確認し、同意します。</span></label>${submit('この精算内容に同意する')}<p class="hint">同意後、必要な返金とキャンセルの完了手続きを進めます。</p></form>`;
    }
    const summary=s?`<h3>精算案 第${s.version}版</h3>${dl([['確認済みの入金額',money(s.receivedYen)],['実施済み作業分',money(s.performedWorkYen)],['外部費用',money(s.externalCostYen)],['精算額の合計',money(s.chargedYen)],['返金予定額',money(s.refundYen)],['精算の基準・内訳',s.workBasis],...(s.externalCostYen?[['外部費用の内容',s.externalCostDescription]]:[])])}${accepted?`<p class="badge">第${s.version}版の精算にお客様が同意済み</p>`:''}${s.refundYen===0?'<p class="inline-note">この精算案での返金対象額は0円です。</p>':c.refund?.settlementVersion===s.version?`${dl([['実施記録のある返金額',money(c.refund.amountYen)],['返金実施日',c.refund.refundedDate]])}<p class="inline-note">${remaining===0?'合意した返金額の実施記録を確認しました。':`残り ${money(remaining)} の返金を確認する必要があります。`}</p>`:'<p class="inline-note">返金の実施記録はまだありません。</p>'}`:'';
    return `<section class="panel"><h2>${complete?'キャンセルの完了記録':'キャンセルの手続き'}</h2>${dl([['ご相談の理由',c.requested.reason],['作業の停止',c.stopped?'停止を確認済み':'確認待ち'],['入金総額の照合',c.reconciliation?'照合済み':'未確認']])}${admin()&&c.stopped?.note?dl([['作業停止の記録',c.stopped.note]]):''}${summary}${complete?'<p class="badge">キャンセル手続き完了</p>':next}${c.settlements.length>1?`<details><summary>以前の精算案</summary>${c.settlements.slice(0,-1).reverse().map(old=>`<h3>第${old.version}版</h3>${dl([['精算額',money(old.chargedYen)],['返金予定額',money(old.refundYen)],['精算の基準・内訳',old.workBasis]])}`).join('')}</details>`:''}</section>`;
  }
  function updateSettlementPreview() {
    const form=document.querySelector('[data-form="settlement"]');
    if(!form)return;
    const performed=form.querySelector('[name=performedWorkYen]'),external=form.querySelector('[name=externalCostYen]'),refund=form.querySelector('[name=refundYen]');
    const work=Number(performed.value),cost=Number(external.value),received=receivedTotal(state.order);
    const valid=received!==null&&performed.value!==''&&external.value!==''&&Number.isSafeInteger(work)&&Number.isSafeInteger(cost)&&work>=0&&cost>=0&&Number.isSafeInteger(work+cost)&&work+cost<=received;
    refund.value=valid?String(received-work-cost):'';
    $('settlement-preview').textContent=valid?`確認済み入金 ${money(received)} − 精算額 ${money(work+cost)} ＝ 返金予定 ${money(received-work-cost)}`:'精算額は、確認済みの入金額以内の整数で入力してください。';
    form.querySelector('button[type=submit]').disabled=!valid;
  }
  function adminTask(o,today=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10)) {
    if(o.listSummary)return o.adminTask;
    const task=(category,label)=>({category,label});
    // 完成尺の超過分（2026-11-16 会長）：全動画の確認が終わっても、未払いの超過分があれば「対応が必要」に残す。
    if(orderStatus(o)==='completed'&&(o.videos||[]).some(v=>v.overage?.amountYen>0&&!v.overage.payment?.verified))return task('action','完成尺の超過分の入金が未確認です。入金を照合してください');
    if(['completed','cancelled'].includes(orderStatus(o)))return task('done','すべてのお手続きが完了しました');
    if(cancellationLocked(o)) {
      const c=o.cancellation,s=latest(c?.settlements);
      const waiting=c?.stopped&&c.reconciliation&&s&&s.receivedYen===receivedTotal(o)&&!settlementAccepted(c,s);
      return task(waiting?'waiting':'action',cancellationNext(o));
    }
    const q=latest(o.quotes);
    if(!q)return task('action','ヒアリングを確認して見積もりを作成してください');
    if(!o.acceptedQuote)return q.paymentDueDate<today?task('action','見積もり未承認のまま支払期限を過ぎています。条件をご確認ください'):task('waiting','お客様の見積もり確認待ちです');
    if(!o.payment.verified) {
      if(reported(o.payment))return task('action','振込報告があります。実入金を照合してください');
      return q.paymentDueDate<today?task('action','支払期限を過ぎています。お支払い状況をご確認ください'):task('waiting','お客様のお支払い・振込報告待ちです');
    }
    const tasks=o.videos.filter(v=>v.status!=='completed').map(v=>{
      const a=v.activeRevision,x=a?.extra,extraQuote=latest(x?.quotes);
      if(v.status==='revision_requested') {
        if(!a?.kind)return task('action','修正指示を確認し、修正の区分を確定してください');
        if(needsRevisionQuote(v)) {
          if(!revisionQuoteCurrent(v))return task('action',extraQuote?'最新の修正指示に合わせて追加見積もりを更新してください':'追加修正の見積もりを作成してください');
          if(!x.accepted)return task('waiting','追加見積もりのお客様確認待ちです');
          if(!x.payment?.verified)return reported(x.payment)?task('action','追加料金の振込報告があります。実入金を照合してください'):extraQuote.paymentDueDate<today?task('action','追加料金の支払期限を過ぎています。状況をご確認ください'):task('waiting','追加料金のお支払い・振込報告待ちです');
          if(!paidRevisionReady(v))return task('action','追加修正の納品日を再確認してください');
        }
        return task('action','修正を開始できます');
      }
      if(v.status==='delivered')return latest(v.deliveries)?.reviewDueDate<today?task('action','納品後の確認期限を過ぎています。確認待ちのままご連絡ください'):task('waiting','お客様の納品確認待ちです');
      if(['editing','revising'].includes(v.status))return v.dueDate&&v.dueDate<today?task('action','納品日を過ぎています。制作状況と納品日をご確認ください'):task('working',v.status==='revising'?'修正作業を進め、修正版を納品してください':'編集作業を進め、完成した動画を納品してください');
      if(o.payment.verified.late&&!v.deliveryReconfirmation)return task('action','入金が期限後のため、納品日を再確認してください');
      if(!v.materials.verified)return reported(v.materials)?task('action','素材提出の報告があります。必要素材を確認してください'):task('waiting','お客様の素材提出・報告待ちです');
      return task('action','入金と素材の確認がそろいました。編集を開始できます');
    });
    return tasks.find(t=>t.category==='action')||tasks.find(t=>t.category==='working')||tasks[0]||task('done','すべての動画の確認が完了しました');
  }
  function nextAction(o) {
    if(o.listSummary)return o.nextAction;
    if(admin())return adminTask(o).label;
    if(cancellationLocked(o))return cancellationNext(o);
    if(o.status==='completed')return 'すべての動画の確認が完了しました';
    if(!latest(o.quotes))return admin()?'ヒアリングを確認して見積もりを作成':'編集内容の確認をお待ちください';
    if(!o.acceptedQuote)return admin()?'お客様の見積もり確認待ち':'見積もりの内容をご確認ください';
    if(!o.payment.verified)return admin()?'実入金を照合してください':reported(o.payment)?'振込報告済み・入金確認待ち':'お振り込み後にご報告ください';
    const additional=o.videos.find(v=>revisionQuoteCurrent(v)&&!v.activeRevision.extra.accepted);
    if(additional)return '追加見積もりの内容をご確認ください';
    const extraPayment=o.videos.map(v=>v.activeRevision?.extra).find(x=>x?.accepted&&!x.payment?.verified);
    if(extraPayment)return reported(extraPayment.payment)?'追加料金の振込報告済み・入金確認待ち':'追加料金のお振り込み後にご報告ください';
    if(o.videos.some(v=>v.status==='revision_requested'))return '修正内容を確認しています';
    if(o.videos.some(v=>v.status==='delivered'))return admin()?'お客様の納品確認待ち':'納品された動画をご確認ください';
    if(o.videos.some(v=>!v.materials.verified))return admin()?'必要素材を確認してください':'動画ごとの素材提出をご確認ください';
    return '動画ごとの進行状況をご確認ください';
  }
  let notificationItems=[];
  async function loadNotifications(){
    const data=await api('/api/notifications');notificationItems=data.items;state.view='notifications';
    const labels={approval_required:'送信承認待ち',approved:'承認済み・未送信',sending:'送信結果を確認中',accepted:'LINE受付済み（配信・既読は未確認）',unknown:'結果不明・同じ内容で再試行可能',quota_blocked:'無料枠を確認できないため停止',configuration_error:'設定の確認が必要',needs_review:'結果の確認が必要'};
    $('content').innerHTML=`<section class="panel"><h1>管理者へのLINE通知</h1><p>${esc(data.message)}</p><p class="hint">受付の保存と通知は別です。LINE受付済みでも、配信・既読を確認したことにはなりません。</p>${button('案件一覧へ戻る','list')}${button('通知を更新','notifications')}</section>${notificationItems.map((n,i)=>`<section class="panel"><h2>${esc(labels[n.status]||n.status)}</h2><p>宛先：${esc(n.payload.to)}</p><p>添付：なし</p><pre class="preserve">${esc(n.payload.messages[0].text)}</pre>${data.configured&&['approval_required','approved','unknown','sending'].includes(n.status)?`<label class="check"><input id="notify-check-${i}" type="checkbox"><span>この宛先・全文での送信を承認します。</span></label>${button(n.status==='approval_required'?'承認して送信する':'同じ内容で再試行する','notify-send',true,`data-index="${i}"`)}`:''}</section>`).join('')||'<p>確認対象の通知はありません。</p>'}`;
  }
  let listLoadGeneration=0,searchTimer=null;
  function listUrl(cursor=state.pageCursor) {
    return '/api/orders?limit=25&status='+encodeURIComponent(state.filter)+'&query='+encodeURIComponent(state.search.trim())+(cursor?'&cursor='+encodeURIComponent(cursor):'');
  }
  function applyListPage(data) {
    if(!Array.isArray(data?.orders)||data.orders.length>100)throw Error('案件一覧の応答を確認できません。もう一度更新してください。');
    state.orders=data.orders;state.nextCursor=data.nextCursor||null;
    state.pageMeta={counts:data.counts||null,total:Number.isSafeInteger(data.total)?data.total:data.orders.length};
  }
  async function loadList({cursor=null,previous=[],keepControls=false}={}) {
    const generation=++listLoadGeneration,identity=materialsIdentity(),filter=state.filter,search=state.search;
    const data=await api(listUrl(cursor));
    if(generation!==listLoadGeneration||identity!==materialsIdentity()||filter!==state.filter||search!==state.search||(keepControls&&(state.view!=='list'||state.busy)))return;
    applyListPage(data);state.pageCursor=cursor;state.previousCursors=previous;state.order=null;state.view='list';listUpdatedAt=Date.now();lastListRefreshAttempt=listUpdatedAt;listRefreshPaused=false;
    if(keepControls){renderCards();renderListStatus();}else renderList();
  }
  function listCounts() {
    if(!admin())return {action:0,waiting:0,working:0};
    if(state.pageMeta?.counts)return state.pageMeta.counts;
    const counts={action:0,waiting:0,working:0};state.orders.forEach(o=>{const k=adminTask(o).category;if(k in counts)counts[k]++;});return counts;
  }
  function renderPagination() {
    const node=$('list-pagination');if(!node)return;
    node.innerHTML=state.pageMeta?`<p class="hint">該当 ${state.pageMeta.total}件 · このページ ${state.orders.length}件</p><div class="actions">${button('前のページ','page-previous',false,state.previousCursors.length?'':'disabled')}${button('次のページ','page-next',false,state.nextCursor?'':'disabled')}</div>`:'';
  }
  let listUpdatedAt=0,listRefreshing=false,lastListRefreshAttempt=0,listRefreshPaused=false;
  function renderListStatus(message='') {
    const summary=$('list-summary'),updated=$('list-updated');
    if(summary&&admin()) {
      const counts=listCounts();
      summary.textContent=`対応が必要 ${counts.action}件 · お客様待ち ${counts.waiting}件 · 制作中 ${counts.working}件`;
      for(const [key,category] of [['attention','action'],['waiting','waiting'],['working','working']]){const count=$('count-'+key);if(count)count.textContent=String(counts[category]);}
    }
    if(updated)updated.textContent=message||`最終更新 ${new Date(listUpdatedAt).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tokyo'})} · 一覧を表示中は1分ごとに確認します`;
  }
  async function refreshListInBackground() {
    if(!state.user||state.view!=='list'||state.busy||listRefreshing||listRefreshPaused||document.visibilityState!=='visible'||Date.now()-lastListRefreshAttempt<60000||$('order-list')?.contains?.(document.activeElement))return;
    const identity=materialsIdentity(),loadedAt=listUpdatedAt,generation=listLoadGeneration;listRefreshing=true;lastListRefreshAttempt=Date.now();
    try {
      const data=await api(listUrl(),{signal:AbortSignal.timeout(10000)});
      if(identity!==materialsIdentity()||loadedAt!==listUpdatedAt||generation!==listLoadGeneration||state.view!=='list'||state.busy||$('order-list')?.contains?.(document.activeElement))return;
      applyListPage(data);listUpdatedAt=Date.now();renderCards();renderListStatus();
    } catch(error) {
      if(identity===materialsIdentity()&&loadedAt===listUpdatedAt&&generation===listLoadGeneration&&state.view==='list'&&!state.busy) {
        if(error.status===401)listRefreshPaused=true;
        renderListStatus(error.status===401?'ログインの有効期限が切れています。再読み込みしてログインしてください。':'最新情報を取得できませんでした。表示中の内容は前回取得時点の情報です。');
      }
    } finally {listRefreshing=false;}
  }
  const refreshTimer=globalThis.setInterval?.(()=>void refreshListInBackground(),60000);
  document.addEventListener('visibilitychange',()=>void refreshListInBackground());
  function legacyOrderHelp() {
    return '<div class="inline-note"><p>公式LINEで以前にご依頼いただいた案件は、この一覧には自動で表示されません。</p><p>素材の追加は、ご案内済みのフォルダへ入れ、公式LINEでお知らせください。新しい相談として登録する必要はありません。</p><a href="https://line.me/ti/p/@229dbicf" target="_blank" rel="noopener noreferrer">公式LINEで連絡する</a></div>';
  }
  function requestCountTitle(videos){
    const counts=new Map();for(const v of videos)counts.set(v.type,(counts.get(v.type)||0)+1);
    return [...counts].map(([type,count])=>`${({short:'ショート動画',long:'長尺動画',opening:'オープニング',ending:'エンディング'})[type]||'動画'} ${count}本`).join('・');
  }
  function orderTitle(o){
    if(o.listSummary)return o.title;
    const videos=o.videos||[];
    if(videos.length&&videos.every((v,i)=>v.title===`${videoTypeLabel(v.type)} ${i+1}`))return requestCountTitle(videos);
    return (videos[0]?.title||'動画のご相談')+(videos.length>1?` ほか${videos.length-1}本`:'');
  }
  // Additional orders start their brief with the previous receipt number (see inquiryBrief).
  function repeatOfBrief(brief){const m=/^前回と同じ編集を希望（受付番号：([A-Z0-9-]{1,40})）。今回の変更点：([\s\S]*)$/.exec(typeof brief==='string'?brief:'');return m?{receipt:m[1],changes:m[2].trim()}:null;}
  // An additional order is either marked in the brief by the customer's screen or by an administrator (repeatOrder).
  function repeatInfo(o){
    const fromBrief=repeatOfBrief(o.brief);
    if(fromBrief)return {receipt:fromBrief.receipt,changes:fromBrief.changes,marked:false};
    if(o.repeatOrder)return {receipt:o.repeatOrder.reference||'以前のご依頼（この画面には記録がありません）',changes:null,marked:true};
    return null;
  }
  function inquiryBrief(brief,videos,repeatReference){
    if(repeatReference)return `前回と同じ編集を希望（受付番号：${repeatReference}）。今回の変更点：${brief||'変更なし'}`;
    return brief||`${requestCountTitle(videos)}のご相談（内容は後日確認）`;
  }
  function progressRail(o){
    if(o.listSummary?o.progressStage===null:cancellationLocked(o))return '';
    const stage=o.listSummary?o.progressStage:!latest(o.quotes)?0:!o.acceptedQuote?1:!o.payment?.verified?2:o.videos.some(v=>!v.materials?.verified)?3:o.videos.some(v=>!['delivered','completed'].includes(v.status))?4:5;
    return `<ol class="progress-rail" aria-label="ご依頼の進行">${['相談','見積もり','お支払い','素材','制作','納品'].map((label,i)=>`<li class="${i<stage?'done':i===stage?'current':''}" ${i===stage?'aria-current="step"':''}><span>${i<stage?'✓':i+1}</span>${label}</li>`).join('')}</ol>`;
  }
  function customerGuide(){return `<aside class="customer-guide"><section class="panel"><h2>ご利用の流れ</h2>${[['1','内容を確認','ご希望の編集と素材を確認し、見積もりをご案内します。'],['2','料金を確認して先払い','見積もりに同意後、クレジットカードまたは銀行振込で、期日までにお支払いください。'],['3','納品・修正を確認','完成した動画をご確認ください。修正もこちらでお伝えいただけます。']].map(([n,title,text])=>`<div class="guide-step"><span>${n}</span><div><h3>${title}</h3><p class="hint">${text}</p></div></div>`).join('')}</section><section class="panel"><h2>お困りのときは</h2><p class="hint">ご不明な点は、公式LINEのトークでご相談ください。</p>${lineLink}${button('依頼ページの使い方','guide')}</section></aside>`;}
  function renderList() {
    const counts=listCounts();
    const purpose=!admin()&&['materials','support','additional'].includes(listPurpose)?listPurpose:null;
    const introduction=purpose?`<section class="entry-introduction"><h2>${purpose==='additional'?'参考にする案件を選ぶ':purpose==='materials'?'素材を提出する案件を選んでください':'修正・質問する案件を選んでください'}</h2><p>${purpose==='additional'?'参考にする前回の案件を選んでください。編集の希望を引き継ぎ、今回の動画の種類と本数だけ選べます。料金と納期は、今回の内容で改めてお見積もりします。':purpose==='materials'?'お支払い済みの本数の中から、今回提出する動画を選べます。素材は何回かに分けて提出できます。':'案件を開いて、対象の動画をお選びください。まだ納品前のご相談や、案件に関係のないご質問はLINEへお送りください。'}</p>${purpose==='support'?lineLink:purpose==='additional'?button('別の編集内容で新規相談','new')+button('支払済みの案件に素材を提出','entry',false,'data-entry="materials"'):''}${legacyOrderHelp()}</section>`:'';
    const tiles=admin()?`<div class="summary-tiles">${[['attention','対応が必要',counts.action],['waiting','お客様待ち',counts.waiting],['working','制作中',counts.working]].map(([key,label,count])=>`<button class="summary-tile ${key}" data-action="filter" data-filter="${key}"><span>${label}</span><strong id="count-${key}">${count}</strong><span class="tile-arrow" aria-hidden="true">›</span></button>`).join('')}</div><p id="ops-status" class="ops-status" role="status" hidden></p>`:'<p id="pack-status" class="pack-status" role="status" hidden></p>';
    $('content').innerHTML=`<div class="toolbar page-heading"><div><p class="eyebrow">${admin()?'管理者用':'EDITING WORKSPACE'}</p><h1>${admin()?'案件一覧':purpose?entryDescriptions[purpose][0]:'ご依頼中の動画'}</h1><p class="muted">${admin()?'次に対応する案件を確認できます。':'見積もり・素材・納品を\u200bまとめて\u200b確認できます。'}</p></div><div class="heading-actions">${button('最新情報に更新','refresh')}${admin()&&state.config?.adminNotificationsAvailable?button('LINE通知を確認','notifications'):''}${!admin()?button('＋ 新しい相談','new',true):''}</div></div>${introduction}${tiles}<div class="workspace-columns ${admin()?'admin-columns':'customer-columns'}"><section class="list-workspace"><div class="list-tools"><label class="field search-field"><span>案件を検索</span><input id="search" type="search" placeholder="動画名・受付番号${admin()?'・お名前':''}" value="${esc(state.search)}"></label><label class="field filter-field"><span>表示する状態</span><select id="filter" aria-label="表示する状態"><option value="active" ${state.filter==='active'?'selected':''}>進行中</option><option value="all" ${state.filter==='all'?'selected':''}>すべて</option>${admin()?`<option value="attention" ${state.filter==='attention'?'selected':''}>対応が必要</option><option value="waiting" ${state.filter==='waiting'?'selected':''}>お客様待ち</option><option value="working" ${state.filter==='working'?'selected':''}>制作中</option>`:''}${Object.entries(labels).filter(([k])=>['inquiry','quoted','accepted','cancellation_pending','completed','cancelled'].includes(k)).map(([k,v])=>`<option value="${k}" ${state.filter===k?'selected':''}>${v}</option>`).join('')}</select></label></div>${admin()?'<p id="list-summary" class="sr-only" aria-live="polite"></p>':''}<div id="order-list"></div><div id="list-pagination" class="list-pagination" aria-label="案件一覧のページ切り替え"></div><p id="list-updated" class="hint" role="status"></p>${!admin()?`<details class="legacy-help"><summary>以前にLINEでご依頼いただいた案件</summary>${legacyOrderHelp()}</details>`:'<p class="hint reconciliation-note">振込報告だけでは入金確認済みになりません。</p>'}</section>${admin()?'<aside id="order-preview" class="order-preview"></aside>':customerGuide()}</div>`;
    renderCards();renderListStatus();
    if(admin())paintOpsStatus();else paintPackStatus();
  }
  // Owner-only line under the tiles: the remaining LINE budget and messages LINE refused this month.
  // Fetched on first load and on 最新情報に更新 only; list redraws reuse the last answer.
  function opsStatusHtml(s){
    if(!s)return '';
    const line=s.line?.ok?`LINE通知の残り：<strong>${esc(s.line.remaining)}通</strong>（今月 ${esc(s.line.used)}/${esc(s.line.limit)}通）${s.line.low?'　残りが少なくなっています。お客様への案内が止まる前にプランをご確認ください':''}`:'LINE通知の残りを確認できませんでした';
    return line+(s.blocked>0?`<br>今月、上限で送れなかった案内：<strong>${esc(s.blocked)}件</strong>`:'');
  }
  function paintOpsStatus(){
    const box=$('ops-status'),s=state.ops;if(!box||!s)return;
    box.innerHTML=opsStatusHtml(s);box.setAttribute('class','ops-status'+(!s.line?.ok||s.line.low||s.blocked>0?' warn':''));box.hidden=false;
  }
  async function loadOpsStatus(){try{state.ops=await api('/api/ops-status');paintOpsStatus();}catch{}}
  function renderCards() {
    const query=state.search.trim().toLocaleLowerCase();
    const orders=state.pageMeta?state.orders:state.orders.filter(o=>(state.filter==='all'||(admin()&&['attention','waiting','working'].includes(state.filter)?adminTask(o).category===(state.filter==='attention'?'action':state.filter):state.filter==='active'?(!['completed','cancelled'].includes(orderStatus(o))||(orderStatus(o)==='completed'&&unpaidOverages(o).length>0)):orderStatus(o)===state.filter))&&[o.id,receiptNumber(o.id),o.customerName||'',...o.videos.map(v=>v.title),...(admin()?[o.customerId]:[])].join(' ').toLocaleLowerCase().includes(query));
    if(!state.pageMeta)orders.sort((a,b)=>(admin()?['action','working','waiting','done'].indexOf(adminTask(a).category)-['action','working','waiting','done'].indexOf(adminTask(b).category):0)||Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
    $('order-list').innerHTML=orders.length?orders.map((o,i)=>{
      const q=o.listSummary?(o.latestQuoteTotalYen!==null?{totalYen:o.latestQuoteTotalYen}:null):latest(o.quotes),due=o.listSummary?(o.dueDate||'未定'):o.videos.find(v=>v.dueDate)?.dueDate||q?.lines?.[0]?.dueDate||'未定';
      return `<article class="order-card ${admin()?'admin-order':'customer-order'} ${i===0?'featured':''}"><div class="order-card-heading">${admin()?videoMark:decorativeVideo}<div><h2 class="order-title">${esc(orderTitle(o))}</h2><p class="order-meta" title="${esc(o.id)}">${admin()?esc(customerDisplayName(o))+' · ':''}受付番号 ${esc(receiptNumber(o.id))}${admin()&&o.repeatOf?' · 前回 '+esc(o.repeatOf):''}</p>${badge(orderStatus(o))}${admin()&&o.repeatOf?'<span class="kind-chip repeat">追加発注</span>':admin()&&o.repeatOf===null?'<span class="kind-chip">新規相談</span>':''}${(o.trial||latest(o.quotes)?.lines?.some(l=>l.trial))?'<span class="kind-chip trial">トライアル</span>':''}${(o.pack||latest(o.quotes)?.lines?.some(l=>l.pack))?'<span class="kind-chip pack">回数券パック</span>':''}${admin()&&unpaidOverages(o).length?'<span class="kind-chip danger">未払いの超過分あり</span>':''}</div></div>${!admin()?`<p class="request-count">${esc(o.listSummary?o.videoCount:o.videos.length)}本のご依頼</p>`:''}<div class="order-next"><div><strong>${esc(nextAction(o))}</strong>${admin()?`<p class="hint">納品日 ${esc(due)}</p>`:''}</div>${!admin()&&q?`<p class="card-amount">${money(q.totalYen)}<small>税込</small></p>`:''}${button(admin()?'確認する':listPurpose==='additional'?'この案件を参考に追加発注':listPurpose==='materials'?'提出する動画を選ぶ':listPurpose==='support'?'対象の動画を選ぶ':'動画と手続きを確認',!admin()&&listPurpose==='additional'?'repeat-order':'open',i===0,`data-id="${esc(o.id)}"`)}</div></article>`;
    }).join(''):'<section class="panel empty"><h2>該当する案件はありません</h2><p class="muted">検索条件を変更してご確認ください。</p></section>';
    const preview=$('order-preview');
    if(preview){const o=orders[0],q=o?.listSummary?(o.latestQuoteTotalYen!==null?{totalYen:o.latestQuoteTotalYen}:null):latest(o?.quotes);preview.innerHTML=o?`<section class="panel preview-card"><div class="preview-art">${videoMark}<span>${o.listSummary?o.videoCount:o.videos.length}本のご依頼</span></div><h2>${esc(orderTitle(o))}</h2><p class="muted">${esc(customerDisplayName(o))}</p>${dl([['見積もり金額',q?money(q.totalYen)+'（税込）':'未提示'],['納品日',o.listSummary?(o.dueDate||'未定'):o.videos.find(v=>v.dueDate)?.dueDate||q?.lines?.[0]?.dueDate||'未定']])}<div class="inline-note">${esc(nextAction(o))}</div>${button('案件を開いて確認する','open',true,`data-id="${esc(o.id)}"`)}</section>`:'';}
    renderPagination();
  }
  const hearingEnums={platform:{undecided:'未定',instagram:'Instagram',youtube:'YouTube',tiktok:'TikTok',other:'その他'},materialStatus:{undecided:'未定・相談したい',ready:'必要な素材がそろっている',partial:'一部はそろっている',not_ready:'これから準備する'},deadlineFlexibility:{undecided:'未定・相談したい',preferred:'希望日はあるが調整できる',fixed:'使用日が決まっている'}};
  const hearingLabels={platform:'掲載する場所',goal:'この動画で伝えたいこと',referenceUrl:'参考動画のURL',referenceNotes:'参考動画のどこを似せたいか',requestedEditing:'希望する編集',avoidNotes:'避けたい表現・編集',materialStatus:'素材の準備状況',materialNotes:'素材について補足',deadlineFlexibility:'希望日について'};
  function hearingSelect(name,value='undecided') {return `<label class="field"><span>${hearingLabels[name]}（任意）</span><select name="hearing_${name}">${Object.entries(hearingEnums[name]).map(([key,label])=>`<option value="${key}" ${value===key?'selected':''}>${label}</option>`).join('')}</select></label>`;}
  function hearingArea(name,label,value) {const limits={goal:500,referenceNotes:1000,requestedEditing:2000,avoidNotes:1000,materialNotes:1500};return area('hearing_'+name,label,value||'',false).replace('maxlength="10000"',`maxlength="${limits[name]}"`);}
  function referenceField(value=''){return input('hearing_referenceUrl','参考動画または過去に制作した動画のURL（必須）','url',value||'',true,'maxlength="2048" placeholder="https://"');}
  const portfolioChoices={allowed:'掲載してよい',denied:'掲載しないでほしい',ask_after_completion:'完成後に相談してほしい'};
  function portfolioField(choice='unanswered'){return `<fieldset class="portfolio-permission"><legend>今回制作する動画を、当サイトの制作例として掲載してもよいですか？（任意）</legend>${Object.entries(portfolioChoices).map(([value,label])=>`<label class="check"><input type="radio" name="portfolioPermission" value="${value}" ${choice===value?'checked':''}><span>${label}</span></label>`).join('')}<p class="hint">掲載不可によって料金や対応は変わりません。未回答でもご相談いただけます。</p></fieldset>`;}
  function hearingFields(h={},includeReference=true,includeEditing=true) {return `<div class="grid">${hearingSelect('platform',h.platform)}${hearingSelect('materialStatus',h.materialStatus)}${hearingSelect('deadlineFlexibility',h.deadlineFlexibility)}${includeReference?referenceField(h.referenceUrl):''}${hearingArea('referenceNotes','参考動画のどこを似せたいか（例：字幕の大きさ・テンポ）',h.referenceNotes)}${hearingArea('goal',hearingLabels.goal,h.goal)}${includeEditing?hearingArea('requestedEditing','希望する編集（決まっていることだけで大丈夫です）',h.requestedEditing):''}${hearingArea('avoidNotes',hearingLabels.avoidNotes,h.avoidNotes)}${hearingArea('materialNotes',hearingLabels.materialNotes,h.materialNotes)}</div>`;}
  // 編集の指示は閉じずに見せる（11/7 会長：細かな指示が入れにくい）。動画ごとの指示は送る時に requestedEditing へまとめる。
  const editingLimit=2000;
  const editingExamples='例：テロップは白文字に黒フチで大きめ／BGMは明るめで声より小さく／「えーと」「あのー」はカット／0:45〜1:10は使わない／参考動画の0:10〜のテンポで';
  function editingSection(value,repeat=false){return `<section class="instruction-box" aria-labelledby="instruction-title"><h2 id="instruction-title">編集の指示（任意）</h2><p class="hint">${repeat?'前回いただいた指示を入れてあります。変える所だけ書き直してください。':'全部の動画に共通することを書いてください。1本ずつ違う指示は、下の「動画ごとの指示」に書けます。'}</p><label class="field full"><span>希望する編集</span><textarea name="hearing_requestedEditing" maxlength="${editingLimit}" rows="5" placeholder="決まっていることだけで大丈夫です">${esc(value||'')}</textarea></label><p class="hint instruction-example">${esc(editingExamples)}</p><p class="hint">書きにくいことは公式LINEで送っても大丈夫です。画像や画面の録画もLINEで受け付けています。${lineLink}</p></section>`;}
  function composeEditing(general,rows){
    const parts=[];if(general.trim())parts.push(general.trim());
    rows.forEach((row,i)=>{const note=(row.note||'').trim();if(note)parts.push(`【動画${i+1}「${row.title||`動画 ${i+1}`}」】${note}`);});
    const text=parts.join('\n');
    if(text.length>editingLimit)throw Error(`編集の指示が${editingLimit}文字を超えています（今 ${text.length}文字）。長い指示は公式LINEで送ってください。`);
    return text;
  }
  function guideButton(){return `<p class="guide-link">${button('依頼ページの使い方を見る','guide')}</p>`;}
  let guideFrom='new';
  function renderGuide(){
    state.view='guide';state.order=null;
    const step=(n,title,body)=>`<div class="guide-step"><span>${n}</span><div><h3>${title}</h3>${body}</div></div>`;
    $('content').innerHTML=`<h1>依頼ページの使い方</h1><p class="muted">入力は5分ほどです。決まっていない所は空のままで送れます。</p><section class="panel"><h2>はじめて頼む（新しいご相談）</h2>${step('1','お名前と参考動画','<p>会社名・お名前と、参考にしたい動画のURLを入れます。過去に作った動画のURLでも大丈夫です。</p>')}${step('2','動画の本数','<p>ショート動画の本数を入れ、「この本数の動画を用意する」を押します。現在はショート動画のみ承っています。</p>')}${step('3','編集の指示','<p>全部の動画に共通することは「編集の指示」に書きます。1本ずつ違う時は「動画ごとの指示」に書きます。</p>')}${step('4','「相談を送る」','<p>送っただけでは注文も請求も確定しません。内容を見てから、お見積もりをお送りします。はじめての方は最初の1本がトライアル価格1,000円（税込）です。</p>')}</section><section class="panel"><h2>同じ編集でもう一度頼む（追加発注）</h2>${step('1','前回の案件を選ぶ','<p>「この案件を参考に追加発注」を押します。</p>')}${step('2','前回の指示を確かめる','<p>前回の編集の指示が最初から入っています。変える所だけ直してください。</p>')}${step('3','本数を選んで送る','<p>料金と納期は、今回の内容で改めてお見積もりします。</p>')}</section><section class="panel"><h2>編集の指示の書き方</h2><dl class="guide-examples"><dt>テロップ</dt><dd>白文字に黒フチ・大きめ・1行は短く</dd><dt>BGM</dt><dd>明るめのポップ・声より小さく</dd><dt>カット</dt><dd>「えーと」「あのー」は全部カット・0:45〜1:10は使わない</dd><dt>参考動画</dt><dd>URLと「0:10〜のテンポで」のように場所も</dd><dt>避けたいこと</dt><dd>効果音は入れない・顔のアップはしない</dd></dl><p class="hint">箇条書きでも、話し言葉のままでも伝わります。</p></section><section class="panel"><h2>書きにくい時は公式LINEへ</h2><p>画像・画面の録画・長い説明は、公式LINEで送ってください。受付番号を添えていただくと、すぐに案件とつなげられます。</p>${lineLink}</section><section class="panel"><h2>送った後の流れ</h2><p>お見積もり → 同意 → お支払い → 素材の提出 → 納品 → 修正（2回まで無料）</p></section><div class="actions">${button('依頼ページに戻る','guide-back',true)}</div>`;
  }
  function hearingValues(form) {const values={};for(const key of Object.keys(hearingLabels)){const element=form.querySelector(`[name="hearing_${key}"]`);values[key]=element?.value?.trim()|| (hearingEnums[key]?'undecided':'');}return values;}
  function captureInquiry(form) {
    if(!form||form.dataset.form!=='inquiry')return;
    const value=name=>form.querySelector(`[name="${name}"]`)?.value||'';
    inquiryDraft={customerName:value('customerName'),brief:value('brief'),requestedDueDate:value('requestedDueDate'),bulkType:value('bulkType'),bulkCount:value('bulkCount'),portfolioPermission:form.querySelector('[name=portfolioPermission]:checked')?.value||'unanswered',hearing:hearingValues(form),detailsOpen:Boolean(form.querySelector('[data-hearing-details]')?.open),videos:[...form.querySelectorAll('[data-video-row]')].map(row=>({title:row.querySelector('[name=title]').value,type:row.querySelector('[name=type]').value,durationSeconds:row.querySelector('[name=durationSeconds]').value,note:row.querySelector('[name=note]')?.value||'',autoTitle:row.dataset.autoTitle==='true',customType:row.dataset.customType==='true'}))};
  }
  function captureHearingDraft(form) {if(form?.dataset.form==='hearing'&&state.order)hearingDrafts.set(state.order.id,hearingValues(form));}
  function inquiryRow(index,value={}) {
    const type='short',title=value.title??`${videoTypeLabel(type)} ${index}`;
    return `<fieldset data-video-row data-auto-title="${value.autoTitle!==false}" data-custom-type="${Boolean(value.customType)}"><legend>動画 ${index}</legend><div class="grid">${input('title','動画名・仮のタイトル','text',title,true,'maxlength="500"')}<label class="field"><span>動画の種類</span><select name="type" required><option value="short" selected>${videoTypeLabel('short')}</option></select></label>${input('durationSeconds','予定する完成尺（秒・未定なら空欄）','number',value.durationSeconds??'',false,'min="1" step="1"')}<label class="field full"><span>この動画だけの指示（任意）</span><textarea name="note" maxlength="${editingLimit}" rows="3" placeholder="例：この回だけBGMなし／最後に告知の文字を入れる">${esc(value.note||'')}</textarea></label><div class="actions">${button('この動画を削除','remove-video')}</div></div></fieldset>`;
  }
  function applyVideoBatch(form) {
    const rows=$('inquiry-videos'),count=Number(form.querySelector('[name=bulkCount]').value),type=form.querySelector('[name=bulkType]').value;
    if(type!=='short')throw Error('現在はショート動画のみ承っています。');
    if(!Number.isInteger(count)||count<1||count>1000)throw Error('本数は1〜1000本の整数で入力してください。1000本を超えるご依頼は公式LINEで個別に受け付けます。');
    if(count<rows.children.length)throw Error('入力済みの内容を残すため、本数を減らすときは対象動画の「この動画を削除」を押してください。');
    for(const [index,row] of [...rows.children].entries())if(row.dataset.customType!=='true'){
      row.querySelector('[name=type]').value=type;
      if(row.dataset.autoTitle==='true')row.querySelector('[name=title]').value=`${videoTypeLabel(type)} ${index+1}`;
    }
    while(rows.children.length<count)rows.insertAdjacentHTML('beforeend',inquiryRow(rows.children.length+1,{type}));
    syncVideoCount(form);
  }
  function syncVideoCount(form) {const count=$('inquiry-videos').children.length;form.querySelector('[name=bulkCount]').value=count;const summary=form.querySelector('[data-video-details] summary');if(summary)summary.textContent=`動画ごとの名前・種類・尺・指示（${count}本）`;captureInquiry(form);}
  const repeatCountMax=10,repeatItemMax=8,videoTypes=['short'];
  function prepareRepeatDraft(o){
    if(admin()||!o||o.customerId!==state.user.customerId)throw Error('ご自身の案件を選んでください。');
    const hearing={};for(const key of ['platform','goal','referenceUrl','referenceNotes','requestedEditing','avoidNotes'])if(typeof o.hearing?.[key]==='string')hearing[key]=o.hearing[key];
    const type='short';
    const kept=repeatDraft;
    repeatDraft={reference:{id:o.id,receipt:receiptNumber(o.id)},customerName:kept?.customerName||o.customerName||'',items:kept?.items||[{type,count:'1',countMore:''}],requestedDueDate:kept?.requestedDueDate||'',brief:kept?.brief||'',hearing};
    renderRepeat();return true;
  }
  async function openRepeat(){
    if(repeatDraft){renderRepeat();return;}
    const last=state.orders.filter(o=>o.customerId===state.user.customerId).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0];
    if(!last){renderNew();notice('以前のご依頼が見つかりません。新しい動画のご相談としてお知らせください。',true);return;}
    const data=await api(`/api/orders/${encodeURIComponent(last.id)}`);prepareRepeatDraft(data.order);
  }
  function repeatItem(index,item={}){
    const count=String(item.count||''),more=count==='more';
    return `<fieldset data-repeat-item><legend>ご依頼 ${index}</legend><div class="grid"><label class="field"><span>動画の種類</span><select name="type" required>${videoTypes.map(k=>`<option value="${k}" selected>${videoTypeLabel(k)}</option>`).join('')}</select></label><label class="field"><span>本数</span><select name="count" required><option value="">選んでください</option>${Array.from({length:repeatCountMax},(_,i)=>`<option value="${i+1}" ${count===String(i+1)?'selected':''}>${i+1}本</option>`).join('')}<option value="more" ${more?'selected':''}>${repeatCountMax+1}本以上</option></select></label><label class="field" data-count-more ${more?'':'hidden'}><span>本数（${repeatCountMax+1}〜1000本）</span><input name="countMore" type="number" min="${repeatCountMax+1}" max="1000" step="1" value="${esc(item.countMore||'')}"></label></div>${index>1?`<div class="actions">${button('このご依頼を削除','remove-repeat-item')}</div>`:''}</fieldset>`;
  }
  function renderRepeat(){
    state.view='new';state.order=null;
    const d=repeatDraft;
    $('content').innerHTML=`<h1>追加発注</h1><p class="muted">前回と同じ編集内容で、今回の本数を選ぶだけで発注できます。現在ご依頼いただけるのは、ショート動画のみです。</p>${guideButton()}<form class="panel" data-form="repeat"><h2>① お客様情報</h2><p class="inline-note">前回の受付番号 ${esc(d.reference.receipt)} の編集の希望（参考動画・編集内容など）を引き継ぎます。前回の料金・納期・支払い・素材は引き継ぎません。</p><div class="grid">${input('customerName','会社名・お名前','text',d.customerName,true,'maxlength="150" autocomplete="name"')}</div><h2>② ご依頼内容</h2><div id="repeat-items">${d.items.map((item,i)=>repeatItem(i+1,item)).join('')}</div>${editingSection(d.hearing?.requestedEditing,true)}<div class="grid">${input('requestedDueDate','今回の希望納品日（未定なら空欄）','date',d.requestedDueDate,false)}${area('brief','今回の変更点・補足（任意・例：今回は3本ともBGMを変えたい）',d.brief,false)}</div><p class="hint">料金と納期は、今回の内容で改めてお見積もりします。${VOLUME_NOTE}追加発注だけで請求が確定することはありません。</p><details class="other-ways"><summary>別の依頼方法・素材の提出はこちら</summary><div class="actions">${button('別の案件を参考にする','repeat-pick')}${button('別の編集内容で新規相談','new')}${button('支払済みの案件に素材を提出','entry',false,'data-entry="materials"')}</div>${legacyOrderHelp()}</details>${legalLinks()}${submit('追加発注を送る')}</form>`;
  }
  function captureRepeat(form){
    if(!form||form.dataset.form!=='repeat'||!repeatDraft)return;
    const value=name=>form.querySelector(`[name="${name}"]`)?.value||'';
    const editing=form.querySelector('[name="hearing_requestedEditing"]');
    repeatDraft={...repeatDraft,customerName:value('customerName'),requestedDueDate:value('requestedDueDate'),brief:value('brief'),hearing:editing?{...repeatDraft.hearing,requestedEditing:editing.value}:repeatDraft.hearing,items:[...form.querySelectorAll('[data-repeat-item]')].map(row=>({type:row.querySelector('[name=type]').value,count:row.querySelector('[name=count]').value,countMore:row.querySelector('[name=countMore]').value}))};
  }
  function repeatHearing(h={}){const values={};for(const key of Object.keys(hearingLabels))values[key]=(typeof h[key]==='string'&&h[key].trim())||(hearingEnums[key]?'undecided':'');return values;}
  function repeatVideos(items){
    const videos=[];
    for(const item of items){
      if(!videoTypes.includes(item.type))throw Error('動画の種類を選んでください。');
      const count=item.count==='more'?Number(item.countMore):Number(item.count);
      if(!Number.isInteger(count)||count<1||count>1000)throw Error('本数は1〜1000本の整数で選んでください。1000本を超えるご依頼は公式LINEで個別に受け付けます。');
      for(let i=0;i<count;i++)videos.push({type:item.type});
    }
    if(!videos.length||videos.length>1000)throw Error('合計1〜1000本の範囲でご依頼ください。1000本を超えるご依頼は公式LINEで個別に受け付けます。');
    return videos.map((v,i)=>({title:`${videoTypeLabel(v.type)} ${i+1}`,type:v.type,durationSeconds:null}));
  }
  function renderNew() {
    state.view='new';state.order=null;
    const previous=state.orders.filter(o=>o.customerId===state.user.customerId&&o.customerName).slice().sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0];
    const draft=inquiryDraft||{customerName:previous?.customerName||'',brief:'',requestedDueDate:'',bulkType:'',bulkCount:'1',videos:[{}],hearing:{}};
    $('content').innerHTML=`<h1 class="keep-words">新しい動画の<wbr>ご相談</h1><p class="muted keep-words">まずは、わかる範囲で<wbr>お知らせください。編集内容と料金は、<wbr>ご希望を確認してから<wbr>決めます。</p>${guideButton()}<p class="trial-note">はじめてのご依頼は、最初の1本を<strong>トライアル価格1,000円（税込）</strong>で編集します。お見積もりで1,000円になっていることをご確認ください。</p><p class="hint">現在ご依頼いただけるのは、ショート動画のみです。</p><p class="hint">${VOLUME_NOTE}</p><form class="panel" data-form="inquiry"><h2>今回のご相談</h2><div class="grid">${input('customerName','会社名・お名前','text',draft.customerName,true,'maxlength="150" autocomplete="name"')}${input('requestedDueDate','今回の希望納品日（未定なら空欄）','date',draft.requestedDueDate,false)}${referenceField(draft.hearing?.referenceUrl)}</div><div class="batch-videos grid"><label class="field"><span>主な動画の種類</span><select name="bulkType" required><option value="short" selected>${videoTypeLabel('short')}</option></select></label>${input('bulkCount','今回の本数','number',draft.bulkCount||draft.videos.length,true,'min="1" max="1000" step="1"')}<div class="actions">${button('この本数の動画を用意する','video-batch')}</div></div><p class="hint">まとめて入力欄を用意できます。企画や動画名が未定でも、本数で相談できます。動画名は自動で付けます。</p>${editingSection(draft.hearing?.requestedEditing)}<details data-video-details ${draft.videos.length<=5?'open':''}><summary>動画ごとの名前・尺・指示（任意・${draft.videos.length}本）</summary><div id="inquiry-videos">${draft.videos.map((v,i)=>inquiryRow(i+1,v)).join('')}</div>${button('動画をもう1本追加','add-video')}</details><details data-hearing-details ${draft.detailsOpen||draft.brief?'open':''}><summary>そのほかの希望（掲載する場所・似せたい所・避けたいこと など・任意）</summary><p class="hint">決まっている項目だけで大丈夫です。まだわからないことは、相談後にも追加できます。</p>${hearingFields(draft.hearing,false,false)}${area('brief','そのほか伝えたいこと（任意）',draft.brief,false)}</details><p class="hint">下書きは、この画面を開いている間だけ保持します。再読み込みやログアウトをすると未送信の内容は消えます。1000本を超えるご依頼は、公式LINEで個別に受け付けます。</p><p class="hint">ご相談だけで注文や請求が確定することはありません。</p>${portfolioField(draft.portfolioPermission)}${legalLinks()}${submit('相談を送る')}</form>`;
  }
  // ---- お客様への連絡（LINE）・請求書・お客様台帳 ----
  const lineStatusLabels={accepted:'送信済み',no_line:'LINE未連携',quota_blocked:'無料枠のため未送信',rejected:'LINEが受け付けず',failed:'送信できず',disabled:'送信設定オフ'};
  const lineKindLabels={manual:'手動メッセージ',record_actual_duration:'完成尺の超過分のご案内',inquiry_created:'受付のご案内',issue_quote:'見積もりのご案内',verify_payment:'入金確認のご案内',verify_card_payment:'カード入金確認のご案内',materials_folder:'素材フォルダのご案内',deliver:'納品のご案内',invoice:'請求書のご案内'};
  const jstDate=value=>{try{return new Date(value).toLocaleDateString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'long',day:'numeric'});}catch{return '';}};
  const jstTime=value=>{try{return new Date(value).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});}catch{return '';}};
  function commsCard(o){
    const c=state.comms&&state.comms.orderId===o.id?state.comms:null;
    if(!c)return '';
    const inv=c.invoice,waived=Boolean(o.payment?.verified?.waived),canIssue=admin()&&o.acceptedQuote&&!inv&&!waived;
    const invoicePart=inv?`<p>請求書番号 ${esc(inv.number)}（${esc(jstDate(inv.issuedAt))}発行）</p><div class="actions">${button('請求書を表示','invoice-view')}</div>`:waived?`<p class="hint">お支払いがないご依頼のため、請求書は発行しません。</p>`:canIssue?`<p class="hint">お客様が見積もりに同意済みです。発行すると、お客様のLINEにも知らせます。</p><div class="actions">${button('請求書を発行してLINEで知らせる','invoice-issue',true)}</div>`:admin()?`<p class="hint">お客様が見積もりに同意すると、請求書を発行できます。</p>`:'';
    const invoiceBlock=inv||admin()?`<section class="panel" id="invoice-panel"><h2>請求書</h2>${invoicePart}</section>`:'';
    if(!admin())return invoiceBlock;
    const history=(c.messages||[]).slice(0,10).map(m=>`<li><span class="hint">${esc(jstTime(m.createdAt))}</span> ${esc(lineKindLabels[m.kind]||m.kind)} <span class="badge">${esc(lineStatusLabels[m.status]||m.status)}</span>${m.detail?`<br><span class="hint">${esc(m.detail)}</span>`:''}<br><span class="preserve">${esc(m.text)}</span></li>`).join('');
    return `${invoiceBlock}<section class="panel" id="line-panel"><h2>お客様への連絡（LINE）</h2><p class="hint">見積もり・入金確認・納品・請求書は、自動でお客様のLINEに届きます。ここからは自由な文章を送れます。</p><form data-form="line-message">${area('text','お客様に送る文章（1000文字以内）','',true).replace('maxlength="10000"','maxlength="1000"')}<label class="check"><input type="checkbox" name="confirm" required><span>宛先（${esc(customerDisplayName(o))}さん）と全文を確認しました。</span></label>${submit('LINEで送る')}</form>${history?`<h3>送信の記録</h3><ul class="line-history">${history}</ul>`:'<p class="hint">送信の記録はまだありません。</p>'}</section>`;
  }
  async function loadComms(id){
    state.comms={orderId:id,invoice:null,messages:[]};
    try{
      const [invoice,messages]=await Promise.all([api(`/api/orders/${encodeURIComponent(id)}/invoice`),admin()?api(`/api/orders/${encodeURIComponent(id)}/line-messages`):Promise.resolve({messages:[]})]);
      state.comms={orderId:id,invoice:invoice.invoice,messages:messages.messages||[]};
    }catch{state.comms=null;}
    const card=$('comms-card');if(card&&state.view==='detail'&&state.order?.id===id&&state.comms)card.innerHTML=commsCard(state.order);
  }
  // 請求書のファイル名（2026-11-30 会長）：請求書_日付_宛先_発行元。PDFは「印刷・PDFで保存」で作られ、ブラウザはページのタイトルを
  // ファイル名にするので、印刷の間だけタイトルをこの名前にする。日付は発行日（JST）の YYYYMMDD、宛先はお客様名（御中なし）、
  // 発行元は発行者の屋号（「（屋号：mono.create」の mono.create）。屋号が無ければ発行者の1行目。
  function invoiceFileName(inv){
    const p=inv?.payload||{};
    const clean=(text,fallback)=>{const t=String(text??'').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g,'').replace(/\s+/g,'').slice(0,40);return t||fallback;};
    const date=(()=>{try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(p.issuedAt||inv?.issuedAt)).replace(/-/g,'');}catch{return '';}})();
    const first=String(p.issuerText||'').split(/\r?\n/)[0]||'',brand=/屋号[：:]\s*([^）)]+)/.exec(first)?.[1]||first;
    return ['請求書',clean(date,'日付なし'),clean(p.customerName,'お客様'),clean(brand,'mono.create')].join('_');
  }
  function printInvoice(){
    const previous=document.title;document.title=invoiceFileName(state.comms?.invoice);
    const restore=()=>{document.title=previous;};
    globalThis.addEventListener?.('afterprint',restore,{once:true});
    globalThis.print?.();
  }
  function invoiceSheet(inv){
    const p=inv.payload;
    return `<div class="toolbar no-print"><div><p class="eyebrow id">請求書番号 ${esc(inv.number)}</p><h1>請求書</h1></div><div class="actions">${button('印刷・PDFで保存','invoice-print',true)}${button('案件に戻る','invoice-back')}</div></div><section class="panel invoice-sheet"><p class="invoice-to"><strong>${esc(p.customerName)}</strong> 御中</p>${dl([['請求書番号',p.number],['発行日',jstDate(p.issuedAt)],['件名',p.subject],['受付番号',p.receipt]])}<table class="invoice-table"><thead><tr><th>品目</th><th class="num">単価（税込）</th><th class="num">数量</th><th class="num">金額（税込）</th></tr></thead><tbody>${p.items.map(i=>`<tr><td>${esc(i.name)}</td><td class="num">${money(i.unitYen)}</td><td class="num">${i.count}本</td><td class="num">${money(i.amountYen)}</td></tr>`).join('')}${p.discountYen?`<tr><td colspan="3">割引${p.discountReason?'（'+esc(p.discountReason)+'）':''}</td><td class="num">−${money(p.discountYen)}</td></tr>`:''}${p.trialYen?`<tr><td colspan="3">トライアル価格（最初の1本）</td><td class="num">−${money(p.trialYen)}</td></tr>`:''}${p.packYen?`<tr><td colspan="3">回数券パック（${esc(p.packCount)}本）</td><td class="num">−${money(p.packYen)}</td></tr>`:''}<tr class="total"><td colspan="3"><strong>ご請求金額（税込）</strong></td><td class="num"><strong>${money(p.totalYen)}</strong></td></tr></tbody></table>${state.order?.payment?.verified?.method==='card'?dl([['お支払い方法',`クレジットカード（${state.order.payment.verified.receivedDate}お支払い済み）`],['発行者',p.issuerText||''],...(p.registrationNumber?[['登録番号',p.registrationNumber]]:[])]):`${dl([['お支払い期日',p.paymentDueDate],['お振込先',p.bankText||'個別にご案内します'],['発行者',p.issuerText||''],...(p.registrationNumber?[['登録番号',p.registrationNumber]]:[])])}<p class="hint">振込手数料はお客様のご負担でお願いいたします。</p>`}</section>`;
  }
  async function loadCustomers(){const data=await api('/api/customers');state.customers=data.customers||[];state.view='customers';renderCustomers();}
  // "1-10:5, 11-16:10" <-> [{min:1,max:10,percent:5},...]
  function pricingText(p){return p?.tiers?.map(t=>`${t.min}-${t.max}:${t.percent}`).join(', ')||'';}
  function parseTiers(text){
    const value=text.replace(/[０-９]/g,d=>String.fromCharCode(d.charCodeAt(0)-0xFEE0)).replace(/[－〜～]/g,'-').replace(/[：]/g,':').replace(/[、，]/g,',').replace(/[%％本\s]/g,'');
    if(!value)return null;
    return value.split(',').filter(Boolean).map(part=>{const m=/^(\d+)-(\d+):(\d+)$/.exec(part);if(!m)throw Error('本数ごとの割引は「1-10:5, 11-16:10」の形で入力してください。');return {min:Number(m[1]),max:Number(m[2]),percent:Number(m[3])};});
  }
  // The agreed rate for this many videos, or null when no tier covers it.
  function pricingTier(p,count){return p?.tiers?.find(t=>count>=t.min&&count<=t.max)||null;}
  // ---- 入金明細の照合（管理者）----
  // The bank statement is read in this browser only and never uploaded. Deposits are matched to orders
  // waiting for payment by exact amount, and more surely by the receipt code customers put in the transfer name.
  const transferCode=id=>receiptNumber(id).split('-').at(-1);
  const halfWidth=v=>String(v??'').replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/　/g,' ');
  function decodeStatement(buffer){const bytes=new Uint8Array(buffer);try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('shift_jis').decode(bytes);}}
  function csvRows(text){
    const rows=[];let row=[],cell='',quoted=false;
    for(let i=0;i<text.length;i++){const c=text[i];
      if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
      else if(c==='"')quoted=true;else if(c===','){row.push(cell);cell='';}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';}
      else cell+=c;}
    if(cell||row.length){row.push(cell);rows.push(row);}
    return rows.map(r=>r.map(x=>x.replace(/^\uFEFF/,'').trim())).filter(r=>r.some(Boolean));
  }
  function parseStatement(text){
    const rows=csvRows(text),at=rows.findIndex(r=>r.some(c=>/お預り|預入|入金|金額/.test(c)));
    if(at<0)throw Error('明細の見出し（日付・摘要・お預り金額など）が見つかりません。銀行の入出金明細のCSVを選んでください。');
    const h=rows[at],col=re=>h.findIndex(c=>re.test(c));
    const y=col(/\(年\)/),m=col(/\(月\)/),d=col(/\(日\)/),one=col(/日付|取引日|年月日|操作日|入金日/);
    const deposit=col(/お預り|預入|入金額|入金金額|^入金$/),amountCol=deposit>=0?deposit:col(/金額/),textCol=col(/摘要|取引内容|お取引内容|内容|振込依頼人|依頼人/);
    if(amountCol<0||(y<0&&one<0))throw Error('明細の「日付」と「お預り金額（入金額）」の列が見つかりません。');
    const pad=n=>String(n).padStart(2,'0');
    return rows.slice(at+1).map(r=>{
      const amount=Number(halfWidth(r[amountCol]).replace(/[,円¥\\\s]/g,''));
      let date='';
      if(y>=0&&m>=0&&d>=0)date=`${halfWidth(r[y])}-${pad(halfWidth(r[m]))}-${pad(halfWidth(r[d]))}`;
      else{const v=halfWidth(r[one]).match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/);if(v)date=`${v[1]}-${pad(v[2])}-${pad(v[3])}`;}
      return {date,amount,text:textCol>=0?r[textCol]||'':r.filter((_,i)=>i!==amountCol).join(' ')};
    }).filter(x=>Number.isSafeInteger(x.amount)&&x.amount>0&&/^\d{4}-\d{2}-\d{2}$/.test(x.date));
  }
  // 未払いの完成尺の超過分（一覧の要約は unpaidOverages を持つ・案件そのものなら動画から数える）。
  function unpaidOverages(o){return o.listSummary?(Array.isArray(o.unpaidOverages)?o.unpaidOverages:[]):(o.videos||[]).filter(v=>v.overage?.amountYen>0&&!v.overage.payment?.verified).map(v=>({videoId:v.id,title:v.title,amountYen:v.overage.amountYen}));}
  // Orders accepted but not yet verified (summaries at progress stage 2 carry the quote total), and unpaid overages.
  async function paymentWaiting(){
    const out=[];let cursor=null;
    for(let i=0;i<20;i++){const data=await api('/api/orders?limit=100&status=all'+(cursor?'&cursor='+encodeURIComponent(cursor):''));out.push(...(data.orders||[]));cursor=data.nextCursor;if(!cursor)break;}
    return out.filter(o=>(o.progressStage===2&&Number.isSafeInteger(o.latestQuoteTotalYen)&&o.latestQuoteTotalYen>0)||unpaidOverages(o).length);
  }
  function matchDeposits(deposits,orders){
    const matches=[];
    for(const dep of deposits){const text=halfWidth(dep.text).toUpperCase();
      for(const o of orders){const sure=text.includes(transferCode(o.id).toUpperCase());
        if(o.progressStage===2&&o.latestQuoteTotalYen===dep.amount)matches.push({deposit:dep,order:o,sure});
        for(const x of unpaidOverages(o))if(x.amountYen===dep.amount)matches.push({deposit:dep,order:o,sure,overage:x});}}
    return matches.sort((a,b)=>Number(b.sure)-Number(a.sure)||b.deposit.date.localeCompare(a.deposit.date));
  }
  function renderReconcile(){
    const r=state.reconcile;
    const rows=r?.matches?.length?r.matches.map((x,i)=>`<section class="panel reconcile-row"><p><span class="kind-chip ${x.sure?'trial':''}">${x.sure?'受付番号と金額が一致':'金額だけ一致（名義を確認）'}</span></p>${dl([['入金',`${x.deposit.date} · ${money(x.deposit.amount)}`],['明細の摘要',x.deposit.text||'（なし）'],['案件',`${customerDisplayName(x.order)} · 受付番号 ${receiptNumber(x.order.id)}`],x.overage?['完成尺の超過分',`${x.overage.title} · ${money(x.overage.amountYen)}`]:['見積もり合計',money(x.order.latestQuoteTotalYen)]])}${x.done?'<p class="inline-note">照合を記録しました。</p>':button('この入金で照合を記録','reconcile-apply',x.sure,`data-index="${i}"`)}</section>`).join(''):r?'<section class="panel empty"><h2>一致する入金はありませんでした</h2><p class="hint">お支払い待ちの案件と、金額が同じ入金が見つかりません。</p></section>':'';
    $('content').innerHTML=`<div class="toolbar page-heading"><div><p class="eyebrow">管理者用</p><h1>入金明細の照合</h1><p class="muted">銀行の入出金明細（CSV）を選ぶと、お支払い待ちの案件と金額・受付番号で突き合わせます。明細はこの画面の中だけで読み、どこにも送りません。</p></div><div class="heading-actions">${button('案件一覧へ戻る','list')}</div></div><form class="panel" data-form="statement"><label class="field full"><span>入出金明細のCSV（PayPay銀行など）</span><input name="statement" type="file" accept=".csv,text/csv" required></label>${submit('照合する')}</form>${r?`<p class="hint">明細の入金 ${r.deposits}件 · お支払い待ちの案件 ${r.waiting}件 · 候補 ${r.matches.length}件</p>`:''}${rows}`;
  }
  async function applyReconcile(index){
    const x=state.reconcile?.matches?.[index];if(!x||x.done)return;
    const data=await api('/api/orders/'+encodeURIComponent(x.order.id)),o=data.order,q=latest(o.quotes);
    const evidence=`入出金明細 ${x.deposit.date} 摘要「${x.deposit.text}」 ${x.deposit.amount}円（明細の照合で${x.sure?'受付番号と金額':'金額'}が一致）`.slice(0,1000);
    let result;
    if(x.overage){
      // 完成尺の超過分：その動画の超過分が未払いで、金額が同じ時だけ記録する。
      const v=o.videos.find(item=>item.id===x.overage.videoId);
      if(!v?.overage||v.overage.payment?.verified||v.overage.amountYen!==x.deposit.amount)throw Error('この案件の状態が変わっています。案件を開いて確認してください。');
      result=await mutation(`/api/orders/${encodeURIComponent(o.id)}/commands`,{expectedRevision:o.revision,command:{type:'verify_overage_payment',payload:{videoId:v.id,amountYen:x.deposit.amount,receivedDate:x.deposit.date,evidence}}},`${o.id}:verify_overage_payment:${v.id}`);
    } else {
      if(!q||o.payment?.verified||q.totalYen!==x.deposit.amount)throw Error('この案件の状態が変わっています。案件を開いて確認してください。');
      result=await mutation(`/api/orders/${encodeURIComponent(o.id)}/commands`,{expectedRevision:o.revision,command:{type:'verify_payment',payload:{quoteVersion:q.version,amountYen:x.deposit.amount,receivedDate:x.deposit.date,evidence}}},`${o.id}:verify_payment:`);
    }
    // One deposit pays one thing; the same receivable (order + what it pays) is not offered again.
    const key=m=>m.order.id+':'+(m.overage?m.overage.videoId:'quote');
    state.reconcile.matches.forEach(m=>{if(key(m)===key(x)||m.deposit===x.deposit)m.done=m===x;});
    state.reconcile.matches=state.reconcile.matches.filter(m=>m===x||(key(m)!==key(x)&&m.deposit!==x.deposit));
    renderReconcile();notice(`${customerDisplayName(o)}様の入金を照合しました（${money(x.deposit.amount)}）。${result.replayed?' 前回の保存結果を確認しました。':''}`);
  }
  function customerRow(c){
    return `<details class="panel customer-row"><summary><strong>${esc(c.name||'お名前未登録')}</strong> <span class="kind-chip ${c.linked&&c.lineReach!=='rejected'?'repeat':''}" ${c.lineReach==='rejected'?'title="直近のLINEがお客様に届きませんでした。公式LINEの友だち追加をお願いしてください（追加されると届かなかった案内は自動で送り直します）。"':''}>${!c.linked?'LINE未連携':c.lineReach==='rejected'?'公式LINE未追加（届かず）':'LINE連携あり'}</span> <span class="hint">注文 ${c.orders}件${c.lastOrderAt?' · 最終 '+esc(String(c.lastOrderAt).slice(0,10)):''}</span>${c.packs?.packs?.length?` <span class="kind-chip pack">回数券 残り${esc(c.packs.remaining)}本</span>`:''}</summary>${dl([['お客様ID',c.customerId],['最終ログイン',c.lastLoginAt?jstTime(c.lastLoginAt):'未ログイン'],['メール',c.email||'未登録']])}<form data-form="customer-edit" data-customer="${esc(c.customerId)}"><div class="grid">${input('email','メールアドレス','email',c.email||'',false,'maxlength="320"')}${area('memo','メモ（割引の取り決め・連絡の好みなど）',c.memo||'',false).replace('maxlength="10000"','maxlength="4000"')}${input('tiers','本数ごとの割引（例：1-10:5, 11-16:10, 17-20:15・無ければ空欄）','text',pricingText(c.pricing),false,'maxlength="400"')}${input('pricingReason','割引の理由（見積もりに表示・例：横井様の本数割引）','text',c.pricing?.reason||'',false,'maxlength="200"')}</div><p class="hint">登録すると、このお客様の見積もりを作る時に、本数に合う割引率と理由が自動で入ります。</p>${submit('保存する')}</form><section class="pack-section">${packPanel(c.packs)}${packExtendForm(c)}${packRegisterForm(c)}</section></details>`;
  }
  function renderCustomers(){
    const list=state.customers||[];
    $('content').innerHTML=`<div class="toolbar page-heading"><div><p class="eyebrow">管理者用</p><h1>お客様台帳</h1><p class="muted">ご注文のあるお客様と、LINEの連携状況です。LINE未連携のお客様には、LINEの自動案内が届きません（お客様がアプリにログインすると連携されます）。</p></div><div class="heading-actions">${button('案件一覧へ戻る','list')}</div></div>${list.length?list.map(customerRow).join(''):'<section class="panel empty"><h2>お客様はまだいません</h2></section>'}`;
  }
  function repeatMarkControl(o){
    if(!admin()||['completed','cancelled'].includes(orderStatus(o))||cancellationLocked(o))return '';
    const info=repeatInfo(o);
    if(info?.marked)return `<div class="actions">${button('追加発注の扱いを取り消す','unmark-repeat')}</div>`;
    if(info)return '';
    return `<details class="mark-repeat"><summary>追加発注として扱う</summary><form data-form="mark-repeat"><p class="hint">以前（公式LINEなど）にご依頼のあったお客様の注文を、追加発注として記録します。お客様の画面は変わりません。あとから取り消せます。</p>${input('reference','前回の案件（任意・例：LINEでの以前のご依頼）','text','',false,'maxlength="100"')}${submit('追加発注として記録する')}</form></details>`;
  }
  // 管理者だけ：お客様が本数を間違えて依頼した時（例：トライアルのつもりが2本）に、見積もりを出す前に動画を外して本数を直す（2026-12-20 会長）。
  // 見積もりは動画すべてを1行ずつ入れる決まりなので、見積もり前だけ。サーバー側（remove_videos）も同じ条件で確かめる。
  function removeVideosControl(o){
    if(!admin())return '';
    // 直した記録は、見積もり後も残して表示する（お客様の最初の依頼の本数と食い違って見えないように）。
    const note=(o.videoRemovals||[]).map(r=>`<p class="inline-note">お客様の依頼は${esc(r.from)}本でしたが、${esc(r.to)}本に修正しました（${esc(jstTime(r.at))}・外した動画：${(r.videos||[]).map(v=>esc(v.title)).join('、')}）。</p>`).join('');
    if(orderStatus(o)!=='inquiry'||(o.quotes||[]).length||o.acceptedQuote||cancellationLocked(o)||(o.videos||[]).length<2)return note;
    return note+`<details class="remove-videos"><summary>動画の本数を直す（お客様が間違えて依頼した時）</summary><form data-form="remove-videos"><p class="hint">外したい動画にチェックを入れてください（1本は必ず残ります）。見積もりを出す前だけできます。外した動画は元に戻せません。足したい時は、お客様に新しく依頼してもらってください。</p><div class="bulk-list">${o.videos.map((v,i)=>`<label class="check"><input type="checkbox" name="removeVideo" value="${esc(v.id)}"><span>${i+1}. ${esc(v.title)}</span></label>`).join('')}</div><label class="pack-check"><input type="checkbox" name="confirmRemove" required> チェックした動画を、この依頼から外します（元に戻せません）。</label>${submit('チェックした動画を外す')}</form></details>`;
  }
  function consultationPanel(o){
    const repeat=repeatInfo(o),mix=`${requestCountTitle(o.videos)}（計${o.videos.length}本）`;
    const who=['会社名・お名前',customerDisplayName(o),admin()?'顧客ID: '+o.customerId:null],due=['希望する納品日',o.requestedDueDate||'未定'];
    if(!repeat)return `<section class="panel" id="case-information" tabindex="-1"><h2>ご相談の内容</h2><p class="preserve">${esc(o.brief)}</p>${dl([who,due,['対象動画',mix],['制作例への掲載',portfolioChoices[o.portfolioPermission?.choice]||'未回答']])}${repeatMarkControl(o)}${removeVideosControl(o)}</section>`;
    const previous=repeat.marked?null:state.orders.find(x=>x.id!==o.id&&receiptNumber(x.id)===repeat.receipt);
    const rows=[who,['今回の依頼',mix],...(repeat.marked?[]:[['今回の変更点',repeat.changes&&repeat.changes!=='変更なし'?repeat.changes:'なし（前回と同じ編集内容）']]),due,['前回の案件',repeat.marked?repeat.receipt:'受付番号 '+repeat.receipt]];
    return `<section class="panel repeat-panel" id="case-information" tabindex="-1"><p><span class="kind-chip repeat">追加発注</span></p><h2>追加発注の内容</h2>${repeat.marked?`<p class="preserve">${esc(o.brief)}</p>`:''}${dl(rows)}${previous?button('前回の案件を開く','open',false,`data-id="${esc(previous.id)}"`):''}${repeatMarkControl(o)}${removeVideosControl(o)}</section>`;
  }
  function hearingPanel(o) {
    const h=o.hearing||{},editable=o.status==='inquiry'&&!o.quotes.length;
    const rows=Object.entries(hearingLabels).map(([key,label])=>[label,hearingEnums[key]?(hearingEnums[key][h[key]]||'未定'):h[key]||'未記入']);
    const blank=new Set(['未記入','未定','未定・相談したい']),answered=rows.filter(r=>!blank.has(r[1])),unanswered=rows.filter(r=>blank.has(r[1]));
    return `<section class="panel"><h2>編集についてのご希望${repeatOfBrief(o.brief)?'（前回から引き継ぎ）':''}</h2>${answered.length?dl(answered):'<p class="hint">ご希望はまだ記入されていません。</p>'}${unanswered.length?`<details class="hearing-blank"><summary>未回答の項目（${unanswered.length}件）</summary>${dl(unanswered)}</details>`:''}${editable?`<details><summary>決まったこと・不足している回答を追加する</summary><form data-form="hearing"><p class="hint">お見積もり前の回答として保存します。送信済みの内容を確認してから更新してください。</p>${hearingFields(hearingDrafts.get(o.id)||h)}${submit('ヒアリング回答を更新する')}</form></details>`:'<p class="hint">お見積もり後の条件変更は、公式LINEでご相談ください。合意した内容をこの欄から上書きすることはありません。</p>'}</section>`;
  }
  async function loadOrder(id) {
    // Fetch the independent materials card in parallel. A missing integration
    // or failed materials read must never hide an otherwise readable order.
    void loadMaterials(id);void loadComms(id);
    const data=await api(`/api/orders/${encodeURIComponent(id)}`);state.order=data.order;state.view='detail';renderDetail();
  }
  function materialsIdentity() {return `${state.user?.role||''}:${state.user?.id||''}:${state.user?.customerId||''}`;}
  function checkedMaterials(data) {
    if(!data?.materials||!['unconfigured','identity_required','ready_to_prepare','ready','closed'].includes(data.materials.status))throw Error('素材提出先の応答を確認できません。');
    return data.materials;
  }
  function renderMaterialsCard() {
    const target=$('materials-card');
    if(target&&state.view==='detail'&&state.order)target.innerHTML=materialsPanel(state.order);
  }
  async function loadMaterials(id) {
    const generation=++materialsGeneration,identity=materialsIdentity();
    state.materials={orderId:id,loading:true,data:null,error:null};
    if(state.order?.id===id)renderMaterialsCard();
    try {
      const data=checkedMaterials(await api(`/api/orders/${encodeURIComponent(id)}/materials`,{signal:AbortSignal.timeout(10000)}));
      if(generation!==materialsGeneration||identity!==materialsIdentity())return;
      state.materials={orderId:id,loading:false,data,error:null};
    } catch(error) {
      if(generation!==materialsGeneration||identity!==materialsIdentity())return;
      state.materials={orderId:id,loading:false,data:null,error:'素材提出先を取得できませんでした。案件情報は引き続き確認できます。素材提出先を再取得してください。'};
    }
    if(state.order?.id===id)renderMaterialsCard();
  }
  function materialsFolderUrl(value) {
    const safe=safeUrl(value);
    if(!safe)return null;
    const url=new URL(safe);
    return url.hostname==='drive.google.com'&&/^\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)?url.href:null;
  }
  // Same rule as the published terms (取引条件「キャンセルと精算」), so the owner need not write it each time.
  const DEFAULT_CANCELLATION_BASIS='制作着手前のキャンセルは、全額返金します。着手後は、実施済みの作業内容に基づいて精算し、未実施分を返金します。';
  function materialsPanel(o) {
    const current=state.materials?.orderId===o.id?state.materials:null,m=current?.data;
    const title='<h2>素材の提出先</h2>';
    if(!current||current.loading)return `<section class="panel" aria-busy="true">${title}<p class="muted">素材提出先を確認しています。</p></section>`;
    if(current.error)return `<section class="panel">${title}<p class="inline-note danger-note" role="alert">${esc(current.error)}</p>${button('素材提出先を再取得','materials-refresh')}</section>`;
    const closed=m.status==='closed'||o.status==='completed'||cancellationLocked(o);
    const folderUrl=!closed&&m.status==='ready'?materialsFolderUrl(m.folderUrl):null;
    let content=folderUrl?`<a class="button primary" href="${esc(folderUrl)}" target="_blank" rel="noopener noreferrer">この依頼の素材フォルダを開く</a>${m.folderName?`<p class="folder-path">${esc(m.folderName)}</p>`:''}<p class="hint">このフォルダに素材をアップロードしてください。フォルダを開くだけでは提出完了になりません。アップロード後、動画ごとに素材の提出完了をご報告ください。</p>`:m.status==='ready'?`<p class="inline-note danger-note">素材フォルダのURLを確認できません。提出先を再取得してください。</p>${button('素材提出先を再取得','materials-refresh')}`:admin()?'<p>素材フォルダの共有準備が完了すると、提出先を案内できます。</p>':'<p>素材の提出先は個別にご案内します。案内をお待ちください。</p>';
    if(closed)content='<p>この案件の素材受付は終了、または停止しています。</p>';
    // Folders in the owner's Drive (クライアント様_素材 / お客様 / 今回の依頼): anyone with the link can add files.
    if(m.system==='request-folder') {
      // Agreed but no folder means Drive failed when the quote was accepted.
      const agreed=o.status==='accepted';
      if(!closed&&!folderUrl)content=admin()?(agreed?'<p class="inline-note danger-note">お客様は見積もりに同意済みですが、素材フォルダをまだ作れていません。下のボタンで作ってください。</p>':'<p class="muted">まだこの依頼の素材フォルダはありません。お客様が見積もりに同意すると自動で作ります。</p>'):(agreed?'<p>素材フォルダを準備しています。少し時間をおいて、このページを開き直してください。</p>':'<p>素材の提出先は、お見積もりにご同意いただくと、ここに表示されます。</p>');
      if(admin()&&folderUrl&&m.clientFolderName)content+=dl([['作った場所',`クライアント様_素材 / ${m.clientFolderName} / ${m.folderName||''}`]]);
      if(admin()&&!closed&&!folderUrl)content+=`<form data-form="materials-prepare"><p class="hint">会長のDriveの「クライアント様_素材」に、このお客様のフォルダ（初めてなら新しく作る）と、今回の依頼のフォルダを作ります。</p>${submit('今回の素材フォルダを作る')}</form>`;
      return `<section class="panel">${title}${content}</section>`;
    }
    if(admin()) {
      const canManage=!closed,locked=m.identityLocked!==false;
      if(m.verifiedEmail)content+=dl([['確認済みの共有先',m.verifiedEmail]]);
      if(m.identityVerification)content+=`<details><summary>共有先の本人確認記録（管理者のみ）</summary>${dl([['確認した連絡手段',({line:'LINE',email:'メール',other:'その他'})[m.identityVerification.channel]||m.identityVerification.channel],['確認日時',m.identityVerification.confirmedAt],['確認の根拠',m.identityVerification.evidence]])}</details>`;
      if(m.metadataPrivacyGuaranteed===false&&!closed)content+='<p class="inline-note">指定の親フォルダにアクセスできる人には、お客様のフォルダ名が見える場合があります。素材の閲覧権限は個別に確認します。</p>';
      if(m.status==='unconfigured')content+='<p class="muted">素材フォルダの連携設定は準備中です。受付や通常の案件操作は引き続き利用できます。</p>';
      if(canManage) {
        if(!locked)content+=`<details ${m.verifiedEmail?'':'open'}><summary>${m.verifiedEmail?'共有先の本人確認記録を更新':'Googleアカウントの本人確認を記録'}</summary><form data-form="materials-identity"><p class="hint">共有するGoogleアカウントをお客様本人に確認した後、その結果を記録してください。</p><div class="grid">${input('email','本人確認したGoogleアカウントのメールアドレス','email',m.verifiedEmail||'',true,'maxlength="254" autocomplete="off"')}<label class="field"><span>本人確認を行った連絡手段</span><select name="channel"><option value="line">LINE</option><option value="email">メール</option><option value="other">その他</option></select></label>${input('confirmedAt','本人確認を行った日時（日本時間）','datetime-local','',true,'step="1"')}${area('evidence','本人確認の根拠（管理者のみ）')}</div>${submit('共有先の本人確認記録を保存')}</form></details>`;
        else content+='<p class="hint">共有準備を開始済みのため、この画面では共有先メールアドレスを変更できません。</p>';
        if(m.status==='ready_to_prepare'&&m.verifiedEmail) {
          if(!o.customerName?.trim())content+='<p class="inline-note danger-note">会社名・お名前が未登録のため、フォルダを準備できません。名前を確認済みの案件から準備してください。</p>';
          else content+=`<form data-form="materials-prepare"><p class="hint">確認済みの共有先へ、このお客様のフォルダ内に、今回の依頼分の素材フォルダを準備します。</p>${submit('今回の素材フォルダを準備する')}</form>`;
        }
      }
    }
    return `<section class="panel">${title}${content}</section>`;
  }
  async function materialsMutation(action,payload) {
    const id=state.order.id,identity=materialsIdentity(),generation=++materialsGeneration;
    let response;
    try {response=checkedMaterials(await api(`/api/orders/${encodeURIComponent(id)}/materials/${action}`,{method:'POST',body:JSON.stringify(payload)}));}
    catch(error) {
      // A timed-out prepare may have started sharing. Re-read the server lock
      // before permitting another identity edit; never infer a successful upload.
      if(identity===materialsIdentity()&&state.order?.id===id)await loadMaterials(id);
      // The server answered with its reason (e.g. the Drive script lost its permission): show it as is.
      if(error.unknown&&!error.code)throw Error('操作結果の応答を確認できませんでした。素材提出先の最新状態を確認してからお進みください。');
      throw error;
    }
    if(generation!==materialsGeneration||identity!==materialsIdentity()||state.order?.id!==id)return;
    state.materials={orderId:id,loading:false,data:response,error:null};renderMaterialsCard();
    notice(action==='verify-identity'?'共有先の本人確認記録を保存しました。':response.status==='ready'&&materialsFolderUrl(response.folderUrl)?'素材フォルダの共有設定を確認しました。提出先を利用できます。':'素材フォルダの状態を更新しました。表示内容をご確認ください。');
  }
  // ---- 回数券パック（ショート動画の前払い。入金確認後に管理者が台帳で登録し、残りは見積もりから数えます） ----
  const PACK_BASE_YEN=4000,PACK_PLANS=[[5,19500],[10,38000],[20,72000]];
  // トライアルは最初の1本の基本料金が1,000円（税込・2026-11-30 会長）。サーバー（domain.cjs の TRIAL_PRICE_YEN）と同じ値。
  const TRIAL_PRICE_YEN=1000;
  const jpDate=d=>{const [y,m,day]=String(d||'').split('-').map(Number);return y?`${y}年${m}月${day}日`:'';};
  // Why a 0-yen quote costs nothing (matches the server's wording).
  // The 2 minutes are the length of the finished video (完成尺), never the length of the material the customer sends.
  const PACK_NOTE_SHORT='1本で、完成尺2分までのショート動画を1本編集できます（素材の長さではなく、完成した動画の長さです）。';
  const PACK_NOTE='回数券1本でお支払いできるのは、完成した動画の長さ（完成尺）が2分までの基本料金です。素材の長さではありません。完成尺が2分を超えた分と、追加料金は通常料金でのご請求です。';
  // 無料だった時のトライアル（基本料金が全額割引）の見積もりは、これまでどおり「無料トライアル」と呼ぶ。
  function trialName(line){return line&&line.discountYen>=line.baseYen?'無料トライアル':'トライアル';}
  function waiverText(q){const ls=q?.lines||[],t=ls.some(l=>l.trial),p=ls.some(l=>l.pack);return t&&p?'無料トライアル・回数券パック':t?'無料トライアル':p?'回数券パック':'合計0円';}
  // Customer list header: the balance and the nearest expiry; nothing when the customer has no pack.
  function packStatusHtml(s){
    if(!s||!(s.packs||[]).length)return '';
    const head=s.remaining>0&&s.nextExpiresOn?`回数券パック 残り<strong>${esc(s.remaining)}本</strong>・有効期限 ${esc(jpDate(s.nextExpiresOn))}`:'回数券パック 残り<strong>0本</strong>';
    const warn=s.remaining>0&&s.expiringSoon?`<br>有効期限まであと${esc(s.daysLeft)}日です。期限を過ぎると、残りの本数は使えなくなります。`:'';
    return head+(s.remaining>0?`<br>${esc(PACK_NOTE_SHORT)}`:'')+warn+(s.lapsed?`<br>失効${esc(s.lapsed)}本（有効期限を過ぎた分）`:'');
  }
  function paintPackStatus(){const box=$('pack-status'),html=packStatusHtml(state.packs);if(!box)return;box.innerHTML=html;box.setAttribute('class','pack-status'+(state.packs?.expiringSoon&&state.packs.remaining>0?' warn':''));box.hidden=!html;}
  async function loadPackStatus(){try{state.packs=(await api('/api/packs')).packs;paintPackStatus();}catch{}}
  // Administrators: each pack, the balance and where the units went.
  function packPanel(s,available){
    if(!s||!(s.packs||[]).length)return '<p class="hint">このお客様の回数券パックは登録されていません。</p>';
    const rows=s.packs.map(p=>`<li>${esc(p.size)}本（${money(p.priceYen)}）・入金日 ${esc(p.paidDate)}・有効期限 ${esc(jpDate(p.expiresOn))}${p.extensions?`（${esc(p.extensions)}か月延長済み）`:''}・使用 ${esc(p.used)}本・${p.expired?`失効 ${esc(p.lapsed)}本`:`残り ${esc(p.remaining)}本`}${p.evidence?`<br><span class="hint">入金の確認：${esc(p.evidence)}</span>`:''}</li>`).join('');
    const history=s.history?.length?`<details><summary>使用履歴（${s.history.length}本）</summary><ul class="pack-list">${s.history.map(h=>`<li>${esc(h.date)} 受付番号 ${esc(receiptNumber(h.orderId))}</li>`).join('')}</ul></details>`:'';
    return `<div class="pack-panel"><p><strong>回数券パック</strong> 残り ${esc(s.remaining)}本${s.nextExpiresOn?`・次の有効期限 ${esc(jpDate(s.nextExpiresOn))}`:''}${s.lapsed?`・失効 ${esc(s.lapsed)}本`:''}${available!==undefined?`・この依頼で使えるのは ${esc(available)}本`:''}</p><ul class="pack-list">${rows}</ul>${history}</div>`;
  }
  // Per short video in the quote form. The count is what this order may still use (its own lines are not counted against it).
  function packCheck(o,v,l){
    if(v.type!=='short'||!o.packs?.packs?.length)return '';
    const available=o.packs.availableForOrder||0,checked=Boolean(l?.pack);
    return `<label class="pack-check"><input type="checkbox" name="pack" value="1"${checked?' checked':''}${!available&&!checked?' disabled':''}> 回数券パックで支払う（残り${esc(available)}本）</label><p class="hint">${esc(PACK_NOTE)}</p>`;
  }
  function packRegisterForm(c){
    return `<form data-form="pack-register" data-customer="${esc(c.customerId)}"><h3>回数券パックを登録</h3><p class="hint">公式LINEでのご購入後、入金を確認してから登録します。金額は本数で決まります。有効期限は入金日から3か月後の同じ日（その日が無い月は月末）までです。${esc(PACK_NOTE)}</p><div class="grid"><label class="field"><span>本数</span><select name="size">${PACK_PLANS.map(([n,y])=>`<option value="${n}">${n}本（${money(y)}）</option>`).join('')}</select></label>${input('paidDate','実際の入金日','date','',true)}${input('evidence','入金の確認内容（摘要・振込名義など）','text','',true,'maxlength="500"')}</div>${submit('入金を確認して登録する')}</form>`;
  }
  // Extensions: the customer's first pack only, one month counted from the payment date (3 + 1 months), once only.
  function packExtendForm(c){
    const s=c.packs;if(!s?.packs?.length)return '';
    const first=[...s.packs].sort((a,b)=>a.paidDate.localeCompare(b.paidDate)||String(a.registeredAt||'').localeCompare(String(b.registeredAt||''))||a.id.localeCompare(b.id))[0];
    const n=Number(first.extensions||0);
    if(n>=1)return '<p class="hint">延長は1回までです（これ以上は延長できません）。</p>';
    return `<form data-form="pack-extend" data-customer="${esc(c.customerId)}" data-pack="${esc(first.id)}" data-extensions="${esc(n)}"><label class="pack-check"><input type="checkbox" name="confirmExtend" required> 初回購入のパック（${esc(first.size)}本・入金日 ${esc(first.paidDate)}）を、あと1か月延長します（今は${n?`${esc(n)}回延長済み`:'未延長'}・延長後は入金日から${esc(4+n)}か月後まで）。取り消せません。</label>${submit('最初のパックを1か月延長する')}</form>`;
  }
  // 振込先：見積もりの振込案内が無ければ、請求書と同じ振込先（サーバーの設定）を出す。保存された見積もりは変えない（2026-11-16 会長）。
  function paymentText(q){return q?.paymentInstructions||state.config?.bankText||'振込先と手数料は個別にご案内します。';}
  // 納期を決めずに出す見積もり（2026-11-16 会長：素材が週に2〜3本ずつ届くお客様は、届いた時に動画ごとにLINEで納期を決める）。
  const NO_DUE_TEXT='納期は素材が届いてから、LINEで相談して決めます',NO_MATERIALS_DUE_TEXT='期限なし（素材が届きしだい、納期をご相談します）';
  function quoteSummary(q,o) {
    return `<h2>見積もり 第${q.version}版</h2><p class="amount">${money(q.totalYen)} <small>税込・${q.lines.length}本合計</small></p>${q.lines.map(line=>`<details open><summary>${esc(o.videos.find(v=>v.id===line.videoId)?.title||line.videoId)} · ${money(line.totalYen)}${line.trial?' · '+trialName(line):line.pack?' · 回数券パック':''}</summary>${dl([['完成尺',durationText(o.videos.find(v=>v.id===line.videoId)?.type,line.durationSeconds)],['今回の編集範囲',line.scope],['対象外の作業',line.excludedScope],['基本料金',money(line.baseYen)],['追加料金',money(line.extraYen)],...(line.extraYen?[['追加の理由',line.extraReason]]:[]),...(line.trial?[[trialName(line),`−${money(line.discountYen)}（${line.discountYen>=line.baseYen?'最初の1本は基本料金が無料です':'最初の1本はトライアル価格（基本料金が1,000円）です'}）`]]:line.pack?[['回数券パック',`−${money(line.discountYen)}（完成尺2分までの基本料金を、回数券パック1本でお支払い済み）`]]:line.discountYen?[['割引',`−${money(line.discountYen)}（${line.discountReason}）`]]:[]),['納品日',line.dueDate||NO_DUE_TEXT],['素材提出期限',line.materialsDueDate||NO_MATERIALS_DUE_TEXT]])}</details>`).join('')}${q.totalYen===0?`${dl([['お支払い',`ありません（${waiverText(q)}）`],['キャンセル・精算基準',q.cancellationBasis]])}`:dl([['支払期日',q.paymentDueDate],['振込先・お支払いのご案内',paymentText(q)],['キャンセル・精算基準',q.cancellationBasis]])}${q.lines.some(line=>o.videos.find(v=>v.id===line.videoId)?.type==='short')?`<p class="hint">${esc(SHORT_OVERAGE_NOTE)}</p>`:''}<p class="hint">お客様都合の無料修正は2回まで。制作側の不備は回数に含めません。</p>`;
  }
  // Rate shown when revising: the discount of the first discounted line over its pre-discount amount.
  function quoteDiscountPercent(q){const l=q?.lines?.find(line=>line.discountYen&&!line.trial&&!line.pack);return l?Math.round(100*l.discountYen/(l.baseYen+l.extraYen)):0;}
  function quoteDiscountYen(amount,percent){return Math.round(amount*percent/100);}
  // One video of the customer's first use can be the free trial (its base price is waived; the server checks other orders).
  function trialPicker(o,q) {
    const used=o.trial?.usedByOrderId,current=q?.lines?.find(l=>l.trial)?.videoId||'';
    if(used)return `<p class="inline-note">このお客様はトライアルを使用済みです（受付番号 ${esc(receiptNumber(used))}）。</p><input type="hidden" name="trialVideo" value="">`;
    // A repeat customer (other orders here, or marked as an additional order from before the app) is not a first-time customer.
    const others=o.trial?.otherOrders||0,repeat=Boolean(o.repeatOrder||repeatOfBrief(o.brief));
    const note=others||repeat?`<p class="inline-note danger-note">このお客様は${others?`ほかに注文があります（${others}件）`:'以前からのお客様（追加発注）です'}。トライアルは初めてのお客様の最初の1本だけです。</p>`:'<p class="hint">このお客様はまだトライアルを使っていません。初めてのご依頼なら、最初の1本を選んでください。</p>';
    return `<div class="grid"><label>トライアルにする動画（基本料金を1,000円にします・1人1本）<select name="trialVideo"><option value="">しない</option>${o.videos.map((v,i)=>`<option value="${esc(v.id)}"${v.id===current?' selected':''}>${i+1}. ${esc(v.title)}</option>`).join('')}</select></label></div>${note}`;
  }
  // 公開の「まとめて依頼の割引」（2026-11-15 会長）：1回のご依頼の本数（種類を問わず合計）で決まる。31本以上は未定なので自動では入れない。
  const VOLUME_PRICING={tiers:[{min:10,max:15,percent:5},{min:16,max:20,percent:10},{min:21,max:30,percent:15}],reason:'まとめて依頼の割引'};
  const tierLabel=p=>p.tiers.map(t=>`${t.min}〜${t.max}本${t.percent}%`).join('・');
  const VOLUME_NOTE=`1回に10本以上まとめてご依頼いただくと、本数に応じて割引します（${tierLabel(VOLUME_PRICING)}オフ）。`;
  // The pre-filled rate is the higher of the customer's ledger rule and the public volume discount (a tie keeps the ledger reason).
  const agreedTier=o=>{const n=o.videos.length,own=pricingTier(o.customerPricing,n),pub=pricingTier(VOLUME_PRICING,n);if(own&&(!pub||own.percent>=pub.percent))return {...own,reason:o.customerPricing.reason,ledger:true};return pub?{...pub,reason:VOLUME_PRICING.reason,ledger:false}:null;};
  const agreedReason=o=>{const t=agreedTier(o);return `${t.reason}（${t.min}〜${t.max}本${t.percent}%）`;};
  function agreedHint(o){
    const t=agreedTier(o),n=o.videos.length;
    const now=t?.percent?`今回の${n}本は${t.percent}%（${t.ledger?'台帳の決まり':'まとめて依頼の割引'}）です。${o.customerPricing?'台帳と公開の割引の高い方を入れています。':''}`:n>30?`今回の${n}本は31本以上なので、自動では入れていません（0%）。`:`今回の${n}本は割引の範囲外なので、割引なし（0%）です。`;
    return `<p class="hint">${o.customerPricing?`台帳の割引の決まり：${esc(pricingText(o.customerPricing))}（${esc(o.customerPricing.reason)}）。`:''}まとめて依頼の割引（公開）：${tierLabel(VOLUME_PRICING)}。${now}</p>`;
  }
  function trialStartPanel(o) {
    if (o.videos.length !== 1 || o.videos[0].type !== 'short' || !o.trial || o.trial.usedByOrderId) return '';
    return `<section class="panel"><h3>トライアル（1,000円・税込）</h3><p class="hint">基本料金1,000円のトライアルの見積もりを、このボタンでそのまま作ってお客様に送ります。お客様の同意とお振込みの確認のあと、素材フォルダの作成と素材提出のご案内が進みます。完成尺と納品日は、素材が届いてから見積もりの改訂で決められます。</p><form data-form="start-trial">${submit('トライアル（1,000円）の見積もりを送る')}</form></section>`;
  }
  // 全動画共通の欄（2026-11-16 会長）：13本でも動画ごとに65欄を埋めずに済むよう、編集範囲・含まない作業・日付は1回だけ入れる。
  // 動画ごとの欄は「動画ごとに変える（任意）」に畳み、入れた欄だけが共通の値を上書きする。送る見積もりの中身（1本ずつの行）は今までどおり。
  // ショートの完成尺は空欄なら120秒（2分までの基本料金と同じ・料金は変わらない）。オープニング・エンディングも120秒（固定料金）。長尺は動画ごとに必須（仮の値で安く見積もらないため）。
  const SHORT_DEFAULT_SECONDS=120;
  const SHORT_OVERAGE_NOTE='完成尺が2分を超えた場合は、超えた1分ごとに1,000円を納品時に追加でご請求します。';
  // お客様に見せる完成尺：120秒のショートは「ちょうど120秒」の約束に読めないよう「2分まで」と出す。
  // オープニング・エンディングは固定料金なので秒数を出さない（尺で料金が変わらない）。
  function durationText(type,seconds){return type==='opening'||type==='ending'?'尺による料金の変動なし':type==='short'&&Number(seconds)===SHORT_DEFAULT_SECONDS?'2分まで':`${seconds}秒`;}
  const looseInput=(name,label,type,value='',extra='')=>`<label class="field"><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  // The value most lines share (ties keep the first seen); '' when none.
  function commonOf(lines,key){const counts=new Map();for(const l of lines||[]){const v=l?.[key];if(v)counts.set(v,(counts.get(v)||0)+1);}let best='',n=0;for(const [v,c] of counts)if(c>n){best=v;n=c;}return best;}
  // 追加発注：前回の案件の見積もりから読んだ共通の編集範囲（受付番号ごと・読み取りだけ）。
  const quotePrefills=new Map();
  function quoteDefaults(o,q){
    const lines=q?.lines||[],prev=!q?quotePrefills.get(o.id)?.data:null;
    return {scope:commonOf(lines,'scope')||prev?.scope||'',excludedScope:commonOf(lines,'excludedScope')||prev?.excludedScope||'',dueDate:commonOf(lines,'dueDate')||o.requestedDueDate||'',materialsDueDate:commonOf(lines,'materialsDueDate'),source:prev?.source||''};
  }
  // 動画ごとの完成尺の欄に最初から入れる値。ショートは最初の見積もりでは空欄（120秒＝2分まで）。改訂では前の版で120秒以外にした動画だけ入れる。
  function quoteDurationPrefill(v,l){
    if(v.type==='short')return l&&l.durationSeconds!==SHORT_DEFAULT_SECONDS?l.durationSeconds:'';
    return (l?l.durationSeconds:v.durationSeconds)??'';
  }
  function quoteVideoFields(o,v,i,l,d){
    const own=key=>l?.[key]&&l[key]!==d[key]?l[key]:'';
    const duration=v.type==='long'?input('durationSeconds','確定する完成尺（秒・長尺は動画ごとに必須）','number',quoteDurationPrefill(v,l),true,'min="1" step="1"'):looseInput('durationSeconds',v.type==='short'?'確定する完成尺（秒・空欄なら2分まで＝120秒で計算）':'確定する完成尺（秒・空欄なら120秒・料金は固定）','number',quoteDurationPrefill(v,l),'min="1" step="1"');
    return `<fieldset data-quote-video="${esc(v.id)}" data-type="${v.type}" data-label="${esc(`${i+1}. ${v.title}`)}"><legend>${i+1}. ${esc(v.title)} · ${esc(videoTypeLabel(v.type))}</legend><div class="grid">${duration}${looseInput('extraYen','内容による追加料金（税込円・なければ0）','number',l?.extraYen??0,'min="0" step="1"')}${area('scope','今回行う編集（この動画だけ変える時）',own('scope'),false)}${area('excludedScope','今回の料金に含まない作業（この動画だけ変える時）',own('excludedScope'),false)}${area('extraReason','追加料金の理由（追加がある場合は必須）',l?.extraReason||'',false)}${looseInput('dueDate','納品日（この動画だけ変える時）','date',own('dueDate'))}${looseInput('materialsDueDate','素材提出期限（この動画だけ変える時）','date',own('materialsDueDate'))}</div>${packCheck(o,v,l)}<div class="price-preview" data-price></div></fieldset>`;
  }
  function quoteEditor(o) {
    const q=latest(o.quotes),d=quoteDefaults(o,q),lineOf=v=>q?.lines.find(line=>line.videoId===v.id);
    const items=o.videos.map((v,i)=>({v,i,l:lineOf(v)})),long=items.filter(x=>x.v.type==='long'),rest=items.filter(x=>x.v.type!=='long');
    // Opened only when a video already differs from the common values (a revised quote) or has its own duration.
    // Also opened when the customer has prepaid pack units, so the 回数券 tick per short stays in sight.
    const differs=rest.some(({v,l})=>l&&(quoteDurationPrefill(v,l)!==''&&v.type==='short'||l.extraYen||l.pack||['scope','excludedScope','dueDate','materialsDueDate'].some(k=>l[k]!==d[k])))||(o.packs?.availableForOrder>0&&rest.some(x=>x.v.type==='short'));
    const common=`<fieldset class="quote-common"><legend>全動画共通（${o.videos.length}本すべてに入ります）</legend><div class="grid">${area('commonScope','今回行う編集（全動画共通）',d.scope,false)}${area('commonExcludedScope','今回の料金に含まない作業（全動画共通）',d.excludedScope,false)}${looseInput('commonDueDate','納品日（全動画共通・任意）','date',d.dueDate)}${looseInput('commonMaterialsDueDate','素材提出期限（全動画共通・任意）','date',d.materialsDueDate)}</div><p class="hint">納品日を空にすると、お客様には「${esc(NO_DUE_TEXT)}」と出ます。素材が届いたら、動画ごとに「納品日を入れる／変える」で入れてください。</p><p class="hint" data-quote-prefill>${d.source?esc(d.source):''}</p>${rest.some(x=>x.v.type==='short')?`<p class="hint">ショート動画の完成尺は、動画ごとに入れなければ「2分まで」（120秒・基本料金4,000円）で見積もります。${esc(SHORT_OVERAGE_NOTE)}</p>`:''}</fieldset>`;
    const longBlock=long.length?`<h3>長尺動画（完成尺は動画ごとに入れてください）</h3>${long.map(({v,i,l})=>quoteVideoFields(o,v,i,l,d)).join('')}`:'';
    const restBlock=rest.length?`<details class="quote-per-video"${differs?' open':''}><summary>動画ごとに変える（任意）</summary><p class="hint">入れた欄だけ、その動画で全動画共通の内容を上書きします。空欄の欄は全動画共通の内容を使います。</p>${rest.map(({v,i,l})=>quoteVideoFields(o,v,i,l,d)).join('')}</details>`:'';
    return `<details class="panel" ${!q?'open':''}><summary>${q?'見積もりを改訂する':'見積もりを作成する'}</summary><form data-form="quote"><p class="hint">全動画の編集範囲と具体的な日付を確定して提示します。祝日は自動計算しません。</p><p class="hint">合計が0円（回数券パックだけ）の場合は、提示と同時にご依頼が確定します。お客様への見積もりの同意操作は不要で、素材提出の案内が届き、素材フォルダも作られます。</p>${common}${longBlock}${restBlock}${o.packs?.packs?.length?packPanel(o.packs,o.packs.availableForOrder):''}${trialPicker(o,q)}<div class="grid">${input('discountPercent','割引率（％・割引がなければ0）','number',q?quoteDiscountPercent(q):(agreedTier(o)?.percent||0),true,'min="0" max="100" step="1"')}${input('discountReason','割引の理由（割引がある場合は必須・例：横井様の11〜16本10%オフ）','text',q?(q.lines?.find(l=>l.discountYen&&!l.trial&&!l.pack)?.discountReason||''):agreedTier(o)?.percent?agreedReason(o):'',false,'maxlength="200"')}</div>${agreedHint(o)}<div class="grid">${input('paymentDueDate','支払期日','date',q?.paymentDueDate||'')}${area('paymentInstructions','振込先・手数料などのお支払い案内（任意・4,000文字以内）',q?.paymentInstructions||'',false).replace('maxlength="10000"','maxlength="4000"')}${area('cancellationBasis','事前に提示するキャンセル・精算基準（取引条件の決まりを入れています・変える時だけ書き換え）',q?.cancellationBasis||DEFAULT_CANCELLATION_BASIS)}</div><p id="quote-total" class="amount"></p>${submit(q?'新しい版として見積もりを提示':'見積もりを提示する')}</form></details>`;
  }
  // One quote line from a row: the row's own field wins, an empty one takes the common value.
  function quoteLineDuration(row){
    const raw=String(row.querySelector('[name=durationSeconds]')?.value??'').trim(),label=row.dataset.label?`「${row.dataset.label}」の`:'';
    if(!raw){if(row.dataset.type==='long')throw Error(`${label}完成尺（秒）を入れてください。長尺動画は動画ごとに必須です。`);return SHORT_DEFAULT_SECONDS;}
    const seconds=Number(raw);if(!Number.isSafeInteger(seconds)||seconds<1)throw Error(`${label}完成尺は1以上の整数（秒）で入れてください。`);
    return seconds;
  }
  function quoteLineValues(row,common){
    const own=name=>String(row.querySelector(`[name=${name}]`)?.value??'').trim(),label=row.dataset.label?`（${row.dataset.label}）`:'';
    const v={durationSeconds:quoteLineDuration(row),scope:own('scope')||common.scope,excludedScope:own('excludedScope')||common.excludedScope,dueDate:own('dueDate')||common.dueDate,materialsDueDate:own('materialsDueDate')||common.materialsDueDate};
    const missing=[['scope','「今回行う編集」'],['excludedScope','「今回の料金に含まない作業」']].find(([k])=>!v[k]);
    if(missing)throw Error(`全動画共通の${missing[1]}を入れてください。${label}動画ごとに変える場合は、その動画の欄に入れてください。`);
    // 納品日・素材提出期限は任意（空なら「素材が届いてから、LINEで納期を決める」）。両方ある時だけ順番を確かめる。
    if(v.dueDate&&v.materialsDueDate&&v.materialsDueDate>v.dueDate)throw Error(`素材提出期限は納品日以前を指定してください。${label}`);
    return v;
  }
  // 追加発注の見積もり：前回の案件の見積もり（確定した版、なければ最新の版）の編集範囲を、全動画共通の欄が空の時だけ入れる。
  // 管理者だけ・読み取りのみ（一覧の検索と案件の取得）。前回の見積もりが無ければ前回の「希望する編集」を、それも無ければ空欄のまま。
  async function prefillQuoteFromPrevious(o){
    if(!admin()||!o||latest(o.quotes))return null;
    const ref=o.repeatOrder?.reference,receipt=repeatOfBrief(o.brief)?.receipt||(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(ref||'')?ref:null);
    if(!receipt)return null;
    // Last fallback: this order's own 「希望する編集」, which an additional order from the customer's screen carries over from the previous order.
    const own=String(o.hearing?.requestedEditing||'').trim(),inherited=repeatOfBrief(o.brief)&&own?{scope:own,excludedScope:'',source:`前回の案件（受付番号 ${receipt}）の見積もりを読めなかったため、前回から引き継いだ「希望する編集」を入れています。必要なら書き換えてください。`}:null;
    if(!quotePrefills.has(o.id))quotePrefills.set(o.id,{promise:(async()=>{
      const match=list=>(list||[]).find(x=>x.id!==o.id&&receiptNumber(x.id)===receipt)?.id;
      const id=match(state.orders)||match((await api('/api/orders?limit=25&status=all&query='+encodeURIComponent(receipt)))?.orders);
      if(!id)return inherited;
      const prev=(await api('/api/orders/'+encodeURIComponent(id)))?.order;if(!prev)return inherited;
      const pq=prev.quotes?.find(x=>x.version===prev.acceptedQuote?.quoteVersion)||latest(prev.quotes),typeOf=l=>prev.videos?.find(v=>v.id===l.videoId)?.type;
      const types=o.videos.map(v=>v.type),main=commonOf(types.map(t=>({t})),'t'),lines=pq?.lines||[],same=lines.filter(l=>typeOf(l)===main),use=same.length?same:lines;
      const scope=commonOf(use,'scope'),excludedScope=commonOf(use,'excludedScope');
      if(scope||excludedScope)return {scope,excludedScope,source:`前回の案件（受付番号 ${receipt}）の見積もり第${pq.version}版から、編集範囲を入れています。必要なら書き換えてください。`};
      const wish=String(prev.hearing?.requestedEditing||'').trim();
      return wish?{scope:wish,excludedScope:'',source:`前回の案件（受付番号 ${receipt}）には見積もりが無いため、前回の「希望する編集」を入れています。必要なら書き換えてください。`}:inherited;
    })().catch(()=>inherited)});
    const entry=quotePrefills.get(o.id),data=await entry.promise;entry.data=data;
    if(!data||state.order?.id!==o.id||latest(state.order.quotes))return data;
    const form=document.querySelector?.('form[data-form="quote"]');
    if(form){[['commonScope',data.scope],['commonExcludedScope',data.excludedScope]].forEach(([name,value])=>{const el=form.querySelector(`[name=${name}]`);if(el&&value&&!String(el.value||'').trim())el.value=value;});const hint=form.querySelector('[data-quote-prefill]');if(hint)hint.textContent=data.source;}
    return data;
  }
  // Card payments (Stripe Checkout). Shown only when the server says card payment is available.
  const cardBrands='Visa・Mastercard・JCB・American Express・Diners Club・Discover';
  const cardStatusLabels={open:'決済画面を表示中（未払い）',paid:'支払い済み',expired:'期限切れ（未払い）',mismatch:'要確認（金額・内容が見積もりと一致しません）'};
  const cardTime=iso=>iso?new Date(iso).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
  function cardResultText(status){
    if(status==='paid')return admin()?'カード決済の支払いを確認しました（入金確認に記録済み）。':'クレジットカードでのお支払いを確認しました。ありがとうございます。';
    if(status==='mismatch')return admin()?'カード決済の内容が見積もりと一致しません。Stripeのダッシュボードで確かめてください。':'お支払いの内容を確認しています。管理者からご連絡します。';
    if(status==='expired')return admin()?'この決済画面は期限切れです（未払い）。':'カード決済の画面の期限が切れました。もう一度「クレジットカードで支払う」からお進みください。';
    return admin()?'まだ支払われていません。':'お支払いの確認に少し時間がかかっています。数分後に「最新情報に更新」でご確認ください。';
  }
  // Back from Stripe Checkout (success_url / cancel_url). The server reads the page back from Stripe; this
  // screen only names which page it was. The query is removed so a reload does not repeat it.
  async function cardReturn(){
    if(embedded||admin()||!globalThis.location?.search)return;
    const params=new URLSearchParams(globalThis.location.search),kind=params.get('card'),orderId=params.get('order')||'',sessionId=params.get('session_id')||'';
    if(!['done','cancel'].includes(kind)||!/^[A-Za-z0-9_-]{1,100}$/.test(orderId))return;
    try{globalThis.history?.replaceState(null,'',globalThis.location.pathname+(globalThis.location.hash||''));}catch{}
    try{
      if(kind==='cancel'){await loadOrder(orderId);heading();notice('カードでのお支払いは完了していません。もう一度お試しいただくか、銀行振込をご利用ください。',false,orderId);return;}
      if(!/^cs_(?:test|live)_[A-Za-z0-9]{1,250}$/.test(sessionId)){await loadOrder(orderId);heading();return;}
      const data=await api(`/api/orders/${encodeURIComponent(orderId)}/card-confirm`,{method:'POST',body:JSON.stringify({sessionId})});
      await loadOrder(orderId);heading();notice(cardResultText(data.status),false,orderId);
    }catch(error){notice(`${cardResultText('open')}\n${errorText(error)}`,true,orderId);}
  }
  function cardOption(o,q){
    if(admin()||state.config?.cardPaymentAvailable!==true||!(q?.totalYen>=1)||reported(o.payment))return '';
    return `<div class="card-payment"><h3>クレジットカードで支払う</h3><p>${money(q.totalYen)}（税込）をカードでお支払いいただけます。</p><p class="hint">対応ブランド：${esc(cardBrands)}</p><p class="inline-note">カードでお支払いの場合、振込の報告は不要です。</p>${button('クレジットカードで支払う','card-checkout',true)}</div><h3>銀行振込で支払う</h3>`;
  }
  function cardRecords(o){
    const list=Array.isArray(o.cardPayments)?o.cardPayments:[];
    if(!admin()||!list.length)return '';
    const settledBy=o.payment.verified?.card?.sessionId||null;
    const unrecorded=list.filter(c=>['paid','mismatch'].includes(c.status)&&c.sessionId!==settledBy);
    return `<h3>カード決済の記録</h3>${unrecorded.length?`<p class="inline-note danger-note">${o.payment.verified?'この案件は別の方法でも入金確認済みです。二重のお支払いの可能性があります。':'カードで支払われましたが、案件の入金確認に記録されていません。'}Stripeのダッシュボードで決済を確かめ、必要なら返金してください。</p>`:''}${list.map(c=>`<div class="card-record">${dl([['状態',cardStatusLabels[c.status]||c.status],['金額',`${money(c.amountYen)}（見積もり第${c.quoteVersion}版）`],['決済画面の作成',cardTime(c.createdAt)],...(c.paidAt?[['支払い',cardTime(c.paidAt)]]:[]),['Stripeの決済ID',c.paymentIntent||'—'],['決済画面のID',c.sessionId],...(c.livemode===false?[['モード','テスト']]:[])])}${c.status==='open'&&state.config?.cardPaymentAvailable===true?button('Stripeで支払い状況を確かめる','card-refresh',false,`data-session="${esc(c.sessionId)}"`):''}</div>`).join('')}<p class="hint">返金はStripeのダッシュボードで行い、キャンセルの精算に記録してください。</p>`;
  }
  function paymentPanel(o,q) {
    if(!o.acceptedQuote)return '';
    const verified=o.payment.verified,locked=cancellationLocked(o);
    if(verified?.waived)return `<section class="panel" id="payment-panel" tabindex="-1"><h2>お支払い</h2><p>${esc(waiverText(q))}のため、お支払いはありません。</p></section>`;
    if(verified?.method==='card')return `<section class="panel" id="payment-panel" tabindex="-1"><h2>お支払い</h2>${dl([['見積もりの確認',`第${q.version}版を確認済み`],['お支払い方法','クレジットカード'],['お支払いの確認','確認済み'],['金額',money(verified.amountYen)],['お支払い日',verified.receivedDate],...(admin()&&verified.evidence?[['確認の根拠',verified.evidence]]:[])])}${verified.late&&!locked?'<p class="inline-note danger-note">支払期日後の入金です。制作開始前に納品日の再確認が必要です。</p>':''}${cardRecords(o)}</section>`;
    return `<section class="panel" id="payment-panel" tabindex="-1"><h2>お支払い</h2>${!locked&&!verified?cardOption(o,q):''}${dl([['見積もりの確認',`第${q.version}版を確認済み`],['振込先・お支払いのご案内',paymentText(q)],['振込の報告',reported(o.payment)?'報告済み':'未報告'],['実入金の確認',verified?'確認済み':'未確認'],...(verified?[['入金額',money(verified.amountYen)],['入金日',verified.receivedDate]]:[])])}${verified?.late&&!locked?'<p class="inline-note danger-note">支払期日後の入金です。制作開始前に納品日の再確認が必要です。</p>':''}${!locked&&!verified&&!admin()?`<p class="hint">ご案内した振込先へお振り込み後にご報告ください。入金の確認は制作側で行います。</p><p class="inline-note">お振込みの際は、振込名義の前に受付番号の末尾4文字「<strong>${esc(transferCode(o.id))}</strong>」を入れてください（例：${esc(transferCode(o.id))} ヤマダタロウ）。確認が早くなります。</p>${!reported(o.payment)?button('振込を報告する','command',true,'data-command="report_payment"'):''}`:''}${!locked&&!verified&&admin()?`<form data-form="payment"><h3>実入金を照合</h3><div class="grid">${input('amountYen','実際の入金額（税込円）','number','',true,'min="1" step="1"')}${input('receivedDate','入金日','date')}${area('evidence','照合した入金の根拠（管理者のみ）')}</div>${submit('入金の照合結果を記録')}</form>`:''}${cardRecords(o)}</section>`;
  }
  function videoProgress(v){
    if(v.status==='completed')return '確認完了';
    if(v.status==='delivered')return '納品確認待ち';
    if(['editing','revising','revision_requested'].includes(v.status))return labels[v.status];
    return v.materials?.verified?'素材確認済み':reported(v.materials)?'素材確認待ち':'素材未提出';
  }
  function nextActionMarkup(o){
    const text=nextAction(o),parts=text==='納品された動画をご確認ください'?['納品された動画を','ご確認ください']:text==='動画ごとの素材提出をご確認ください'?['動画ごとの素材提出を','ご確認ください']:null;
    return parts?parts.map(part=>`<span class="next-phrase">${esc(part)}</span>`).join(''):esc(text);
  }
  function progressIcon(kind){const paths={check:'<path d="m6 12 4 4 8-9"/>',gear:'<path d="M9 3h6l1 4 4 2v6l-4 2-1 4H9l-1-4-4-2V9l4-2z"/><circle cx="12" cy="12" r="3"/>',document:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7"/>'};return `<svg class="progress-icon ${kind}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${paths[kind]}</svg>`;}
  function customerWorkspace(o){
    const videos=o.videos||[],unsubmitted=videos.filter(v=>!v.materials?.verified&&!reported(v.materials)&&v.status==='awaiting'),submitted=videos.filter(v=>v.materials?.verified||reported(v.materials)).length;
    const delivered=videos.filter(v=>v.status==='delivered'),working=videos.filter(v=>['editing','revising'].includes(v.status));
    const paid=Boolean(o.acceptedQuote&&o.payment?.verified),locked=cancellationLocked(o)||o.status==='completed';
    const extraTarget=videos.find(v=>revisionQuoteCurrent(v)&&(!v.activeRevision?.extra?.accepted||!v.activeRevision?.extra?.payment?.verified));
    const target=paid&&!locked?(extraTarget||delivered[0]):null,nextTarget=target?'video-'+target.id:!locked&&o.acceptedQuote&&!o.payment?.verified?'payment-panel':!locked&&!o.acceptedQuote&&latest(o.quotes)?'quote-panel':paid&&!locked&&unsubmitted.length?'materials-card':'case-information';
    const row=(v)=>`<div class="workspace-video-row"><span class="video-number">${decorativeVideo}<span>${String(videos.indexOf(v)+1).padStart(2,'0')}</span></span><strong>${esc(v.title)}</strong><span class="badge status-${esc(v.status)}">${esc(videoProgress(v))}</span><span class="video-state-note">${esc(v.status==='delivered'?'納品されました。内容をご確認ください。':['editing','revising'].includes(v.status)?'ただいま制作を進めています。':v.status==='completed'?'確認が完了しています。':unsubmitted.includes(v)?'素材のご提出をお待ちしています。':'詳細から進行状況をご確認ください。')}</span>${button(v.status==='delivered'?'動画を確認':paid&&!locked&&unsubmitted.includes(v)?'素材を提出':'詳細','jump',false,`data-target="video-${esc(v.id)}"`)}</div>`;
    const grouped=unsubmitted.length>1,indices=unsubmitted.map(v=>videos.indexOf(v)+1),contiguous=indices.every((n,i)=>i===0||n===indices[i-1]+1);
    const groupTitle=contiguous?`動画${String(indices[0]).padStart(2,'0')}〜${String(indices[indices.length-1]).padStart(2,'0')}`:'素材未提出の動画';
    const group=grouped?`<details id="unsubmitted-group" class="unsubmitted-group" tabindex="-1"><summary><span class="group-art" aria-hidden="true">${decorativeVideo}</span><strong>${esc(groupTitle)}</strong><span class="badge">素材未提出 ${unsubmitted.length}本</span><span class="group-open-label">提出する動画を選ぶ<span aria-hidden="true">⌄</span></span></summary><div>${unsubmitted.map(row).join('')}</div></details>`:'';
    return `<section class="customer-workspace" aria-label="ご依頼の進行状況"><div class="request-overview">${decorativeVideo}<div><h2>${esc(orderTitle(o))}</h2><p>${videos.length}本ご依頼${paid?'・お支払い確認済み':''}</p></div><p class="request-overview-note">${esc(nextAction(o))}</p></div><div class="workspace-next"><div class="next-copy"><h2>次にすること</h2><div class="next-inner">${decorativeVideo}<p>${nextActionMarkup(o)}</p></div></div>${button(extraTarget&&target?'追加のお手続きを確認':target?'動画を確認':paid&&!locked&&unsubmitted.length?'素材を提出':'手続きを確認','jump',true,`data-target="${esc(nextTarget)}"`)}</div><div class="workspace-facts"><section class="materials-summary ${paid&&!locked&&unsubmitted.length?'can-submit':''}">${paid&&!locked&&unsubmitted.length?`<button type="button" class="materials-summary-mobile" data-action="jump" data-target="${unsubmitted.length>1?'unsubmitted-group':'workspace-videos'}" aria-label="提出する動画を選ぶ">${progressIcon('document')}<span>素材の提出</span><strong>${submitted}<small> / ${videos.length}本</small></strong><span aria-hidden="true">›</span></button>`:''}<h2>素材の提出</h2><p class="workspace-number">${submitted}<small> / ${videos.length}本</small></p><p>${paid&&!locked?`あと${unsubmitted.length}本の素材が未提出です。`:'素材の提出状況です。制作は見積もり・入金・素材の確認後に開始します。'}</p>${paid&&!locked&&unsubmitted.length?button('提出する動画を選ぶ','jump',false,`data-target="${unsubmitted.length>1?'unsubmitted-group':'workspace-videos'}"`):''}</section><section><h2>進行状況</h2><div class="video-counts"><p>${progressIcon('check')}<span>納品確認</span><strong>${delivered.length}<small>本</small></strong></p><p>${progressIcon('gear')}<span>編集中</span><strong>${working.length}<small>本</small></strong></p><p>${progressIcon('document')}<span>素材未提出</span><strong>${unsubmitted.length}<small>本</small></strong></p></div></section></div><section id="workspace-videos" tabindex="-1"><div class="video-list-heading"><h2>動画の一覧</h2><p class="hint">${paid?'お支払い確認済みのご依頼です。必要な動画の素材を、順番にご提出いただけます。':'お支払い状況とお見積もりは、下の手続き欄でご確認ください。'}</p></div><div class="workspace-video-list">${videos.filter(v=>!grouped||!unsubmitted.includes(v)).map(row).join('')}${group}</div></section><div class="workspace-footer">${button('新しい動画を追加発注','entry',false,'data-entry="additional"')}${button('修正・質問','entry',false,'data-entry="support"')}</div></section>`;
  }
  // ---- まとめて素材確認・まとめて編集開始（2026-11-16 会長：13本で26回押さずに済むように） ----
  // サーバーは1回に1つの命令（expectedRevision・requestId）なので、画面から1本ずつ順に送り、返ってきた最新の注文（revision）で次を送る。
  // サーバー側にまとめて送る口は作らない：1本ずつの保存・二重送信の防止（requestId）・やり直しの仕組みをそのまま使え、途中の状態も
  // 「その動画のボタンを1本ずつ押した」のと同じになるため。失敗したらそこで止め、何本保存できたかを出し、注文を読み直す。
  const bulkVideoLabel=(o,v)=>`${o.videos.findIndex(x=>x.id===v.id)+1}. ${v.title}`;
  function bulkMaterialsTargets(o){return o.videos.filter(v=>v.status==='awaiting'&&!v.materials?.verified);}
  // Same conditions as start_editing on the server; the reason is shown for each video that cannot start yet.
  function bulkStartReason(o,v){
    if(v.status!=='awaiting')return null;
    if(!o.acceptedQuote)return '見積もりが確定していません';
    if(!o.payment?.verified||o.payment.verified.quoteVersion!==o.acceptedQuote.quoteVersion)return '入金（または0円の確定）が確認できていません';
    if(!v.materials?.verified)return '素材の確認が済んでいません';
    if(o.payment.verified.late&&!v.deliveryReconfirmation)return '入金が遅れたため、納品日の再合意が必要です';
    return '';
  }
  function bulkStartPlan(o){
    const waiting=o.videos.filter(v=>v.status==='awaiting');
    return {ready:waiting.filter(v=>bulkStartReason(o,v)===''),skipped:waiting.filter(v=>bulkStartReason(o,v)).map(v=>({v,reason:bulkStartReason(o,v)}))};
  }
  // LINEで合意した納期を、見積もりの後で動画ごとに入れる・変える（2026-11-16 会長）。お客様へのLINEは送らない。
  function canSetDueDate(o,v){return admin()&&Boolean(latest(o.quotes))&&v.status!=='completed'&&!cancellationLocked(o)&&!['completed','cancelled'].includes(o.status);}
  function dueDateForm(v,o){
    if(!canSetDueDate(o,v))return '';
    const last=v.dueDateAgreements?.at(-1);
    return `<details class="due-date-form"><summary>納品日を入れる／変える${v.dueDate?`（今は${esc(v.dueDate)}）`:'（未定）'}</summary><form data-form="due-date" data-video="${esc(v.id)}"><p class="hint">素材が届いて、お客様とLINEで決めた納期を入れます。お客様の画面の納品日も変わります（LINEは送りません）。</p><div class="grid">${input('dueDate','LINEで合意した納品日','date',v.dueDate||'')}${input('note','メモ（例：11/20 LINEで合意）','text','',false,'maxlength="500"')}</div>${submit('納品日を記録する')}</form>${last?`<p class="hint">最後の記録：${esc(last.dueDate)}${last.note?`（${esc(last.note)}）`:''}</p>`:''}</details>`;
  }
  function bulkPanel(o){
    if(!admin()||cancellationLocked(o)||o.status==='completed')return '';
    const targets=bulkMaterialsTargets(o),plan=bulkStartPlan(o),dueTargets=o.videos.filter(v=>canSetDueDate(o,v)),dueDates=[...new Set(dueTargets.map(v=>v.dueDate||''))],sharedDue=dueDates.length===1?dueDates[0]:'';
    if(!targets.length&&!plan.ready.length&&!plan.skipped.length&&!dueTargets.length)return '';
    const dues=dueTargets.length?`<form data-form="bulk-due-date"><h3>まとめて納品日を入れる</h3><p class="hint">LINEで合意した納期を、チェックした動画にまとめて入れます（納品日が未定の動画に、最初からチェックを入れています）。</p><div class="bulk-list">${dueTargets.map(v=>`<label class="check"><input type="checkbox" name="bulkDueVideo" value="${esc(v.id)}"${v.dueDate?'':' checked'}><span>${esc(bulkVideoLabel(o,v))}（${v.dueDate?`今は${esc(v.dueDate)}`:'未定'}）</span></label>`).join('')}</div><div class="grid">${input('dueDate','LINEで合意した納品日','date',sharedDue)}${input('note','メモ（例：11/20 LINEで合意）','text','',false,'maxlength="500"')}</div>${submit('チェックした動画の納品日を記録する')}</form>`:'';
    const materials=targets.length?`<form data-form="bulk-materials"><h3>まとめて素材を確認済みにする</h3><p class="hint">チェックした動画を、下の確認記録で素材確認済みにします（お客様が提出完了を報告した動画に、最初からチェックを入れています）。</p><div class="bulk-list">${targets.map(v=>`<label class="check"><input type="checkbox" name="bulkVideo" value="${esc(v.id)}"${reported(v.materials)?' checked':''}><span>${esc(bulkVideoLabel(o,v))}${reported(v.materials)?'（提出完了の報告あり）':'（報告なし）'}</span></label>`).join('')}</div><label class="field full"><span>必要素材の確認記録（チェックした動画すべてに入ります・管理者のみ）</span><textarea name="note" required maxlength="10000" placeholder="例：13本ぶんの素材がフォルダにそろっていることを確認"></textarea></label>${submit('チェックした動画の素材を確認済みにする')}</form>`:'';
    const skipped=plan.skipped.length?`<ul class="hint">${plan.skipped.map(({v,reason})=>`<li>${esc(bulkVideoLabel(o,v))}：${esc(reason)}</li>`).join('')}</ul>`:'';
    const start=plan.ready.length||plan.skipped.length?`<form data-form="bulk-start"><h3>まとめて編集を開始する</h3><p class="hint">${plan.ready.length?`開始できる${plan.ready.length}本の編集をまとめて開始します。`:'今まとめて開始できる動画はありません。'}${plan.skipped.length?`次の${plan.skipped.length}本は条件がそろっていないため飛ばします。`:''}</p>${skipped}${plan.ready.length?submit(`${plan.ready.length}本の編集をまとめて開始する`):''}</form>`:'';
    return `<section class="panel bulk-panel" id="bulk-video-tools">${[dues,materials,start].filter(Boolean).join('<hr class="separator">')}</section>`;
  }
  async function runBulk(type,videos,payloadOf,label,detail=''){
    let order=state.order,done=0;
    for(const v of videos){
      try{
        const result=await mutation(`/api/orders/${encodeURIComponent(order.id)}/commands`,{expectedRevision:order.revision,command:{type,payload:payloadOf(v)}},`${order.id}:${type}:${v.id}`);
        order=result.order;done++;
      }catch(error){
        // Every saved step is a complete single-video command; read the order again so the screen shows what the server holds.
        state.order=order;
        try{await loadOrder(order.id);}catch{renderDetail();}
        notice(`${label}：${videos.length}本中${done}本を保存しました。「${bulkVideoLabel(order,v)}」で止まりました（${errorText(error)}）。\n保存できた${done}本はそのままです。画面を最新にしてから、残りの動画でもう一度押してください。`,true,order.id);
        return {done,failed:v.id};
      }
    }
    await showSaved({order,replayed:false},`${label}：${done}本を保存しました。${detail}`);
    return {done,failed:null};
  }
  // 公式LINEのチャット欄・連絡先は、お客様が一度でもメッセージを送った方しか出ない（LINEの仕様・2026-11-30）。自動の返信や通知だけでは、
  // 会話が表示されない。そこで、お客様のご依頼画面に「公式LINEに送る」を出す。押すと LINE が開き、受付番号入りの1通があらかじめ入っていて、送信を押すだけ。
  function lineChatLink(o){
    // 文に注文の名前（会社名・氏名）も入れる：LINEの表示名は注文の名前と違うことが多く、チャット欄で探しにくいため（2026-11-30 会長）。
    const name=String(o.customerName??'').replace(/[\r\n]+/g,' ').trim().slice(0,60);
    return 'https://line.me/R/oaMessage/%40229dbicf/?'+encodeURIComponent('【受付番号 '+receiptNumber(o.id)+'】'+(name?name+'です。':'')+'ご相談を送りました。');
  }
  function lineChatPanel(o){
    if(admin()||o.status==='completed'||cancellationLocked(o))return '';
    return `<section class="panel line-chat-panel"><h2>公式LINEに一言送ってください</h2><p class="hint">担当者とやり取りできるよう、受付番号の入った1通を公式LINEに送ってください。ボタンを押すとLINEが開き、文があらかじめ入っています。「送信」を押すだけです。</p><a class="button primary" href="${esc(lineChatLink(o))}" target="_blank" rel="noopener noreferrer">公式LINEに送る</a></section>`;
  }
  function renderDetail() {
    const o=state.order,q=latest(o.quotes),isComplete=o.status==='completed'||cancellationLocked(o);
    $('content').innerHTML=`<div class="toolbar"><div><p class="eyebrow id" title="${esc(o.id)}">受付番号 ${esc(receiptNumber(o.id))}</p><h1>${admin()?esc(orderTitle(o)):'ご依頼中の動画'}</h1>${admin()?badge(orderStatus(o))+(repeatInfo(o)?'<span class="kind-chip repeat">追加発注</span>':''):'<p class="muted">制作と納品の進行状況をご確認いただけます。</p>'}</div>${button('最新情報に更新','refresh')}</div>${!admin()?lineChatPanel(o)+customerWorkspace(o):`<div class="detail-shortcuts" role="navigation" aria-label="案件内の操作">${button('見積もり・支払い','jump',false,'data-target="case-information"')}${button('素材','jump',false,'data-target="materials-card"')}${button('制作・納品','jump',false,'data-target="video-progress"')}</div><p class="inline-note">${esc(!latest(o.quotes)&&repeatInfo(o)?'追加発注です。前回と同じ編集内容で、今回の本数を確認して見積もりを作成してください':nextAction(o))}</p>`}${!admin()?'<details class="case-tools"><summary>見積もり・お支払い・素材などのお手続き</summary>':''}${cancellationLocked(o)?cancellationPanel(o):''}${!admin()?'<details class="panel case-accordion"><summary>ご相談・見積もり・お支払い</summary>':''}${consultationPanel(o)}${hearingPanel(o)}${q?`<section class="panel" id="quote-panel" tabindex="-1">${quoteSummary(q,o)}${!admin()&&!o.acceptedQuote&&!isComplete?`<form data-form="accept">${legalLinks()}<label class="check"><input type="checkbox" name="agreement" required><span>第${q.version}版の料金・編集範囲・日付・キャンセル条件を確認しました。</span></label>${submit('この見積もりで依頼する')}<p class="hint">この操作で決済は行われません。</p></form>`:o.acceptedQuote?`<p class="badge">${o.acceptedQuote.autoConfirmed?'無料のため確定済み':'お客様確認済み'}</p>`:!isComplete?'<p>お客様の確認をお待ちしています。</p>':''}</section>`:''}${admin()&&!o.acceptedQuote&&!isComplete?trialStartPanel(o)+quoteEditor(o):''}${q?paymentPanel(o,q):''}<div id="comms-card" tabindex="-1">${commsCard(o)}</div>${!admin()?'</details>':''}<div id="materials-card" tabindex="-1">${materialsPanel(o)}</div><h2 id="video-progress" tabindex="-1">動画ごとの進行・手続き</h2>${!admin()?button('すべての動画の手続きを表示','all-video-tools'):""}${bulkPanel(o)}${o.videos.map(v=>admin()?videoPanel(v,o):`<details class="video-accordion"><summary>${esc(v.title)}<span class="badge">${esc(videoProgress(v))}</span></summary>${videoPanel(v,o)}</details>`).join('')}${!cancellationLocked(o)?cancellationPanel(o):''}${o.quotes.length>1?`<details class="panel"><summary>以前の見積もり（${o.quotes.length-1}件）</summary>${o.quotes.slice(0,-1).reverse().map(old=>`<section class="panel">${quoteSummary(old,o)}</section>`).join('')}</details>`:''}${admin()?`<details class="panel"><summary>操作履歴</summary><ol class="history">${(o.history||[]).slice().reverse().map(h=>`<li>${esc(new Date(h.at).toLocaleString('ja-JP'))} · ${esc(commandLabels[h.type]||h.type)} · ${esc(h.actorId)}</li>`).join('')}</ol></details>`:''}${!admin()?'</details>':''}`;
    updatePrices();updateSettlementPreview();
    if(admin()&&!o.acceptedQuote&&!isComplete&&!q)void prefillQuoteFromPrevious(o);
  }
  const needsRevisionQuote = v => v.activeRevision?.kind==='major_change'||(v.activeRevision?.kind==='customer'&&v.customerRevisionRounds>=2);
  function revisionQuoteCurrent(v) {
    const a=v.activeRevision,q=latest(a?.extra?.quotes);
    return q&&q.kind===a.kind&&q.instructionCount===a.instructions.length?q:null;
  }
  function paidRevisionReady(v) {
    const q=revisionQuoteCurrent(v),x=v.activeRevision?.extra;
    return Boolean(q&&x.accepted?.quoteVersion===q.version&&x.payment?.verified?.quoteVersion===q.version&&x.payment.verified.amountYen===q.amountYen&&(!x.payment.verified.late||x.deliveryReconfirmation));
  }
  function revisionQuoteSummary(q) {
    return `<h3>追加見積もり 第${q.version}版</h3><p class="amount">${money(q.amountYen)} <small>税込・この修正の追加料金</small></p>${dl([['追加で行う作業',q.scope],['料金に含まない作業',q.excludedScope],['追加作業の納品日',q.dueDate],['追加分の支払期日',q.paymentDueDate],['キャンセル・精算基準',q.cancellationBasis]])}`;
  }
  function revisionQuoteEditor(v) {
    const q=latest(v.activeRevision?.extra?.quotes);
    return `<details><summary>${q?'追加見積もりを改訂する':'追加見積もりを作成する'}</summary><form data-form="revision-quote" data-video="${esc(v.id)}"><p class="hint">今回の修正指示に対応する追加料金と範囲を提示します。合意と実入金の確認後に作業を開始します。</p><div class="grid">${input('amountYen','追加料金（税込円）','number',q?.amountYen??'',true,'min="1" step="1"')}${area('scope','追加で行う作業',q?.scope||'')}${area('excludedScope','料金に含まない作業',q?.excludedScope||'')}${input('dueDate','追加作業の納品日','date',q?.dueDate||'')}${input('paymentDueDate','追加分の支払期日','date',q?.paymentDueDate||'')}${area('cancellationBasis','追加作業のキャンセル・精算基準',q?.cancellationBasis||'')}</div>${submit(q?'新しい版の追加見積もりを提示する':'追加見積もりを提示する')}</form></details>`;
  }
  function revisionQuotePanel(v,o) {
    const a=v.activeRevision,x=a?.extra,q=latest(x?.quotes),current=revisionQuoteCurrent(v);
    if(!a||(!needsRevisionQuote(v)&&!x?.accepted))return '';
    const editable=!cancellationLocked(o)&&v.status==='revision_requested',accepted=Boolean(current&&x?.accepted?.quoteVersion===current.version),verified=x?.payment?.verified;
    let controls='';
    if(editable&&admin()) {
      if(!x?.accepted)controls=revisionQuoteEditor(v);
      else if(!verified)controls=`<form data-form="revision-payment" data-video="${esc(v.id)}"><h3>追加料金の実入金を照合</h3><div class="grid">${input('amountYen','実際の入金額（税込円）','number','',true,'min="1" step="1"')}${input('receivedDate','追加料金の入金日','date')}${area('evidence','照合した入金の根拠（管理者のみ）')}</div>${submit('追加料金の入金確認を記録')}</form>`;
      else if(verified.late&&!x.deliveryReconfirmation)controls=`<form data-form="revision-reconfirm" data-video="${esc(v.id)}"><h3>追加作業の納品日を再確認</h3><p class="hint">追加料金の入金確認後に、お客様と再合意した記録を保存します。</p><div class="grid">${input('dueDate','再合意した納品日','date',q.dueDate)}${input('confirmedAt','お客様が合意した日時（日本時間）','datetime-local','',true,'step="1"')}<label class="field"><span>合意を確認した連絡手段</span><select name="channel"><option value="line">LINE</option><option value="email">メール</option><option value="other">その他</option></select></label>${area('evidence','お客様の合意を確認できる記録')}${area('reason','納品日を再確認した理由')}</div>${submit('追加作業の納品日再合意を保存')}</form>`;
    } else if(editable&&!admin()) {
      if(current&&!x?.accepted)controls=`<form data-form="revision-accept" data-video="${esc(v.id)}">${legalLinks()}<label class="check"><input type="checkbox" required><span>追加見積もり第${q.version}版の ${money(q.amountYen)}、作業範囲、日付、キャンセル条件を確認し、依頼します。</span></label>${submit('この追加見積もりで依頼する')}</form>`;
      else if(accepted&&!verified&&!reported(x.payment))controls=`<form data-form="revision-report" data-video="${esc(v.id)}"><p class="hint">ご案内した方法で追加料金をお振り込み後、ご報告ください。</p>${submit('追加料金の振込を報告する')}</form>`;
    }
    return `<section class="panel"><h3>追加料金が必要な修正</h3>${q?revisionQuoteSummary(q):'<p>作業開始前に、追加料金と対応内容をご案内します。</p>'}${q&&!current?'<p class="inline-note danger-note">見積もり提示後に修正内容が変わっています。現在の内容に合わせた新しい見積もりを確認してください。</p>':''}${accepted?`<p class="badge">追加見積もり第${q.version}版をお客様が確認済み</p>${dl([['追加料金の振込報告',reported(x.payment)?'報告済み':'未報告'],['追加料金の実入金',verified?'確認済み':'未確認'],...(verified?[['確認済みの追加料金',money(verified.amountYen)],['追加入金日',verified.receivedDate]]:[])])}<p class="hint">合意済みの修正指示と区分は固定されています。追加の変更は別途ご相談ください。</p>`:''}${verified?.late&&!x.deliveryReconfirmation?'<p class="inline-note danger-note">追加料金が期日後に入金されています。作業開始前に納品日の再合意が必要です。</p>':''}${x?.deliveryReconfirmation?dl([['再合意した納品日',x.deliveryReconfirmation.dueDate]]):''}${controls}</section>`;
  }
  function paidRevisionHistory(v) {
    const records=v.paidRevisions||v.revisionRequests?.filter(a=>a.billing?.kind==='paid'&&a.extra).map(a=>({deliveryVersion:a.deliveryVersion,extra:a.extra}))||[];
    const accepted=records.map(record=>({record,q:record.extra?.quotes?.find(q=>q.version===record.extra.accepted?.quoteVersion)})).filter(item=>item.q);
    return accepted.length?`<details><summary>合意済みの追加見積もり・支払い履歴</summary>${accepted.map(({record,q})=>`<section class="panel"><p class="muted">納品第${record.deliveryVersion}版への修正</p>${revisionQuoteSummary(q)}${dl([['追加料金の実入金',record.extra.payment?.verified?money(record.extra.payment.verified.amountYen):'未確認'],['追加入金日',record.extra.payment?.verified?.receivedDate]])}</section>`).join('')}</details>`:'';
  }
  function materialDetailsPanel(v,o){
    const editable=v.status==='awaiting'&&!v.materials?.verified&&!cancellationLocked(o)&&!['cancelled','completed'].includes(o.status);
    if(!editable)return v.materialNotes?`<div class="inline-note"><h3>素材のファイル名・内容メモ</h3><p class="preserve">${esc(v.materialNotes)}</p></div>`:'';
    return `<details class="material-details"><summary>動画の呼び名・素材メモを追加する（任意）</summary><form data-form="material-details" data-video="${esc(v.id)}"><p class="hint">素材を見分けるための情報です。未定のままでも素材の提出完了を報告できます。料金や編集範囲の変更は、公式LINEでご相談ください。</p>${input('title','動画の呼び名','text',v.title||'',false,'maxlength="500"')}${area('materialNotes','素材のファイル名・内容メモ（任意）',v.materialNotes||'',false).replace('maxlength="10000"','maxlength="2000"')}${submit('呼び名・素材メモを保存')}</form></details>`;
  }
  // ---- 完成尺の超過分（2026-11-16 会長）：納品の後で、見積もりより長くなった分だけを別にご請求する ----
  // 金額はサーバーが基本料金の差で計算する（管理者は秒数だけを入れる）。見積もり・請求書は変えない（請求書は見積もりの分・超過分はここに別に出す）。
  const minSec=s=>{const m=Math.floor(s/60),r=s%60;return m?`${m}分${r?`${r}秒`:''}`:`${r}秒`;};
  const quotedLengthText=(type,s)=>type==='short'&&s<=SHORT_DEFAULT_SECONDS?'2分まで':minSec(s);
  const overageReason=(v,x)=>`完成尺 ${minSec(x.actualSeconds)}（見積もり ${quotedLengthText(v.type,x.quotedSeconds)}）`;
  const overageOpen=o=>!['cancelled'].includes(o.status)&&!o.cancellation?.acceptedSettlement;
  function overagePaymentForm(v){
    return `<form data-form="overage-payment" data-video="${esc(v.id)}"><h3>超過分の入金を記録</h3><div class="grid">${input('amountYen','実際の入金額（税込円）','number',v.overage.amountYen,true,'min="1" step="1"')}${input('receivedDate','入金日','date')}${area('evidence','照合した入金の根拠（管理者のみ）')}</div>${submit('超過分の入金を記録')}</form>`;
  }
  function overagePanel(v,o){
    const x=v.overage,paid=x?.payment?.verified,q=o.quotes?.find(item=>item.version===o.acceptedQuote?.quoteVersion);
    const info=x?`<div class="inline-note overage-note"><strong>完成尺の超過分 ${money(x.amountYen)}（税込）</strong>${dl([['理由',overageReason(v,x)],['お支払い',paid?`入金を確認しました（${paid.receivedDate}）`:paymentText(q)]])}<p class="hint">${v.type==='short'?esc(SHORT_OVERAGE_NOTE):'完成尺の料金の区分が上がった分の差額です。'}この分は見積もり・請求書とは別のご請求です。</p></div>`:'';
    if(!admin())return info;
    const canRecord=v.deliveries?.length&&!paid&&o.status!=='cancelled'&&!cancellationLocked(o);
    const record=canRecord?`<details><summary>${v.actualDuration?`実際の完成尺を記録し直す（今は${esc(minSec(v.actualDuration.seconds))}）`:'実際の完成尺を記録する'}</summary><form data-form="record-duration" data-video="${esc(v.id)}"><p class="hint">見積もりの完成尺より長い時は、超過分をサーバーが自動で計算し、お客様のLINEに金額を1文でお知らせします（同じか短い時は何も送りません）。入金を記録した後は変えられません。</p>${input('actualSeconds','実際の完成尺（秒）','number',v.actualDuration?.seconds??'',true,'min="1" step="1"')}${submit('実際の完成尺を記録する')}</form></details>`:'';
    return info+(x&&!paid&&overageOpen(o)?overagePaymentForm(v):'')+record;
  }
  function videoPanel(v,o) {
    const d=latest(v.deliveries),a=v.activeRevision,done=v.status==='completed',locked=cancellationLocked(o);
    let controls='';
    if(!locked&&!done&&v.status==='awaiting') {
      if(admin()) {
        if(!v.materials.verified) controls+=`<form data-form="materials" data-video="${esc(v.id)}">${area('note','必要素材の確認記録（管理者のみ）')}${submit('素材を確認済みとして記録')}</form>`;
        if(o.payment.verified?.late&&!v.deliveryReconfirmation)controls+=`<form data-form="reconfirm" data-video="${esc(v.id)}"><hr class="separator"><h3>納品日の再合意を記録</h3><div class="grid">${input('dueDate','再合意した納品日','date',v.dueDate||'')}${input('confirmedAt','お客様が合意した日時（日本時間）','datetime-local','',true)}<label class="field"><span>合意を確認した連絡手段</span><select name="channel"><option value="line">LINE</option><option value="email">メール</option><option value="other">その他</option></select></label>${area('evidence','お客様の合意を確認できる記録')}${area('reason','納品日を再確認した理由')}</div>${submit('納品日の再合意を保存')}</form>`;
        const ready=o.acceptedQuote&&o.payment.verified&&v.materials.verified&&(!o.payment.verified.late||v.deliveryReconfirmation);
        controls+=`<div class="actions">${button('編集を開始する','command',true,`data-command="start_editing" data-video="${esc(v.id)}" ${ready?'':'disabled'}`)}</div>${!ready?'<p class="hint">見積もり確認・実入金確認・この動画の素材確認がそろうと開始できます。</p>':''}`;
      } else if(!reported(v.materials)&&!v.materials.verified) controls+=`<p class="hint">先に素材フォルダへアップロードし、この動画の必要素材がそろってから提出完了をご報告ください。下の報告ボタンではファイルはアップロードされません。</p>${button('素材の提出先を確認','jump',false,'data-target="materials-card"')}${button('素材の提出完了を報告','command',false,`data-command="report_materials" data-video="${esc(v.id)}"`)}`;
    }
    if(!locked&&admin()&&['editing','revising'].includes(v.status))controls+=`<form data-form="delivery" data-video="${esc(v.id)}"><h3>完成した動画を納品する</h3><p class="hint">完成動画をGoogle Driveなどへアップロードし、お客様が閲覧できる共有リンクを下欄に入力してください。この画面は動画ファイルのアップロード先ではありません。</p><div class="grid">${input('url','納品する動画のURL','url','',true,'placeholder="https://"')}${input('reviewDueDate','お客様の確認期限','date')}${v.overage?.payment?.verified?'':looseInput('actualSeconds','実際の完成尺（秒・任意。見積もりより長い時は超過分を自動で計算）','number','','min="1" step="1"')}</div>${submit(v.status==='revising'?'修正版を納品する':'動画を納品する')}</form>`;
    if(!locked&&!admin()&&!a?.extra?.accepted&&['delivered','revision_requested'].includes(v.status)) {
      controls+=`<details><summary>修正したい箇所を伝える</summary><form data-form="revision" data-video="${esc(v.id)}">${kindSelect()}${area('instructions','修正箇所・時間・ご希望の内容')}<p class="hint">修正の理由は制作側が内容を確認して確定します。追加の指示は、修正開始前までまとめて受け付けます。</p>${submit('この版への修正指示を送る')}</form></details>`;
      if(v.status==='delivered')controls+=`<form data-form="confirm" data-video="${esc(v.id)}"><label class="check"><input type="checkbox" required><span>納品された第${d.version}版を確認し、この動画の完了に同意します。</span></label>${submit('この動画の確認を完了する')}</form>`;
    }
    if(!locked&&admin()&&v.status==='revision_requested') {
      const extra=needsRevisionQuote(v),ready=extra?paidRevisionReady(v):Boolean(a?.kind);
      controls+=`${!a?.extra?.accepted?`<form data-form="classify" data-video="${esc(v.id)}">${kindSelect(a?.kind||'customer')}${submit('修正の区分を確定する')}</form>`:''}${extra&&!ready?'<p class="inline-note">追加見積もりへの合意・実入金・必要な納品日再合意がそろうと開始できます。</p>':''}<div class="actions">${button(extra?'合意済みの追加修正を開始する':'修正を開始する','command',true,`data-command="start_revision" data-video="${esc(v.id)}" ${ready?'':'disabled'}`)}</div>`;
    }
    const deliveryLink=d&&safeUrl(d.url);
    return `<section class="panel video-detail" id="video-${esc(v.id)}" tabindex="-1"><div class="toolbar"><h3>${esc(v.title)}</h3>${badge(locked?(orderStatus(o)==='cancelled'?'cancelled':o.cancellation?.stopped?'作業停止中':'作業停止の確認待ち'):v.status)}</div>${dl([['種類',videoTypeLabel(v.type)],['完成尺',v.durationSeconds?durationText(v.type,v.durationSeconds):'未定'],['納品日',v.dueDate||NO_DUE_TEXT],['素材の提出報告',reported(v.materials)?'報告済み':'未報告'],['素材の確認',v.materials.verified?'確認済み':'未確認'],['完了した無料修正',`${v.customerRevisionRounds} / 2回（お客様都合）`],['完了した有料修正',`${v.paidRevisionRounds??0}回`]])}${dueDateForm(v,o)}${admin()&&v.materials.verified?.note?dl([['素材の確認記録',v.materials.verified.note]]):''}${v.deliveryReconfirmation?dl([['再合意した納品日',v.deliveryReconfirmation.dueDate],['再合意の記録',v.deliveryReconfirmation.customerConfirmation.evidence]]):''}${d?`<div class="inline-note"><strong>最新の納品 · 第${d.version}版</strong><p>確認期限：${esc(d.reviewDueDate)}</p>${deliveryLink?`<a class="button" href="${esc(deliveryLink)}" target="_blank" rel="noopener noreferrer">納品された動画を開く</a>`:'<p>納品URLを確認できません。</p>'}</div>`:''}${a?`<div class="inline-note"><h3>第${a.deliveryVersion}版への修正指示</h3>${a.instructions.map(i=>`<p class="preserve">${esc(i.text)}<br><span class="muted">希望区分：${esc(kinds[i.requestedKind]||i.requestedKind)}</span></p>`).join('')}<p>確定区分：${esc(kinds[a.kind]||'制作側で確認中')}</p></div>`:''}${revisionQuotePanel(v,o)}${materialDetailsPanel(v,o)}${done?'<p class="badge">お客様による納品確認が完了しました</p>':controls}${paidRevisionHistory(v)}${overagePanel(v,o)}${v.deliveries.length>1?`<details><summary>以前の納品を確認</summary>${v.deliveries.slice(0,-1).reverse().map(old=>safeUrl(old.url)?`<p><a href="${esc(safeUrl(old.url))}" target="_blank" rel="noopener noreferrer">第${old.version}版を開く</a></p>`:'').join('')}</details>`:''}</section>`;
  }
  function safeUrl(value) {try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}}
  function videoTypeLabel(type) { return ({short:'ショート',long:'長尺',opening:'YouTubeオープニング制作',ending:'YouTubeエンディング制作'})[type] || '未確認'; }
  function price(type,seconds) {
    if(!Number.isSafeInteger(seconds)||seconds<1)throw Error('完成尺は1秒以上の整数で入力してください。');
    if(type==='opening'||type==='ending')return 5000;
    if(type==='short')return 4000+Math.ceil(Math.max(0,seconds-120)/60)*1000;
    if(type==='long')return seconds<=600?13000:seconds<=900?16000:20000+Math.ceil(Math.max(0,seconds-1200)/60)*1000;
    throw Error('動画の種類を確認してください。');
  }
  function updatePrices() {
    let total=0,valid=true;
    const percentEl=document.querySelector('[name=discountPercent]'),percent=percentEl?Number(percentEl.value):0,percentOk=!percentEl||(percentEl.value!==''&&Number.isInteger(percent)&&percent>=0&&percent<=100);
    document.querySelectorAll('[data-quote-video]').forEach(row=>{try{const seconds=quoteLineDuration(row),extraEl=row.querySelector('[name=extraYen]'),extra=Number(extraEl.value||0);if(!Number.isSafeInteger(extra)||extra<0)throw Error('追加料金を0円以上の整数で入力してください。');if(!percentOk)throw Error('割引率は0〜100の整数で入力してください。');const base=price(row.dataset.type,seconds),trial=document.querySelector('[name=trialVideo]')?.value===row.dataset.quoteVideo,pack=Boolean(row.querySelector('[name=pack]')?.checked),discount=trial?Math.max(0,base-TRIAL_PRICE_YEN):pack?Math.min(base,PACK_BASE_YEN):quoteDiscountYen(base+extra,percentEl?percent:0);total+=base+extra-discount;row.querySelector('[data-price]').textContent=`基本料金 ${money(base)} ＋ 追加 ${money(extra)}${discount?` － ${trial?'トライアル価格':pack?'回数券パック':'割引'} ${money(discount)}`:''} ＝ ${money(base+extra-discount)}（税込）`;}catch(error){valid=false;row.querySelector('[data-price]').textContent=error.message;}});
    if($('quote-total'))$('quote-total').textContent=valid?`合計 ${money(total)}（税込）`:'合計：入力内容を確認してください';
  }
  async function submitForm(form) {
    const f=new FormData(form),get=name=>String(f.get(name)||'').trim(),n=name=>Number(get(name)),type=form.dataset.form,videoId=form.dataset.video;
    if(type==='fixture') {await api('/api/fixture/login',{method:'POST',body:JSON.stringify({userId:get('userId')})});requests.clear();await initialize();notice('ローカル検証用アカウントでログインしました。');return;}
    if(type==='repeat') {
      captureRepeat(form);const d=repeatDraft;
      if(!d)throw Error('入力内容を確認できません。画面を開き直してください。');
      const customerName=d.customerName.trim();
      if(!customerName||customerName.length>150)throw Error('会社名・お名前を150文字以内で入力してください。');
      const videos=repeatVideos(d.items);composeEditing(d.hearing?.requestedEditing||'',[]);
      const result=await mutation('/api/orders',{input:{customerName,brief:inquiryBrief(d.brief.trim(),videos,d.reference.receipt),requestedDueDate:d.requestedDueDate||null,hearing:repeatHearing(d.hearing),portfolioPermission:'unanswered',videos}},'new-order');
      repeatDraft=null;await showSaved(result,`追加発注を受け付けました。受付番号：${receiptNumber(result.order.id)}`);return;
    }
    if(type==='statement'){const file=form.querySelector('[name=statement]')?.files?.[0];if(!file)throw Error('明細のCSVを選んでください。');if(file.size>5e6)throw Error('明細のファイルが大きすぎます（5MBまで）。');const deposits=parseStatement(decodeStatement(await file.arrayBuffer())),waiting=await paymentWaiting();state.reconcile={deposits:deposits.length,waiting:waiting.length,matches:matchDeposits(deposits,waiting)};renderReconcile();notice(`入金 ${deposits.length}件を読み、候補を${state.reconcile.matches.length}件見つけました。`);return;}
    if(type==='pack-register'){if(!form.dataset.requestId)form.dataset.requestId=crypto.randomUUID();const r=await api('/api/customers/'+encodeURIComponent(form.dataset.customer)+'/packs',{method:'POST',body:JSON.stringify({requestId:form.dataset.requestId,size:Number(get('size')),paidDate:get('paidDate'),evidence:get('evidence')})});await loadCustomers();notice(r.created?`回数券パック ${r.pack.size}本を登録しました（有効期限 ${jpDate(r.pack.expiresOn)}）。`:'この回数券パックは登録済みです。');return;}
    if(type==='pack-extend'){const r=await api(`/api/customers/${encodeURIComponent(form.dataset.customer)}/packs/${encodeURIComponent(form.dataset.pack)}/extend`,{method:'POST',body:JSON.stringify({expectedExtensions:Number(form.dataset.extensions)})});await loadCustomers();notice(`有効期限を ${jpDate(r.pack.expiresOn)} まで延長しました。`);return;}
    if(type==='customer-edit'){const tiers=parseTiers(get('tiers'));if(tiers&&!get('pricingReason'))throw Error('割引の理由を入力してください。');await api('/api/customers/'+encodeURIComponent(form.dataset.customer),{method:'POST',body:JSON.stringify({email:get('email'),memo:get('memo'),pricing:tiers?{tiers,reason:get('pricingReason')}:null})});await loadCustomers();notice('お客様の情報を保存しました。');return;}
    if(type==='line-message'){
      const result=await api(`/api/orders/${encodeURIComponent(state.order.id)}/line-message`,{method:'POST',body:JSON.stringify({text:get('text')})});
      await loadComms(state.order.id);notice(result.status==='accepted'?'お客様のLINEに送りました。':'送れませんでした：'+(result.detail||lineStatusLabels[result.status]||result.status),result.status!=='accepted');return;
    }
    if(type==='inquiry') {
      if(!get('customerName')||get('customerName').length>150)throw Error('会社名・お名前を150文字以内で入力してください。');
      if(!safeUrl(get('hearing_referenceUrl')))throw Error('参考動画または過去動画の https:// URLを入力してください。');
      const portfolioPermission=get('portfolioPermission')||'unanswered';if(!['allowed','denied','ask_after_completion','unanswered'].includes(portfolioPermission))throw Error('制作例への掲載について選び直してください。');
      applyVideoBatch(form);
      const videos=[...form.querySelectorAll('[data-video-row]')].map(row=>({title:row.querySelector('[name=title]').value.trim(),type:row.querySelector('[name=type]').value,durationSeconds:row.querySelector('[name=durationSeconds]').value===''?null:Number(row.querySelector('[name=durationSeconds]').value)}));
      const hearing=hearingValues(form);hearing.requestedEditing=composeEditing(hearing.requestedEditing,[...form.querySelectorAll('[data-video-row]')].map(row=>({title:row.querySelector('[name=title]').value.trim(),note:row.querySelector('[name=note]')?.value||''})));
      captureInquiry(form);const result=await mutation('/api/orders',{input:{customerName:get('customerName'),brief:inquiryBrief(get('brief'),videos),requestedDueDate:get('requestedDueDate')||null,hearing,portfolioPermission,videos}},'new-order');inquiryDraft=null;await showSaved(result,`ご相談を保存しました。受付番号：${receiptNumber(result.order.id)}`);return;
    }
    if(type==='hearing'){captureHearingDraft(form);await mutateOrder('update_hearing',{hearing:hearingValues(form)});hearingDrafts.delete(state.order.id);return;}
    if(type==='materials-identity') {await materialsMutation('verify-identity',{email:get('email'),channel:get('channel'),confirmedAt:new Date(`${get('confirmedAt')}${get('confirmedAt').length===16?':00':''}+09:00`).toISOString(),evidence:get('evidence')});return;}
    if(type==='materials-prepare') {await materialsMutation('prepare-folder',{});return;}
    const o=state.order,q=latest(o.quotes),v=o.videos.find(item=>item.id===videoId);
    if(type==='quote') {
      const discountPercent=Number(get('discountPercent')),discountReason=get('discountReason');
      if(get('discountPercent')===''||!Number.isInteger(discountPercent)||discountPercent<0||discountPercent>100)throw Error('割引率は0〜100の整数で入力してください。');
      if(discountPercent&&!discountReason)throw Error('割引がある場合は、割引の理由を記入してください。');
      // 全動画共通の欄（動画ごとの欄が空ならこちら）。送る行は今までどおり1本ずつ全項目を持つ。
      const common={scope:get('commonScope'),excludedScope:get('commonExcludedScope'),dueDate:get('commonDueDate'),materialsDueDate:get('commonMaterialsDueDate')};
      const order=new Map((o.videos||[]).map((x,i)=>[x.id,i])),rows=[...form.querySelectorAll('[data-quote-video]')].sort((a,b)=>(order.get(a.dataset.quoteVideo)??0)-(order.get(b.dataset.quoteVideo)??0));
      const lines=rows.map(row=>{const value=name=>String(row.querySelector(`[name=${name}]`)?.value??'').trim();const extraYen=Number(value('extraYen')||0);if(!Number.isSafeInteger(extraYen)||extraYen<0)throw Error('追加料金を0円以上の整数で入力してください。');if(extraYen&&!value('extraReason'))throw Error('追加料金がある動画には、追加の理由を記入してください。');const line=quoteLineValues(row,common);const trial=get('trialVideo')===row.dataset.quoteVideo,pack=Boolean(row.querySelector('[name=pack]')?.checked);if(trial&&pack)throw Error('トライアルの動画に回数券パックは重ねられません。');const discountYen=trial||pack?0:quoteDiscountYen(price(row.dataset.type,line.durationSeconds)+extraYen,discountPercent);return {videoId:row.dataset.quoteVideo,durationSeconds:line.durationSeconds,extraYen,...(trial?{trial:true}:{}),...(pack?{pack:true}:{}),discountYen,discountReason:discountYen?discountReason:null,scope:line.scope,excludedScope:line.excludedScope,extraReason:value('extraReason'),dueDate:line.dueDate||null,materialsDueDate:line.materialsDueDate||null};});
      const packLines=lines.filter(l=>l.pack).length,packAvailable=state.order?.packs?.availableForOrder||0;
      if(packLines>packAvailable)throw Error(`回数券パックの残りが足りません（この依頼で使えるのは残り ${packAvailable}本です）。`);
      await mutateOrder('issue_quote',{lines,paymentDueDate:get('paymentDueDate'),paymentInstructions:get('paymentInstructions'),cancellationBasis:get('cancellationBasis')});
    } else if(type==='start-trial')await mutateOrder('start_free_trial',{});
    else if(type==='mark-repeat')await mutateOrder('mark_repeat_order',{repeat:true,reference:get('reference')});
    else if(type==='remove-videos'){
      const ids=[...form.querySelectorAll('[name=removeVideo]')].filter(x=>x.checked).map(x=>x.value);
      if(!ids.length)throw Error('外す動画にチェックを入れてください。');
      if(ids.length>=(o.videos||[]).length)throw Error('動画を1本以上残してください。');
      await mutateOrder('remove_videos',{videoIds:ids});
    }
    else if(type==='accept')await mutateOrder('accept_quote',{quoteVersion:q.version});
    else if(type==='payment')await mutateOrder('verify_payment',{quoteVersion:q.version,amountYen:n('amountYen'),receivedDate:get('receivedDate'),evidence:get('evidence')});
    else if(type==='material-details'){const title=get('title'),materialNotes=get('materialNotes');if(title.length>500||materialNotes.length>2000)throw Error('呼び名は500文字、素材メモは2000文字以内で入力してください。');await mutateOrder('update_video_material_details',{videoId,title,materialNotes});}
    else if(type==='materials')await mutateOrder('verify_materials',{videoId,note:get('note')});
    else if(type==='bulk-materials'){
      const ids=[...form.querySelectorAll('[name=bulkVideo]')].filter(x=>x.checked).map(x=>x.value),note=get('note');
      if(!ids.length)throw Error('素材を確認済みにする動画にチェックを入れてください。');
      if(!note)throw Error('必要素材の確認記録を入れてください。');
      const targets=bulkMaterialsTargets(o).filter(x=>ids.includes(x.id));
      if(targets.length!==ids.length)throw Error('素材確認の対象が変わっています。画面を最新にしてから、もう一度選んでください。');
      await runBulk('verify_materials',targets,x=>({videoId:x.id,note}),'まとめて素材確認');
    }
    else if(type==='due-date'){const note=get('note');await mutateOrder('set_video_due_date',{videoId,dueDate:get('dueDate'),...(note?{note}:{})});}
    else if(type==='bulk-due-date'){
      const ids=[...form.querySelectorAll('[name=bulkDueVideo]')].filter(x=>x.checked).map(x=>x.value),dueDate=get('dueDate'),note=get('note');
      if(!ids.length)throw Error('納品日を入れる動画にチェックを入れてください。');
      if(!dueDate)throw Error('LINEで合意した納品日を入れてください。');
      const targets=o.videos.filter(x=>ids.includes(x.id)&&canSetDueDate(o,x));
      if(targets.length!==ids.length)throw Error('対象の動画が変わっています。画面を最新にしてから、もう一度選んでください。');
      await runBulk('set_video_due_date',targets,x=>({videoId:x.id,dueDate,...(note?{note}:{})}),'まとめて納品日',`納品日は${dueDate}です。`);
    }
    else if(type==='bulk-start'){
      const {ready}=bulkStartPlan(o);
      if(!ready.length)throw Error('今まとめて開始できる動画はありません。');
      await runBulk('start_editing',ready,x=>({videoId:x.id}),'まとめて編集開始');
    }
    else if(type==='reconfirm')await mutateOrder('reconfirm_delivery',{videoId,dueDate:get('dueDate'),reason:get('reason'),customerConfirmation:{channel:get('channel'),confirmedAt:new Date(`${get('confirmedAt')}:00+09:00`).toISOString(),evidence:get('evidence')}});
    else if(type==='delivery') {if(!safeUrl(get('url')))throw Error('納品URLはユーザー名・パスワードを含まない https:// のURLを入力してください。');const actual=get('actualSeconds');if(actual&&(!Number.isSafeInteger(Number(actual))||Number(actual)<1))throw Error('実際の完成尺は1以上の整数（秒）で入れてください。空欄でも納品できます。');await mutateOrder('deliver',{videoId,url:get('url'),reviewDueDate:get('reviewDueDate'),...(actual?{actualSeconds:Number(actual)}:{})});}
    else if(type==='record-duration') {const actual=n('actualSeconds');if(!Number.isSafeInteger(actual)||actual<1)throw Error('実際の完成尺は1以上の整数（秒）で入れてください。');await mutateOrder('record_actual_duration',{videoId,actualSeconds:actual});}
    else if(type==='overage-payment')await mutateOrder('verify_overage_payment',{videoId,amountYen:n('amountYen'),receivedDate:get('receivedDate'),evidence:get('evidence')});
    else if(type==='revision')await mutateOrder('request_revision',{videoId,deliveryVersion:latest(v.deliveries).version,kind:get('kind'),instructions:get('instructions')});
    else if(type==='classify')await mutateOrder('classify_revision',{videoId,kind:get('kind')});
    else if(type==='confirm')await mutateOrder('confirm_delivery',{videoId,deliveryVersion:latest(v.deliveries).version});
    else if(type==='cancellation-request')await mutateOrder('request_cancellation',{reason:get('reason')});
    else if(type==='cancellation-stop')await mutateOrder('stop_for_cancellation',{note:get('note')});
    else if(type==='cancellation-reconcile')await mutateOrder('reconcile_cancellation_payments',{confirmedReceivedYen:n('confirmedReceivedYen'),evidence:get('evidence')});
    else if(type==='settlement') {
      const performedWorkYen=n('performedWorkYen'),externalCostYen=n('externalCostYen'),received=receivedTotal(o);
      if(received===null)throw Error('入金総額を取得できません。最新情報に更新してから精算案を作成してください。');
      const refundYen=received-performedWorkYen-externalCostYen;
      if(!Number.isSafeInteger(performedWorkYen)||!Number.isSafeInteger(externalCostYen)||performedWorkYen<0||externalCostYen<0||!Number.isSafeInteger(refundYen)||refundYen<0)throw Error('精算額は、確認済みの入金額以内の整数で入力してください。');
      if(externalCostYen&&['externalCostDescription','externalCostEvidence','externalCostApprovalEvidence'].some(name=>!get(name)))throw Error('外部費用がある場合は、お客様向けの説明・実額と取消不能の根拠・事前承認の記録をすべて記入してください。');
      await mutateOrder('issue_cancellation_settlement',{performedWorkYen,externalCostYen,refundYen,workBasis:get('workBasis'),externalCostDescription:get('externalCostDescription'),externalCostEvidence:get('externalCostEvidence'),externalCostApprovalEvidence:get('externalCostApprovalEvidence')});
    }
    else if(type==='cancellation-accept')await mutateOrder('accept_cancellation_settlement',{settlementVersion:latest(o.cancellation.settlements).version});
    else if(type==='cancellation-refund')await mutateOrder('record_cancellation_refund',{settlementVersion:latest(o.cancellation.settlements).version,amountYen:n('amountYen'),refundedDate:get('refundedDate'),evidence:get('evidence')});
    else if(type==='cancellation-finalize')await mutateOrder('finalize_cancellation',{});
    else if(type==='revision-quote') {
      if(get('paymentDueDate')>get('dueDate'))throw Error('追加分の支払期日は、追加作業の納品日以前にしてください。');
      await mutateOrder('issue_revision_quote',{videoId,amountYen:n('amountYen'),scope:get('scope'),excludedScope:get('excludedScope'),dueDate:get('dueDate'),paymentDueDate:get('paymentDueDate'),cancellationBasis:get('cancellationBasis')});
    }
    else if(type==='revision-accept')await mutateOrder('accept_revision_quote',{videoId,quoteVersion:latest(v.activeRevision.extra.quotes).version});
    else if(type==='revision-report')await mutateOrder('report_revision_payment',{videoId,quoteVersion:latest(v.activeRevision.extra.quotes).version});
    else if(type==='revision-payment')await mutateOrder('verify_revision_payment',{videoId,quoteVersion:latest(v.activeRevision.extra.quotes).version,amountYen:n('amountYen'),receivedDate:get('receivedDate'),evidence:get('evidence')});
    else if(type==='revision-reconfirm')await mutateOrder('reconfirm_revision_delivery',{videoId,quoteVersion:latest(v.activeRevision.extra.quotes).version,dueDate:get('dueDate'),reason:get('reason'),customerConfirmation:{channel:get('channel'),confirmedAt:new Date(`${get('confirmedAt')}${get('confirmedAt').length===16?':00':''}+09:00`).toISOString(),evidence:get('evidence')}});
  }
  async function run(action) {if(state.busy)return;setBusy(true);try{await action();}catch(error){notice(errorText(error),true);}finally{setBusy(false);}}
  document.addEventListener('submit',event=>{const form=event.target;if(!form.matches('form[data-form]'))return;event.preventDefault();if(!form.reportValidity()||state.busy)return;/* Capture enabled inputs before busy disables form controls. */const operation=submitForm(form);setBusy(true);operation.catch(error=>notice(errorText(error),true)).finally(()=>setBusy(false));});
  document.addEventListener('click',event=>{
    const target=event.target.closest('[data-action]');if(!target||state.busy)return;
    captureInquiry(document.querySelector('form[data-form=inquiry]'));captureRepeat(document.querySelector('form[data-form=repeat]'));captureHearingDraft(document.querySelector('form[data-form=hearing]'));
    const action=target.dataset.action;
    if(action==='entry'){if(!entryValues.has(target.dataset.entry)||admin())return;pendingEntry=target.dataset.entry;void run(()=>applyEntry({initializing:true}));return;}
    if(action==='all-video-tools'){document.querySelectorAll('.video-accordion').forEach(panel=>{panel.hidden=false;});return;}
    if(action==='jump'){const node=document.getElementById(target.dataset.target);if(node){if(!admin()&&target.dataset.target?.startsWith('video-'))document.querySelectorAll('.video-accordion').forEach(panel=>{panel.hidden=!panel.contains(node);});let ancestor=node.closest?.('details');while(ancestor){ancestor.open=true;ancestor=ancestor.parentElement?.closest?.('details');}node.scrollIntoView?.({behavior:'smooth',block:'start'});node.focus?.({preventScroll:true});}return;}
    if(action==='filter'){state.filter=target.dataset.filter;void run(()=>loadList());return;}
    if(action==='guide'){guideFrom=document.querySelector('form[data-form=repeat]')&&repeatDraft?'repeat':document.querySelector('form[data-form=inquiry]')?'new':'list';renderGuide();window.scrollTo?.(0,0);return;}
    if(action==='guide-back'){if(guideFrom==='list'){void run(()=>loadList());return;}if(guideFrom==='repeat'&&repeatDraft)renderRepeat();else renderNew();window.scrollTo?.(0,0);return;}
    if(action==='new'){captureInquiry(document.querySelector('form[data-form=inquiry]'));heading();renderNew();return;}
    if(action==='add-repeat-item'){if(repeatDraft&&repeatDraft.items.length<repeatItemMax){repeatDraft.items.push({type:'',count:'1',countMore:''});renderRepeat();[...document.querySelectorAll('[data-repeat-item]')].pop()?.querySelector('select')?.focus();}return;}
    if(action==='remove-repeat-item'){const rows=[...document.querySelectorAll('[data-repeat-item]')],at=rows.indexOf(target.closest('[data-repeat-item]'));if(repeatDraft&&at>0){repeatDraft.items.splice(at,1);renderRepeat();}return;}
    if(action==='video-batch'){try{applyVideoBatch(target.closest('form'));const details=target.closest('form').querySelector('[data-video-details]');details.querySelector('summary').textContent=`動画ごとの名前・種類・尺・指示（${$('inquiry-videos').children.length}本）`;details.open=true;notice('動画の入力欄を用意しました。');}catch(error){notice(errorText(error),true);}return;}
    if(action==='add-video'){const rows=$('inquiry-videos');if(rows.children.length>=1000){notice('1000本を超えるご依頼は、公式LINEで個別に受け付けます。',true);return;}const type=target.closest('form').querySelector('[name=bulkType]').value;if(!['short','long','opening','ending'].includes(type)){notice('先に主な動画の種類を選んでください。',true);return;}rows.insertAdjacentHTML('beforeend',inquiryRow(rows.children.length+1,{type}));rows.lastElementChild.querySelector('input').focus();syncVideoCount(target.closest('form'));return;}
    if(action==='remove-video'){const rows=$('inquiry-videos');if(rows.children.length===1){notice('相談する動画を1本以上入力してください。',true);return;}target.closest('[data-video-row]').remove();[...rows.children].forEach((row,i)=>row.querySelector('legend').textContent=`動画 ${i+1}`);syncVideoCount(target.closest('form'));return;}
    run(async()=>{
      if(action==='drive-health'){await checkDriveHealth();}
      else if(action==='drive-root-provision'){await provisionDriveRoot();}
      else if(action==='notifications'){await loadNotifications();heading();}
      else if(action==='notify-send'){
        const i=Number(target.dataset.index),n=notificationItems[i];
        if(!n||!$(`notify-check-${i}`)?.checked)throw Error('宛先と全文を確認し、送信の承認にチェックしてください。');
        await api(`/api/notifications/${encodeURIComponent(n.eventId)}/${n.status==='approval_required'?'approve':'retry'}`,{method:'POST',body:JSON.stringify({hash:n.hash,confirm:true})});await loadNotifications();notice('送信処理を受け付けました。通知を更新して結果をご確認ください。');
      }
      else if(action==='list'){listPurpose='orders';await loadList();heading();}
      else if(action==='page-next'&&state.nextCursor){await loadList({cursor:state.nextCursor,previous:[...state.previousCursors,state.pageCursor]});heading();}
      else if(action==='page-previous'&&state.previousCursors.length){const previous=state.previousCursors.slice();const cursor=previous.pop();await loadList({cursor,previous});heading();}
      else if(action==='repeat-order'){const data=await api(`/api/orders/${encodeURIComponent(target.dataset.id)}`);prepareRepeatDraft(data.order);heading();}
      else if(action==='unmark-repeat'){await mutateOrder('mark_repeat_order',{repeat:false});}
      else if(action==='customers'){await loadCustomers();heading();}
      else if(action==='reconcile'){state.view='reconcile';state.reconcile=null;renderReconcile();heading();}
      else if(action==='reconcile-apply'){await applyReconcile(Number(target.dataset.index));}
      else if(action==='invoice-issue'){const id=state.order.id,r=await api(`/api/orders/${encodeURIComponent(id)}/invoice`,{method:'POST',body:'{}'});await loadComms(id);notice(r.created?`請求書 ${r.invoice.number} を発行しました。${r.notice?.status==='accepted'?'お客様のLINEにも知らせました。':'お客様へのLINE通知は送れませんでした（'+(r.notice?.detail||'設定を確認してください')+'）。'}`:'この見積もりの請求書は発行済みです。',r.created&&r.notice?.status!=='accepted');}
      else if(action==='invoice-view'){if(state.comms?.invoice){state.view='invoice';$('content').innerHTML=invoiceSheet(state.comms.invoice);heading();}}
      else if(action==='invoice-print'){printInvoice();}
      else if(action==='card-checkout'){const o=state.order;const data=await api(`/api/orders/${encodeURIComponent(o.id)}/card-checkout`,{method:'POST',body:'{}'});if(data.paid){await loadOrder(o.id);heading();notice(cardResultText('paid'),false,o.id);}else if(typeof data.url==='string'&&data.url.startsWith('https://checkout.stripe.com/')){notice('カード決済の画面（Stripe）へ移動します。');globalThis.location.href=data.url;}else throw Error('カード決済の画面を開けませんでした。時間をおいてお試しいただくか、銀行振込をご利用ください。');}
      else if(action==='card-refresh'){const o=state.order;const data=await api(`/api/orders/${encodeURIComponent(o.id)}/card-confirm`,{method:'POST',body:JSON.stringify({sessionId:target.dataset.session})});await loadOrder(o.id);heading();notice(cardResultText(data.status),data.status==='mismatch',o.id);}
      else if(action==='invoice-back'){await loadOrder(state.order.id);heading();}
      else if(action==='repeat-pick'){listPurpose='additional';state.filter='all';await loadList();heading();}
      else if(action==='open'){await loadOrder(target.dataset.id);heading();}
      else if(action==='materials-refresh'){await loadMaterials(state.order.id);}
      else if(action==='refresh'){if(state.view==='detail')await loadOrder(state.order.id);else{await loadList();if(admin())loadOpsStatus();else loadPackStatus();}notice('最新情報を表示しました。');}
      else if(action==='logout'){if(embedded){mountOptions.onClose?.();return;}await api('/api/logout',{method:'POST',body:'{}'});requests.clear();state.orders=[];state.order=null;state.materials=null;materialsGeneration++;await loginScreen();notice('ログアウトしました。');}
      else if(action==='command'){const type=target.dataset.command,payload={};if(target.dataset.video)payload.videoId=target.dataset.video;if(type==='report_payment')payload.quoteVersion=latest(state.order.quotes).version;await mutateOrder(type,payload);}
    });
  });
  document.addEventListener('input',event=>{const row=event.target.closest('[data-video-row]');if(row&&event.target.name==='title')row.dataset.autoTitle='false';captureInquiry(event.target.closest('form'));captureRepeat(event.target.closest('form'));captureHearingDraft(event.target.closest('form'));if(event.target.id==='search'){state.search=event.target.value;listLoadGeneration++;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(state.view==='list')void loadList({keepControls:true}).catch(error=>notice(errorText(error),true));},300);}if(event.target.closest('[data-quote-video]')||['discountPercent','discountReason','trialVideo'].includes(event.target.name))updatePrices();if(event.target.closest('[data-form=settlement]'))updateSettlementPreview();});
  document.addEventListener('change',event=>{const row=event.target.closest('[data-video-row]');if(row&&event.target.name==='type')row.dataset.customType='true';if(event.target.name==='bulkType'&&event.target.value){try{applyVideoBatch(event.target.closest('form'));}catch(error){notice(errorText(error),true);}}if(event.target.name==='count'&&event.target.closest('[data-repeat-item]')){const more=event.target.closest('[data-repeat-item]').querySelector('[data-count-more]');if(more)more.hidden=event.target.value!=='more';}captureInquiry(event.target.closest('form'));captureRepeat(event.target.closest('form'));captureHearingDraft(event.target.closest('form'));if(event.target.id==='filter'){state.filter=event.target.value;void run(()=>loadList());}});
  // Public legal links open once per page load, without requiring a session.
  // Rendering a form or closing the dialog must not open it again.
  const initialLegal = !embedded&&globalThis.location?.search ? new URLSearchParams(globalThis.location.search).get('legal') : null;
  if (initialLegal === 'privacy' || initialLegal === 'terms') {
    const initialDialog = document.getElementById('legal-' + initialLegal);
    if (initialDialog && !initialDialog.open) initialDialog.showModal();
  }
  initialize();
  return {dispose(){disposed=true;controller?.abort();globalThis.clearInterval?.(refreshTimer);clearTimeout(searchTimer);listLoadGeneration++;materialsGeneration++;requests.clear();hearingDrafts.clear();inquiryDraft=null;repeatDraft=null;state.user=null;state.order=null;state.orders=[];state.materials=null;}};
}};
if(!globalThis.document?.currentScript?.hasAttribute('data-mount-only'))globalThis.MonoEditingIntake.mount();
