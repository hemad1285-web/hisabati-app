(function(){
'use strict';
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const F=HC.fmt;
const STORES=['projects','accounts','categories','txs','liabs','audit','receipts'];
const COUNT_STORES=STORES.filter(s=>s!=='audit');
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
let S={projects:[],accounts:[],categories:[],txs:[],liabs:[],audit:[]};
let META={};
let view='home',scope='all',rep={kind:'month',anchor:Date.now(),acc:''},txf={type:'',q:''};
let db;
/* ---------- IndexedDB ---------- */
function open(){return new Promise((res,rej)=>{
  const r=indexedDB.open('hisabati',1);
  r.onupgradeneeded=()=>{const d=r.result;STORES.forEach(s=>d.createObjectStore(s,{keyPath:'id'}));d.createObjectStore('meta',{keyPath:'k'});};
  r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
function tx(stores,mode){return db.transaction(stores,mode);}
function done(t){return new Promise((res,rej)=>{t.oncomplete=()=>res();t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error);});}
function getAll(store){return new Promise((res,rej)=>{const r=tx(store,'readonly').objectStore(store).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function put(store,obj){const t=tx(store,'readwrite');t.objectStore(store).put(obj);await done(t);}
async function del(store,id){const t=tx(store,'readwrite');t.objectStore(store).delete(id);await done(t);}
async function putMeta(k,v){META[k]=v;await put('meta',{k:k,v:v});}
async function loadAll(){
  for(const s of STORES.filter(x=>x!=='receipts'))S[s]=await getAll(s);
  const m=await getAll('meta');
  META={};m.forEach(x=>META[x.k]=x.v);
  await migrateOpening();
}
/* one-time, non-destructive: old opening balances (saved as capital_in) become type 'opening'. Originals kept in meta + audit; idempotent. */
async function migrateOpening(){
  const old=S.txs.filter(HC.isLegacyOpening);
  if(!old.length)return;
  const prev=(META.openingMigration&&META.openingMigration.orig)||[];
  await putMeta('openingMigration',{at:Date.now(),orig:prev.concat(clone(old))});
  for(const t of old){
    const before=clone(t);t.type='opening';t.migratedFrom='capital_in';
    await put('txs',t);await log('update','tx',t.id,before,clone(t),'ترحيل: رصيد افتتاحي من رأس مال إلى بند مستقل');
  }
}
/* ---------- audit ---------- */
async function log(action,entity,id,before,after,note){
  const e={id:uid(),ts:Date.now(),action,entity,ref:id,before:before||null,after:after||null,note:note||''};
  S.audit.push(e);await put('audit',e);
}
const ACT={create:'إضافة',update:'تعديل',delete:'حذف',pay:'سداد/تحصيل',confirm:'تأكيد',import:'استيراد',wipe:'مسح',archive:'أرشفة'};
const ENT={tx:'عملية',project:'مشروع',account:'حساب',category:'تصنيف',liab:'التزام',data:'البيانات'};
const clone=o=>o?JSON.parse(JSON.stringify(o)):null;
/* ---------- seed ---------- */
async function seed(){
  for(const n of ['الدراع بايظ','MEDAD','شخصي']){
    const p={id:uid(),name:n,archived:false,created:Date.now()};S.projects.push(p);await put('projects',p);
    const a={id:uid(),projectId:p.id,name:'الخزنة (كاش)'};S.accounts.push(a);await put('accounts',a);
  }
  const E=['إنشاءات','تشطيبات','مشتريات','رواتب وأجور','إيجارات','كهرباء ومرافق','صيانة','تسويق','تشغيل','مصروفات أخرى'];
  const I=['مبيعات يومية','خدمات','إيراد آخر'];
  for(const n of E){const c={id:uid(),kind:'expense',name:n};S.categories.push(c);await put('categories',c);}
  for(const n of I){const c={id:uid(),kind:'income',name:n};S.categories.push(c);await put('categories',c);}
  await putMeta('seeded',1);
}
/* ---------- helpers ---------- */
const proj=id=>S.projects.find(p=>p.id===id);
const acct=id=>S.accounts.find(a=>a.id===id);
const cat=id=>S.categories.find(c=>c.id===id);
const activeProjects=()=>S.projects.filter(p=>!p.archived);
const pName=id=>(proj(id)||{name:'؟'}).name;
const aName=id=>{const a=acct(id);return a?pName(a.projectId)+' · '+a.name:'؟';};
const DF=new Intl.DateTimeFormat('ar-EG-u-nu-latn',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
const DD=new Intl.DateTimeFormat('ar-EG-u-nu-latn',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const DM=new Intl.DateTimeFormat('ar-EG-u-nu-latn',{month:'long',year:'numeric'});
const fdt=ts=>DF.format(new Date(ts));
const toInput=ts=>{const d=new Date(ts);return d.getFullYear()+'-'+HC.pad(d.getMonth()+1)+'-'+HC.pad(d.getDate())+'T'+HC.pad(d.getHours())+':'+HC.pad(d.getMinutes());};
const fromInput=v=>new Date(v).getTime();
function toast(m){const t=$('#toast');t.textContent=m;t.style.opacity=1;clearTimeout(toast.t);toast.t=setTimeout(()=>t.style.opacity=0,2200);}
const sc=()=>scope==='all'?null:scope;
const egp=p=>F(p)+' ج.م';
/* ---------- sheets ---------- */
let sheetResolve=null;
function sheet(html){$('#sheetroot').innerHTML='<div class="sheet-bg" data-act="sheet-bg"><div class="sheet" role="dialog">'+html+'</div></div>';}
function closeSheet(){$('#sheetroot').innerHTML='';}
function confirmSheet(title,msg,ok,danger){
  return new Promise(res=>{
    sheet('<h3>'+esc(title)+'</h3><p class="sub">'+esc(msg)+'</p><div class="row"><button class="btn" data-act="c-no">إلغاء</button><button class="btn '+(danger?'danger':'pri')+'" data-act="c-yes">'+esc(ok)+'</button></div>');
    sheetResolve=v=>{sheetResolve=null;closeSheet();res(v);};
  });
}
function askText(title,label,value,ok,type){
  return new Promise(res=>{
    sheet('<h3>'+esc(title)+'</h3><label>'+esc(label)+'</label><input id="ask-i" '+(type==='password'?'type="password" autocomplete="off"':'type="text"')+' value="'+esc(value||'')+'"><div class="row"><button class="btn" data-act="a-no">إلغاء</button><button class="btn pri" data-act="a-yes">'+esc(ok||'حفظ')+'</button></div>');
    sheetResolve=v=>{const val=$('#ask-i')?$('#ask-i').value.trim():'';sheetResolve=null;closeSheet();res(v?val:null);};
  });
}
function err(el,msg){let e=el.querySelector('.err');if(!e){e=document.createElement('div');e.className='err';const rows=el.querySelectorAll('.row');rows[rows.length-1].before(e);}e.textContent=msg;}
/* ---------- render ---------- */
const TABS=[['home','◧','الرئيسية'],['tx','⇅','العمليات'],['rep','▤','التقارير'],['liab','⏱','الالتزامات'],['more','☰','المزيد']];
const TABOF={projects:'more',cats:'more',backup:'more',audit:'more'};
function render(){
  if(scope!=='all'&&!activeProjects().find(p=>p.id===scope))scope='all';
  const cur=TABOF[view]||view;
  $('#tabs').innerHTML=TABS.map(t=>'<a href="#" data-act="tab" data-v="'+t[0]+'" class="'+(cur===t[0]?'on':'')+'"><span>'+t[1]+'</span>'+t[2]+'</a>').join('');
  const m={home:vHome,tx:vTx,rep:vRep,liab:vLiab,more:vMore,projects:vProjects,cats:vCats,backup:vBackup,audit:vAudit}[view]||vHome;
  $('#app').innerHTML=m();
}
function scopeSelect(){
  return '<select id="scope" aria-label="المشروع"><option value="all">كل المشاريع (كل مشروع منفصل)</option>'+activeProjects().map(p=>'<option value="'+p.id+'"'+(scope===p.id?' selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select>';
}
function head(title,extra){return '<div class="top"><h1>'+title+'</h1></div>'+(extra?'<div style="margin-bottom:14px">'+extra+'</div>':'');}
function fab(){return '<button class="fab" data-act="add-tx" aria-label="إضافة عملية">+</button>';}
function txTitle(t){
  const c=cat(t.categoryId);
  if(t.type==='transfer')return 'تحويل: '+aName(t.accountId)+' ← '+aName(t.toAccountId);
  return t.party||(c&&c.name)||HC.TYPES[t.type];
}
const SIGN={income:'+',expense:'-',transfer:'⇄',capital_in:'+',capital_out:'-',opening:'+'};
const CLS={income:'pos',expense:'neg',transfer:'mid',capital_in:'cap',capital_out:'cap',opening:'cap'};
function txRow(t){
  const rem=t.type==='income'?HC.remOf(t):0;
  const c=cat(t.categoryId);
  return '<button class="trow" data-act="tx-open" data-id="'+t.id+'"><span class="ico '+CLS[t.type]+'">'+SIGN[t.type]+'</span><span class="tb"><span class="t">'+esc(txTitle(t))+'</span><span class="meta"><span class="chip">'+HC.TYPES[t.type]+'</span>'+
    '<span class="chip area">'+esc(pName(t.projectId))+'</span>'+(c?'<span class="chip">'+esc(c.name)+'</span>':'')+
    (t.status==='pending'?'<span class="chip important">غير مؤكدة</span>':'')+(rem>0?'<span class="chip urgent">متبقي '+F(rem)+'</span>':'')+(t.receiptId?'<span class="chip">🧾</span>':'')+
    '<span class="chip">'+fdt(t.ts)+'</span></span></span><span class="amt '+CLS[t.type]+'" dir="ltr">'+(t.type==='expense'||t.type==='capital_out'?'-':t.type==='income'||t.type==='capital_in'||t.type==='opening'?'+':'')+F(t.amount)+'</span></button>';
}
function monthStat(pid,off){
  const a=HC.shift('month',Date.now(),off),r=HC.range('month',a);
  return Object.assign({label:DM.format(new Date(a))},HC.totals(S,pid,r[0],r[1]));
}
function vHome(){
  const pid=sc();
  let h=head('حساباتي',scopeSelect());
  if(!S.txs.length&&!S.liabs.length){
    return h+'<div class="welcome" id="welcome"><div class="bigico">ح</div><b>أهلاً بيك في حساباتي</b><p class="sub">لسه مفيش أي عمليات. سجّل أول إيراد أو مصروف أو رأس مال، وكل الأرقام هتتحسب لوحدها من اللي تسجله.</p><button class="add-btn" data-act="add-tx">＋ أضف أول عملية</button><p class="sub" style="margin-top:14px">بياناتك على جهازك بس، ومفيش أي حاجة بتتبعت لأي خادم.</p></div>';
  }
  if(!pid){
    const pend0=S.txs.filter(t=>t.status==='pending').length;
    h+='<p class="sub">كل مشروع بحسابه المنفصل. الأرصدة مش مدمجة. اختار مشروع لتفاصيل لوحة التحكم.</p><div class="list">'+activeProjects().map(p=>{const q=HC.totals(S,p.id,null,null);return '<button class="card pcard" data-act="pick-project" data-id="'+p.id+'" style="text-align:start;width:100%;color:var(--ink)"><b>'+esc(p.name)+'</b><div class="grid2" style="margin-top:8px"><div><span class="sub">الرصيد الحالي</span><div dir="ltr">'+F(HC.liquidity(S,p.id))+'</div></div><div><span class="sub">إجمالي رأس المال</span><div class="cap" dir="ltr">'+F(q.capitalIn-q.capitalOut)+'</div></div><div><span class="sub">رصيد افتتاحي</span><div class="cap" dir="ltr">'+F(q.opening)+'</div></div><div><span class="sub">الإيرادات</span><div class="pos" dir="ltr">'+F(q.revenue)+'</div></div><div><span class="sub">المصروفات</span><div class="neg" dir="ltr">'+F(q.expenses)+'</div></div></div><div class="sub" style="margin-top:8px">صافي الربح: <b dir="ltr" class="'+(q.net<0?'neg':'pos')+'">'+F(q.net)+'</b> ج.م · الالتزامات: <span dir="ltr">'+F(HC.dueTotal(S,p.id))+'</span> ج.م</div></button>';}).join('')+'</div>';
    if(pend0)h+='<button class="banner" style="width:100%;text-align:start;margin-top:10px" data-act="goto-pending">'+pend0+' عملية غير مؤكدة (غير محسوبة). راجعها</button>';
    const last0=S.txs.slice().sort((a,b)=>b.ts-a.ts).slice(0,5);
    return h+'<h2>آخر العمليات المالية</h2><div class="list">'+last0.map(txRow).join('')+'</div>'+fab();
  }
  const ps=[proj(pid)];
  const liq=ps.reduce((s,p)=>s+HC.liquidity(S,p.id),0);
  const T=HC.totals(S,pid,null,null);
  const due=HC.dueTotal(S,pid),rec=HC.receivables(S,pid);
  h+='<div class="stat hero"><span class="sub">الرصيد الحالي (السيولة)</span><b dir="ltr" id="d-liq">'+F(liq)+'</b><span class="sub">ج.م</span></div>';
  h+='<div class="card" style="margin-top:10px"><span class="sub">إجمالي رأس المال (الإيداعات - المسحوبات)</span> <b dir="ltr" id="d-cap" class="cap">'+F(T.capitalIn-T.capitalOut)+'</b> ج.م</div>';
  h+='<div class="card" style="margin-top:10px"><span class="sub">الرصيد الافتتاحي (مش رأس مال ومش إيراد)</span> <b dir="ltr" id="d-open" class="cap">'+F(T.opening)+'</b> ج.م</div>';
  h+='<div class="grid2" style="margin-top:10px">'+
   '<div class="stat"><span class="sub">إجمالي الإيرادات</span><b class="pos" id="d-rev" dir="ltr">'+F(T.revenue)+'</b></div>'+
   '<div class="stat"><span class="sub">إجمالي المصروفات</span><b class="neg" id="d-exp" dir="ltr">'+F(T.expenses)+'</b></div>'+
   '<div class="stat"><span class="sub">صافي الربح</span><b class="'+(T.net<0?'neg':'pos')+'" id="d-net" dir="ltr">'+F(T.net)+'</b></div>'+
   '<div class="stat"><span class="sub">الالتزامات المستحقة</span><b class="'+(due?'amb':'')+'" id="d-due" dir="ltr">'+F(due)+'</b></div></div>';
  if(rec)h+='<div class="card" style="margin-top:10px"><span class="sub">إيرادات لسه متحصلتش</span> <b dir="ltr" id="d-rec">'+F(rec)+'</b> ج.م</div>';
  const pend=S.txs.filter(t=>t.status==='pending'&&t.projectId===pid).length;
  if(pend)h+='<button class="banner" style="width:100%;text-align:start;margin-top:10px" data-act="goto-pending">'+pend+' عملية غير مؤكدة (غير محسوبة في الأرقام). راجعها</button>';
  const m0=monthStat(pid,0),m1=monthStat(pid,-1);
  const mx=Math.max(m0.revenue,m0.expenses,m1.revenue,m1.expenses,1);
  const bar=(v,hi)=>'<i class="'+(hi?'hi':'')+'" style="height:'+Math.max(4,Math.round(v/mx*100))+'%"></i>';
  h+='<h2>ملخص الأداء الشهري</h2><div class="card"><div class="sub">'+esc(m0.label)+' مقابل '+esc(m1.label)+'</div><div class="chart">'+
    '<div>'+bar(m1.revenue)+'<span>إيراد سابق</span></div><div>'+bar(m0.revenue,1)+'<span>إيراد الشهر</span></div><div>'+bar(m1.expenses)+'<span>مصروف سابق</span></div><div>'+bar(m0.expenses,1)+'<span>مصروف الشهر</span></div></div>'+
    '<div class="sub" style="margin-top:8px">صافي الشهر: <b dir="ltr" class="'+(m0.net<0?'neg':'pos')+'">'+F(m0.net)+'</b> ج.م</div></div>';
  const last=S.txs.filter(t=>pid==null||t.projectId===pid).sort((a,b)=>b.ts-a.ts).slice(0,5);
  h+='<h2>آخر العمليات المالية</h2><div class="list">'+(last.length?last.map(txRow).join(''):'<div class="empty">مفيش عمليات</div>')+'</div>';
  return h+fab();
}
function vTx(){
  const pid=sc();
  let list=S.txs.filter(t=>(pid==null||t.projectId===pid)&&(!txf.type||t.type===txf.type));
  const q=txf.q.trim();
  if(q)list=list.filter(t=>(txTitle(t)+' '+(t.desc||'')+' '+(t.party||'')).includes(q));
  list.sort((a,b)=>b.ts-a.ts);
  const pend=list.filter(t=>t.status==='pending');
  const incomplete=list.filter(t=>t.status!=='pending'&&(t.type==='income'||t.type==='expense')&&!t.categoryId);
  const rest=list.filter(t=>!pend.includes(t)&&!incomplete.includes(t));
  let h=head('العمليات',scopeSelect());
  h+='<input type="text" id="q" placeholder="بحث في العمليات" value="'+esc(txf.q)+'" style="margin-bottom:10px">';
  h+='<div class="seg wrapseg">'+[['','الكل'],['income','إيراد'],['expense','مصروف'],['transfer','تحويل'],['capital_in','رأس مال'],['opening','رصيد افتتاحي']].map(x=>'<button data-act="tf" data-v="'+x[0]+'" class="'+(txf.type===x[0]?'on':'')+'">'+x[1]+'</button>').join('')+'</div>';
  if(pend.length)h+='<h2 id="pend">غير مؤكدة (غير محسوبة)</h2><div class="list" id="l-pend">'+pend.map(txRow).join('')+'</div>';
  if(incomplete.length)h+='<h2>ناقصة (بدون تصنيف، محسوبة)</h2><div class="list" id="l-inc">'+incomplete.map(txRow).join('')+'</div>';
  h+='<h2>كل العمليات</h2><div class="list" id="l-all">'+(rest.length?rest.map(txRow).join(''):'<div class="empty"><b>مفيش عمليات</b>دوس + لإضافة أول عملية</div>')+'</div>';
  return h+fab();
}
function vLiab(){
  const pid=sc();
  const L=S.liabs.filter(l=>pid==null||l.projectId===pid).sort((a,b)=>(a.due||'9')<(b.due||'9')?-1:1);
  const R=S.txs.filter(t=>t.type==='income'&&HC.confirmed(t)&&HC.remOf(t)>0&&(pid==null||t.projectId===pid));
  const ST={paid:'مسدد',overdue:'متأخر',partial:'مسدد جزئيًا',unpaid:'غير مسدد'};
  let h=head('الالتزامات',scopeSelect());
  h+='<button class="add-btn" data-act="add-liab">＋ تسجيل التزام</button>';
  h+='<div class="card" style="margin-top:10px"><span class="sub">إجمالي المستحق</span> <b dir="ltr">'+F(HC.dueTotal(S,pid))+'</b> ج.م<div class="sub">الالتزامات منفصلة عن المصروفات، والسداد بيخصم من السيولة بس.</div></div>';
  h+='<h2>الالتزامات</h2><div class="list">'+(L.length?L.map(l=>{const s=HC.liabStatus(l);return '<button class="trow" data-act="liab-open" data-id="'+l.id+'"><span class="ico '+(s==='paid'?'pos':s==='overdue'?'neg':'mid')+'">⏱</span><span class="tb"><span class="t">'+esc(l.creditor)+'</span><span class="meta"><span class="chip area">'+esc(pName(l.projectId))+'</span><span class="chip '+(s==='overdue'?'late':'')+'">'+ST[s]+'</span>'+(l.due?'<span class="chip">استحقاق '+esc(l.due)+'</span>':'')+'<span class="chip">مدفوع '+F(HC.liabPaid(l))+'</span></span></span><span class="amt" dir="ltr">'+F(HC.liabRem(l))+'</span></button>';}).join(''):'<div class="empty"><b>مفيش التزامات</b></div>')+'</div>';
  h+='<h2>مقبوضات متبقية (إيرادات لسه متحصلتش)</h2><div class="list">'+(R.length?R.map(txRow).join(''):'<div class="empty">مفيش متبقي</div>')+'</div>';
  return h;
}
function vRep(){
  const pid=sc();
  const kinds=[['day','يومي'],['week','أسبوعي'],['month','شهري'],['acc','كشف حساب']];
  let h=head('التقارير',scopeSelect());
  h+='<div class="seg wrapseg">'+kinds.map(k=>'<button data-act="rk" data-v="'+k[0]+'" class="'+(rep.kind===k[0]?'on':'')+'">'+k[1]+'</button>').join('')+'</div>';
  if(rep.kind==='acc'){
    const accs=S.accounts.filter(a=>(pid==null||a.projectId===pid)&&proj(a.projectId));
    if(!accs.length)return h+'<div class="empty">مفيش حسابات</div>';
    if(!accs.find(a=>a.id===rep.acc))rep.acc=accs[0].id;
    h+='<label>الحساب</label><select id="racc">'+accs.map(a=>'<option value="'+a.id+'"'+(a.id===rep.acc?' selected':'')+'>'+esc(aName(a.id))+'</option>').join('')+'</select>';
    const st=HC.statement(S,rep.acc);
    h+='<div class="card" style="margin-top:12px">الرصيد الحالي (محسوب من العمليات): <b dir="ltr" id="accbal">'+F(HC.balance(S,rep.acc))+'</b> ج.م</div><h2>كشف حركة الحساب</h2>';
    h+=st.length?'<div class="list" id="stmt">'+st.slice().reverse().map(e=>'<div class="card srow"><div><b>'+esc(e.label)+'</b><div class="sub">'+fdt(e.ts)+'</div></div><div style="text-align:end"><div dir="ltr" class="'+(e.delta<0?'neg':'pos')+'">'+(e.delta<0?'':'+')+F(e.delta)+'</div><div class="sub" dir="ltr">رصيد '+F(e.balance)+'</div></div></div>').join('')+'</div>':'<div class="empty">مفيش حركة على الحساب</div>';
    return h;
  }
  const r=HC.range(rep.kind,rep.anchor),f=r[0],t=r[1];
  const label=rep.kind==='day'?DD.format(new Date(f)):rep.kind==='week'?'من '+DD.format(new Date(f))+' إلى '+DD.format(new Date(t-1)):DM.format(new Date(f));
  h+='<div class="navrow"><button class="back" data-act="rprev" aria-label="السابق">›</button><b id="replabel">'+esc(label)+'</b><button class="back" data-act="rnext" aria-label="التالي">‹</button></div>';
  const ps=pid?[proj(pid)]:activeProjects();
  const block=p=>{
    const T=HC.totals(S,p.id,f,t),mx=Math.max(T.revenue,T.expenses,1);
    const cats=HC.byCategory(S,p.id,f,t),tot=cats.reduce((s,c)=>s+c.amount,0);
    return '<div class="card rblock" data-pid="'+p.id+'"><b>'+esc(p.name)+'</b>'+
     '<div class="grid2" style="margin-top:8px"><div><span class="sub">الإيرادات</span><div class="pos r-rev" dir="ltr">'+F(T.revenue)+'</div></div><div><span class="sub">المصروفات</span><div class="neg r-exp" dir="ltr">'+F(T.expenses)+'</div></div>'+
     '<div><span class="sub">الصافي</span><div class="r-net '+(T.net<0?'neg':'pos')+'" dir="ltr">'+F(T.net)+'</div></div><div><span class="sub">المقبوض فعليًا</span><div dir="ltr">'+F(T.collected)+'</div></div>'+
     '<div><span class="sub">سداد التزامات</span><div dir="ltr">'+F(T.liabPaid)+'</div></div><div><span class="sub">رأس مال (داخل / خارج)</span><div dir="ltr">'+F(T.capitalIn)+' / '+F(T.capitalOut)+'</div></div><div><span class="sub">رصيد افتتاحي</span><div dir="ltr">'+F(T.opening)+'</div></div></div>'+
     '<div class="sub" style="margin-top:10px">مقارنة الإيرادات بالمصروفات</div><div class="cmp"><i class="g" style="width:'+Math.round(T.revenue/mx*100)+'%"></i></div><div class="cmp"><i class="r" style="width:'+Math.round(T.expenses/mx*100)+'%"></i></div>'+
     '<div class="sub" style="margin-top:10px">توزيع المصروفات</div>'+(cats.length?cats.map(c=>{const cc=cat(c.categoryId);return '<div class="dist"><span>'+esc(cc?cc.name:'بدون تصنيف')+'</span><span dir="ltr">'+F(c.amount)+' ('+Math.round(c.amount/tot*100)+'%)</span></div><div class="bar"><i style="width:'+Math.round(c.amount/tot*100)+'%"></i></div>';}).join(''):'<div class="sub">مفيش مصروفات</div>')+'</div>';
  };
  h+=ps.map(block).join('');
  const rows=S.txs.filter(x=>HC.confirmed(x)&&(pid==null||x.projectId===pid)&&x.ts>=f&&x.ts<t).sort((a,b)=>a.ts-b.ts);
  h+='<h2>عمليات الفترة</h2><div class="list">'+(rows.length?rows.map(txRow).join(''):'<div class="empty">مفيش عمليات في الفترة</div>')+'</div>';
  return h;
}
function vMore(){
  return head('المزيد')+'<div class="menu">'+
   '<button data-act="goto" data-v="projects">المشاريع والحسابات<span class="sub">'+activeProjects().length+' مشروع</span></button>'+
   '<button data-act="goto" data-v="cats">التصنيفات<span class="sub">قابلة للتعديل</span></button>'+
   '<button data-act="goto" data-v="backup">النسخ الاحتياطي<span class="sub">'+(META.lastBackup?'آخر نسخة '+fdt(META.lastBackup):'لم تؤخذ نسخة')+'</span></button>'+
   '<button data-act="goto" data-v="audit">سجل التعديلات<span class="sub">'+S.audit.length+'</span></button></div>'+
   '<p class="sub">HISABATI · ORTI APPS · الإصدار 1.1. البيانات محفوظة على هذا الجهاز فقط.</p>';
}
function back(){return '<button class="back" data-act="goto" data-v="more" aria-label="رجوع">›</button>';}
function vProjects(){
  let h='<div class="top"><h1>المشاريع</h1>'+back()+'</div><button class="add-btn" data-act="add-project">＋ مشروع جديد</button>';
  S.projects.forEach(p=>{
    const accs=S.accounts.filter(a=>a.projectId===p.id);
    h+='<div class="card" style="margin-top:12px"><div class="pr"><b>'+esc(p.name)+(p.archived?' <span class="chip">مؤرشف</span>':'')+'</b><span><button class="btn small" data-act="ren-project" data-id="'+p.id+'">تعديل</button> <button class="btn small" data-act="arch-project" data-id="'+p.id+'">'+(p.archived?'استرجاع':'أرشفة')+'</button></span></div>'+
     '<div class="sub">سيولة المشروع: <span dir="ltr">'+F(HC.liquidity(S,p.id))+'</span> ج.م</div>'+
     accs.map(a=>'<div class="accrow"><span>'+esc(a.name)+' <span class="sub" dir="ltr">'+F(HC.balance(S,a.id))+'</span></span><span><button class="btn small" data-act="open-bal" data-id="'+a.id+'">رصيد افتتاحي</button> <button class="btn small" data-act="ren-acc" data-id="'+a.id+'">تعديل</button></span></div>').join('')+
     '<button class="btn small" style="margin-top:10px" data-act="add-acc" data-id="'+p.id+'">＋ حساب (كاش / بنك / إنستاباي)</button></div>';
  });
  return h;
}
function vCats(){
  const sect=(k,t)=>'<h2>'+t+'</h2><div class="list">'+S.categories.filter(c=>c.kind===k).map(c=>'<div class="card accrow"><span>'+esc(c.name)+'</span><span><button class="btn small" data-act="ren-cat" data-id="'+c.id+'">تعديل</button> <button class="btn small danger" data-act="del-cat" data-id="'+c.id+'">حذف</button></span></div>').join('')+'</div><button class="btn small" style="margin-top:8px" data-act="add-cat" data-v="'+k+'">＋ إضافة</button>';
  return '<div class="top"><h1>التصنيفات</h1>'+back()+'</div>'+sect('expense','تصنيفات المصروفات')+sect('income','مصادر الإيراد');
}
function auditSummary(e){
  const o=e.after||e.before;
  if(e.note)return e.note;
  if(!o)return '';
  if(e.entity==='tx')return HC.TYPES[o.type]+' '+F(o.amount)+' ج.م'+(e.action==='update'&&e.before&&e.before.amount!==o.amount?' (كان '+F(e.before.amount)+')':'');
  if(e.entity==='liab')return o.creditor+' '+F(o.amount)+' ج.م';
  return o.name||'';
}
function vAudit(){
  const A=S.audit.slice().sort((a,b)=>b.ts-a.ts).slice(0,150);
  return '<div class="top"><h1>سجل التعديلات</h1>'+back()+'</div>'+(A.length?'<div class="list" id="auditlist">'+A.map(e=>'<div class="card"><b>'+(ACT[e.action]||e.action)+' · '+(ENT[e.entity]||e.entity)+'</b><div class="sub">'+fdt(e.ts)+'</div><div class="sub">'+esc(auditSummary(e))+'</div></div>').join('')+'</div>':'<div class="empty">السجل فاضي</div>');
}
function vBackup(){
  return '<div class="top"><h1>النسخ الاحتياطي</h1>'+back()+'</div>'+
   '<div class="banner">النسخة فيها كل بياناتك المالية. احفظها في مكان خاص (iCloud / الملفات). ممنوع ترفعها على GitHub أو أي مكان عام.</div>'+
   '<div class="card"><span class="sub">آخر نسخة احتياطية</span><div><b id="lastbk">'+(META.lastBackup?fdt(META.lastBackup):'لم تؤخذ نسخة بعد')+'</b></div></div>'+
   '<div class="menu" style="margin-top:12px"><button data-act="export">تصدير نسخة (ملف)</button><button data-act="share">مشاركة النسخة (حفظ في الملفات)</button><button data-act="import">استيراد نسخة</button>'+(META.preChange&&META.preChange.at&&META.preChange.snap?'<button data-act="undo-import">التراجع عن آخر استبدال ('+esc(fdt(META.preChange.at))+')</button>':'')+'<button data-act="wipe" style="color:var(--red)">مسح كل البيانات</button></div>'+
   '<input type="file" id="impfile" accept=".json,application/json" hidden>';
}
/* ---------- forms ---------- */
function opts(arr,sel,fn){return arr.map(x=>'<option value="'+x.id+'"'+(x.id===sel?' selected':'')+'>'+esc(fn(x))+'</option>').join('');}
const METHODS=['كاش','فيزا','إنستاباي','تحويل بنكي','محفظة إلكترونية','أخرى'];
const TF={type:'expense',orig:{},keepFile:null};
function txForm(t,defType){
  TF.orig=t||{};
  TF.type=(t&&t.type)||defType||'expense';
  TF.pid=(t&&t.projectId)||sc()||(activeProjects()[0]||{}).id;
  drawTx();
}
function drawTx(){
  const t=TF.orig,type=TF.type,editing=!!t.id;
  const cur=id=>{const e=$('#'+id);return e?(e.type==='checkbox'?e.checked:e.value):undefined;};
  const snap={};['f-amt','f-rec','f-ts','f-cat','f-party','f-method','f-desc','f-pend','f-acc','f-to'].forEach(i=>{const v=cur(i);if(v!==undefined)snap[i]=v;});
  if($('#f-proj'))TF.pid=$('#f-proj').value;
  const isT=type==='transfer',isI=type==='income',hasCat=isI||type==='expense';
  const accList=isT?S.accounts.filter(a=>proj(a.projectId)&&(!proj(a.projectId).archived||a.id===t.accountId||a.id===t.toAccountId)):S.accounts.filter(a=>a.projectId===TF.pid);
  const accSel=accList.find(a=>a.id===snap['f-acc'])?snap['f-acc']:(accList.find(a=>a.id===t.accountId)||accList[0]||{}).id;
  const accLabel=a=>isT?pName(a.projectId)+' · '+a.name:a.name;
  const toSel=accList.find(a=>a.id===snap['f-to'])?snap['f-to']:(accList.find(a=>a.id===t.toAccountId&&a.id!==accSel)||accList.find(a=>a.id!==accSel)||{}).id;
  const locked=editing;
  sheet('<h3>'+(editing?'تعديل عملية':'عملية جديدة')+'</h3>'+
   '<div class="seg wrapseg" id="f-type">'+Object.keys(HC.TYPES).map(k=>'<button data-act="f-type" data-v="'+k+'" class="'+(type===k?'on':'')+'"'+(locked&&(k==='income')!==(t.type==='income')?' disabled':'')+'>'+HC.TYPES[k]+'</button>').join('')+'</div>'+
   (isT?'':'<label>المشروع</label><select id="f-proj" data-act="f-proj">'+opts(activeProjects().concat(S.projects.filter(p=>p.archived&&p.id===t.projectId)),TF.pid,p=>p.name)+'</select>')+
   '<label>'+(isT?'من حساب':isI?'حساب الاستلام':type==='capital_in'?'الحساب المستلم':'الحساب')+'</label><select id="f-acc">'+opts(accList,accSel,accLabel)+'</select>'+
   (isT?'<label>إلى حساب</label><select id="f-to">'+opts(accList,toSel,accLabel)+'</select>':'')+
   '<label>المبلغ بالجنيه المصري'+(isI?' (إجمالي الإيراد)':'')+'</label><input type="text" id="f-amt" inputmode="decimal" placeholder="0" value="'+(t.amount?esc(F(t.amount).replace(/,/g,'')):'')+'" dir="ltr">'+
   (isI&&!editing?'<label>المستلم الآن (فاضي = كامل المبلغ، 0 = لسه متحصلش)</label><input type="text" id="f-rec" inputmode="decimal" placeholder="كامل المبلغ" dir="ltr">':'')+
   '<label>التاريخ والوقت</label><input type="datetime-local" id="f-ts" value="'+toInput(t.ts||Date.now())+'">'+
   (hasCat?'<label>'+(isI?'مصدر الإيراد':'التصنيف')+'</label><select id="f-cat"><option value="">— بدون —</option>'+opts(S.categories.filter(c=>c.kind===(isI?'income':'expense')),t.categoryId,c=>c.name)+'</select>':'')+
   (isT?'':'<label>'+(isI?'الجهة / العميل':type==='capital_in'||type==='capital_out'?'الشريك / المصدر':'الجهة / الشخص')+'</label><input type="text" id="f-party" value="'+esc(t.party||'')+'">')+
   '<label>وسيلة الدفع</label><select id="f-method">'+METHODS.map(m=>'<option'+(m===(t.method||'كاش')?' selected':'')+'>'+m+'</option>').join('')+'</select>'+
   '<label>وصف العملية</label><input type="text" id="f-desc" value="'+esc(t.desc||'')+'">'+
   '<label>صورة الفاتورة / الإيصال</label><input type="file" id="f-file" accept="image/*"><div id="f-prev" class="sub">'+(t.receiptId?'🧾 مرفق صورة (اختر صورة جديدة للاستبدال)':'')+'</div>'+
   '<label class="chk2"><input type="checkbox" id="f-pend"'+(t.status==='pending'?' checked':'')+'> عملية غير مؤكدة (متتحسبش في الأرقام لحد ما تأكدها)</label>'+
   '<div class="row"><button class="btn" data-act="sheet-close">إلغاء</button><button class="btn pri" data-act="f-save">'+(editing?'حفظ التعديل':'حفظ')+'</button></div>');
  Object.keys(snap).forEach(i=>{const e=$('#'+i);if(e&&i!=='f-acc'&&i!=='f-to'){if(e.type==='checkbox')e.checked=snap[i];else e.value=snap[i];}});
}
function readFileImg(file){
  return new Promise((res,rej)=>{
    const r=new FileReader();
    r.onload=()=>{const img=new Image();img.onload=()=>{
      const m=1280,k=Math.min(1,m/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);res(c.toDataURL('image/jpeg',0.72));};img.onerror=()=>rej(new Error('img'));img.src=r.result;};
    r.onerror=()=>rej(r.error);r.readAsDataURL(file);});
}
async function saveTxForm(){
  const sh=$('.sheet'),type=TF.type,old=TF.orig,editing=!!old.id;
  const amt=HC.parseMoney($('#f-amt').value);
  if(!amt||amt<=0)return err(sh,'اكتب مبلغ صحيح أكبر من صفر (لحد رقمين بعد العلامة)');
  const tsv=$('#f-ts').value;if(!tsv)return err(sh,'اختار التاريخ والوقت');
  const accountId=$('#f-acc').value;if(!accountId)return err(sh,'مفيش حساب. أضف حساب للمشروع الأول');
  const o={id:old.id||uid(),type,amount:amt,ts:fromInput(tsv),method:$('#f-method').value,desc:$('#f-desc').value.trim(),status:$('#f-pend').checked?'pending':'confirmed'};
  if(type==='transfer'){
    o.toAccountId=$('#f-to').value;o.accountId=accountId;
    if(!o.toAccountId||o.toAccountId===accountId)return err(sh,'اختار حسابين مختلفين للتحويل');
    o.projectId=acct(accountId).projectId;o.party='';
  }else{
    o.projectId=$('#f-proj').value;o.accountId=accountId;o.party=$('#f-party').value.trim();
    if(acct(accountId).projectId!==o.projectId)return err(sh,'الحساب لازم يكون تابع لنفس المشروع');
  }
  if(type==='income'||type==='expense')o.categoryId=$('#f-cat').value||'';
  if(type==='income'){
    if(editing){
      o.payments=old.payments||[];
      if(amt<HC.paidOf(old))return err(sh,'المبلغ أقل من المقبوض فعلًا ('+F(HC.paidOf(old))+')');
    }else{
      const rv=$('#f-rec').value.trim();const r=rv===''?amt:HC.parseMoney(rv);
      if(r==null||r>amt)return err(sh,'المستلم لازم يكون رقم صحيح وميزيدش عن المبلغ');
      o.payments=r>0?[{id:uid(),ts:o.ts,amount:r,accountId}]:[];
    }
  }
  const f=$('#f-file').files[0];
  o.receiptId=old.receiptId||'';
  if(f){try{const url=await readFileImg(f);const rid=uid();await put('receipts',{id:rid,data:url});if(o.receiptId)await del('receipts',o.receiptId);o.receiptId=rid;}catch(e){return err(sh,'تعذر قراءة الصورة');}}
  if(editing){
    const ok=await confirmSheet('تأكيد التعديل','هيتم تعديل العملية وتسجيل التعديل في السجل.','تأكيد التعديل');
    if(!ok)return;
    const i=S.txs.findIndex(x=>x.id===o.id);const before=clone(S.txs[i]);S.txs[i]=o;await put('txs',o);await log('update','tx',o.id,before,o);
  }else{S.txs.push(o);await put('txs',o);await log('create','tx',o.id,null,o);}
  closeSheet();toast('تم الحفظ');render();
}
function txDetail(id){
  const t=S.txs.find(x=>x.id===id);if(!t)return;
  const c=cat(t.categoryId);
  const rows=[['النوع',HC.TYPES[t.type]],['المشروع',pName(t.projectId)],['المبلغ',egp(t.amount)],['التاريخ',fdt(t.ts)]];
  if(t.type==='transfer'){rows.push(['من',aName(t.accountId)],['إلى',aName(t.toAccountId)]);}else rows.push(['الحساب',aName(t.accountId)]);
  if(c)rows.push([t.type==='income'?'المصدر':'التصنيف',c.name]);
  if(t.party)rows.push(['الجهة',t.party]);
  rows.push(['وسيلة الدفع',t.method||'']);
  if(t.desc)rows.push(['الوصف',t.desc]);
  if(t.type==='income')rows.push(['المقبوض',egp(HC.paidOf(t))],['المتبقي',egp(HC.remOf(t))]);
  rows.push(['الحالة',t.status==='pending'?'غير مؤكدة':'مؤكدة']);
  sheet('<h3>تفاصيل العملية</h3>'+rows.map(r=>'<div class="kv"><span class="sub">'+r[0]+'</span><b>'+esc(r[1])+'</b></div>').join('')+
    (t.receiptId?'<div id="rcpt" class="sub">جارٍ تحميل الإيصال…</div>':'')+
    (t.type==='income'&&t.payments&&t.payments.length?'<div class="sub" style="margin-top:8px">الدفعات:</div>'+t.payments.map(p=>'<div class="sub">• '+fdt(p.ts)+' · '+F(p.amount)+' ← '+esc(aName(p.accountId))+'</div>').join(''):'')+
    '<div class="row" style="flex-wrap:wrap">'+(t.type==='income'&&HC.remOf(t)>0&&t.status!=='pending'?'<button class="btn pri" data-act="collect" data-id="'+t.id+'">تحصيل دفعة</button>':'')+
    (t.status==='pending'?'<button class="btn pri" data-act="tx-confirm" data-id="'+t.id+'">تأكيد العملية</button>':'')+
    '<button class="btn" data-act="tx-edit" data-id="'+t.id+'">تعديل</button><button class="btn danger" data-act="tx-del" data-id="'+t.id+'">حذف</button></div><div class="row"><button class="btn" data-act="sheet-close">إغلاق</button></div>');
  if(t.receiptId){
    const r=tx('receipts','readonly').objectStore('receipts').get(t.receiptId);
    r.onsuccess=()=>{const el=$('#rcpt');if(el&&r.result)el.innerHTML='<img class="rcpt" alt="إيصال" src="'+r.result.data+'">';else if(el)el.textContent='الإيصال غير موجود';};
  }
}
function payForm(kind,id){
  const isL=kind==='liab';
  const o=isL?S.liabs.find(x=>x.id===id):S.txs.find(x=>x.id===id);
  const rem=isL?HC.liabRem(o):HC.remOf(o);
  const accs=S.accounts.filter(a=>a.projectId===o.projectId);
  sheet('<h3>'+(isL?'سداد دفعة: '+esc(o.creditor):'تحصيل دفعة')+'</h3><div class="sub">المتبقي: '+egp(rem)+'</div>'+
   '<label>المبلغ</label><input type="text" id="p-amt" inputmode="decimal" dir="ltr" value="'+esc(F(rem).replace(/,/g,''))+'">'+
   '<label>'+(isL?'من حساب':'إلى حساب')+'</label><select id="p-acc">'+opts(accs,accs[0]&&accs[0].id,a=>a.name)+'</select>'+
   '<label>التاريخ والوقت</label><input type="datetime-local" id="p-ts" value="'+toInput(Date.now())+'">'+
   '<div class="row"><button class="btn" data-act="sheet-close">إلغاء</button><button class="btn pri" data-act="p-save" data-kind="'+kind+'" data-id="'+id+'">حفظ</button></div>');
}
async function savePay(kind,id){
  const sh=$('.sheet'),isL=kind==='liab';
  const o=isL?S.liabs.find(x=>x.id===id):S.txs.find(x=>x.id===id);
  const rem=isL?HC.liabRem(o):HC.remOf(o);
  const a=HC.parseMoney($('#p-amt').value);
  if(!a||a<=0)return err(sh,'اكتب مبلغ صحيح');
  if(a>rem)return err(sh,'المبلغ أكبر من المتبقي ('+F(rem)+')');
  if(!$('#p-acc').value)return err(sh,'اختار حساب');
  const before=clone(o);
  o.payments=(o.payments||[]).concat([{id:uid(),ts:fromInput($('#p-ts').value)||Date.now(),amount:a,accountId:$('#p-acc').value}]);
  await put(isL?'liabs':'txs',o);await log('pay',isL?'liab':'tx',o.id,before,o,(isL?'سداد ':'تحصيل ')+F(a)+' ج.م');
  closeSheet();toast('تم');render();
}
function liabForm(l){
  l=l||{};
  const pid0=l.projectId||sc()||(activeProjects()[0]||{}).id;
  sheet('<h3>'+(l.id?'تعديل التزام':'التزام جديد')+'</h3><label>المشروع</label><select id="l-proj">'+opts(activeProjects(),pid0,p=>p.name)+'</select>'+
   '<label>اسم المستحق له</label><input type="text" id="l-cred" value="'+esc(l.creditor||'')+'">'+
   '<label>المبلغ</label><input type="text" id="l-amt" inputmode="decimal" dir="ltr" value="'+(l.amount?esc(F(l.amount).replace(/,/g,'')):'')+'">'+
   '<label>تاريخ الاستحقاق</label><input type="date" id="l-due" value="'+esc(l.due||'')+'">'+
   '<label>ملاحظة</label><input type="text" id="l-note" value="'+esc(l.note||'')+'">'+
   '<div class="row"><button class="btn" data-act="sheet-close">إلغاء</button><button class="btn pri" data-act="l-save" data-id="'+(l.id||'')+'">حفظ</button></div>');
}
async function saveLiab(id){
  const sh=$('.sheet');const cred=$('#l-cred').value.trim(),a=HC.parseMoney($('#l-amt').value);
  if(!cred)return err(sh,'اكتب اسم المستحق له');
  if(!a||a<=0)return err(sh,'اكتب مبلغ صحيح');
  const old=id&&S.liabs.find(x=>x.id===id);
  if(old&&a<HC.liabPaid(old))return err(sh,'المبلغ أقل من المدفوع فعلًا');
  const o={id:id||uid(),projectId:$('#l-proj').value,creditor:cred,amount:a,due:$('#l-due').value,note:$('#l-note').value.trim(),payments:old?old.payments:[],created:old?old.created:Date.now()};
  if(old){
    if(old.payments.length&&old.projectId!==o.projectId)return err(sh,'مينفعش تغيّر المشروع بعد وجود سداد');
    if(!await confirmSheet('تأكيد التعديل','هيتم تعديل الالتزام وتسجيل ذلك في السجل.','تأكيد'))return;
    const i=S.liabs.findIndex(x=>x.id===id);const b=clone(S.liabs[i]);S.liabs[i]=o;await put('liabs',o);await log('update','liab',id,b,o);
  }else{S.liabs.push(o);await put('liabs',o);await log('create','liab',o.id,null,o);}
  closeSheet();toast('تم الحفظ');render();
}
function liabDetail(id){
  const l=S.liabs.find(x=>x.id===id);if(!l)return;
  const ST={paid:'مسدد',overdue:'متأخر',partial:'مسدد جزئيًا',unpaid:'غير مسدد'};
  sheet('<h3>'+esc(l.creditor)+'</h3>'+[['المشروع',pName(l.projectId)],['المبلغ',egp(l.amount)],['المدفوع',egp(HC.liabPaid(l))],['المتبقي',egp(HC.liabRem(l))],['الاستحقاق',l.due||'—'],['الحالة',ST[HC.liabStatus(l)]]].map(r=>'<div class="kv"><span class="sub">'+r[0]+'</span><b>'+esc(r[1])+'</b></div>').join('')+
   (l.note?'<div class="sub">'+esc(l.note)+'</div>':'')+(l.payments.length?'<div class="sub" style="margin-top:8px">السداد:</div>'+l.payments.map(p=>'<div class="sub">• '+fdt(p.ts)+' · '+F(p.amount)+' من '+esc(aName(p.accountId))+'</div>').join(''):'')+
   '<div class="row" style="flex-wrap:wrap">'+(HC.liabRem(l)>0?'<button class="btn pri" data-act="liab-pay" data-id="'+id+'">سداد دفعة</button>':'')+'<button class="btn" data-act="liab-edit" data-id="'+id+'">تعديل</button><button class="btn danger" data-act="liab-del" data-id="'+id+'">حذف</button></div><div class="row"><button class="btn" data-act="sheet-close">إغلاق</button></div>');
}
function openBalForm(accId){
  const a=acct(accId);if(!a)return;
  sheet('<h3>رصيد افتتاحي: '+esc(pName(a.projectId))+' · '+esc(a.name)+'</h3><p class="sub">المبلغ الموجود فعلًا في الحساب عند بداية التسجيل في التطبيق. بيتسجّل كبند مستقل اسمه رصيد افتتاحي (مش رأس مال ومش إيراد ولا ربح) وبيتحسب في رصيد الحساب من تاريخه.</p>'+
   '<label>المبلغ بالجنيه المصري</label><input type="text" id="ob-amt" inputmode="decimal" dir="ltr" placeholder="0">'+
   '<label>التاريخ والوقت</label><input type="datetime-local" id="ob-ts" value="'+toInput(Date.now())+'">'+
   '<div class="row"><button class="btn" data-act="sheet-close">إلغاء</button><button class="btn pri" data-act="ob-save" data-id="'+accId+'">حفظ</button></div>');
}
async function saveOpenBal(accId){
  const sh=$('.sheet');const a=acct(accId);if(!a)return;
  const amt=HC.parseMoney($('#ob-amt').value);
  if(!amt||amt<=0)return err(sh,'اكتب مبلغ صحيح أكبر من صفر (لحد رقمين بعد العلامة)');
  const tsv=$('#ob-ts').value;if(!tsv)return err(sh,'اختار التاريخ والوقت');
  const o={id:uid(),type:'opening',amount:amt,ts:fromInput(tsv),method:'كاش',desc:HC.OPEN_DESC,status:'confirmed',projectId:a.projectId,accountId:accId,party:'رصيد افتتاحي'};
  S.txs.push(o);await put('txs',o);await log('create','tx',o.id,null,o);
  closeSheet();toast('تم تسجيل الرصيد الافتتاحي');render();
}
/* ---------- backup ---------- */
/* ---------- backup format v2 (same design as ORTI HUB core.js) ----------
   - the KDF cost, salt and IV travel in a header that is authenticated as AAD,
     so the cost can be raised later without orphaning older files;
   - the payload carries its own SHA-256, so integrity is checked apart from GCM;
   - the file names its format and its schema version;
   - format 1 files ({app,enc,salt,iv,ct} with 150000 iterations and no AAD) and the
     old plaintext exports still open. */
const BACKUP_FORMAT='hisabati-backup';
const BACKUP_FORMAT_VERSION=2;
const BACKUP_SCHEMA_VERSION=1;
const KDF_ITERATIONS=600000;
const KDF_MIN_ITERATIONS=100000;
const KDF_MAX_ITERATIONS=5000000;
const LEGACY_KDF_ITERATIONS=150000;
const PASSWORD_MIN=8;

function canonical(v){
  if(v===null||typeof v!=='object'){const s=JSON.stringify(v);return s===undefined?'null':s;}
  if(Array.isArray(v))return '['+v.map(x=>x===undefined?'null':canonical(x)).join(',')+']';
  const k=Object.keys(v).filter(x=>v[x]!==undefined).sort();
  return '{'+k.map(x=>JSON.stringify(x)+':'+canonical(v[x])).join(',')+'}';
}
async function sha256Hex(text){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,'0')).join('');}
function countsOf(d){const o={};Object.keys(d).forEach(k=>{o[k]=Array.isArray(d[k])?d[k].length:0;});return o;}
function pwError(pw,pw2){
  if(typeof pw!=='string'||!pw)return 'اكتب كلمة سر للنسخة المشفرة.';
  if(pw!==pw.trim())return 'شيل المسافة من أول وآخر كلمة السر.';
  if(pw.length<PASSWORD_MIN)return 'كلمة السر لازم تكون 8 أحرف على الأقل.';
  if(pw!==pw2)return 'كلمة السر وتأكيدها مش متطابقين.';
  return null;
}
async function buildEncrypted(snap,pw){
  const counts=countsOf(snap.data);
  const body={app:snap.app,version:snap.version,exportedAt:snap.exportedAt,schema_version:BACKUP_SCHEMA_VERSION,counts:counts,data:snap.data};
  body.payload_sha256=await sha256Hex(canonical({app:body.app,version:body.version,exportedAt:body.exportedAt,schema_version:body.schema_version,counts:body.counts,data:body.data}));
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const header={format:BACKUP_FORMAT,format_version:BACKUP_FORMAT_VERSION,
    kdf:{name:'PBKDF2-HMAC-SHA256',iterations:KDF_ITERATIONS,salt:b64(salt)},
    cipher:{name:'AES-GCM-256',iv:b64(iv)}};
  const k=await key(pw,salt,KDF_ITERATIONS);
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv:iv,additionalData:new TextEncoder().encode(canonical(header))},k,new TextEncoder().encode(canonical(body)));
  return {format:BACKUP_FORMAT,format_version:BACKUP_FORMAT_VERSION,created_at:new Date(snap.exportedAt).toISOString(),schema_version:BACKUP_SCHEMA_VERSION,table_counts:counts,header:header,ciphertext:b64(new Uint8Array(ct))};
}
async function readEncrypted(file,pw){
  if(!file||file.format!==BACKUP_FORMAT)throw new Error('الملف مش نسخة احتياطية من التطبيق');
  if(Number(file.format_version)!==BACKUP_FORMAT_VERSION)throw new Error('إصدار صيغة النسخة غير مدعوم: '+file.format_version);
  const h=file.header||{};
  if(!h.kdf||!h.cipher)throw new Error('ترويسة الملف ناقصة');
  const iter=Number(h.kdf.iterations);
  if(!iter||iter<KDF_MIN_ITERATIONS||iter>KDF_MAX_ITERATIONS)throw new Error('معاملات اشتقاق المفتاح غير مقبولة');
  if(!h.kdf.salt||!h.cipher.iv)throw new Error('ترويسة الملف ناقصة');
  if(!file.ciphertext)throw new Error('الملف ما فيهوش بيانات مشفرة');
  let salt,iv,ct;
  try{salt=unb64(h.kdf.salt);iv=unb64(h.cipher.iv);ct=unb64(file.ciphertext);}catch(e){throw new Error('الملف تالف (ترميز غير صالح)');}
  if(salt.length!==16)throw new Error('طول الملح غير صحيح');
  if(iv.length!==12)throw new Error('طول IV غير صحيح');
  const header={format:file.format,format_version:file.format_version,
    kdf:{name:h.kdf.name,iterations:iter,salt:h.kdf.salt},
    cipher:{name:h.cipher.name,iv:h.cipher.iv}};
  const k=await key(pw,salt,iter);
  let buf;
  try{buf=await crypto.subtle.decrypt({name:'AES-GCM',iv:iv,additionalData:new TextEncoder().encode(canonical(header))},k,ct);}
  catch(e){throw new Error('كلمة السر غلط أو الملف تالف');}
  let body;
  try{body=JSON.parse(new TextDecoder().decode(buf));}catch(e){throw new Error('محتوى النسخة غير صالح');}
  const expected=body.payload_sha256;
  const actual=await sha256Hex(canonical({app:body.app,version:body.version,exportedAt:body.exportedAt,schema_version:body.schema_version,counts:body.counts,data:body.data}));
  if(!expected||expected!==actual)throw new Error('فحص سلامة المحتوى فشل: الملف تالف أو ناقص');
  if(!body.data||typeof body.data!=='object')throw new Error('النسخة لا تحتوي بيانات');
  if(Number(body.schema_version)!==BACKUP_SCHEMA_VERSION)throw new Error('إصدار مخطط البيانات غير متوافق: '+body.schema_version);
  return body;
}
async function openBackup(o,pw){
  if(o&&o.format===BACKUP_FORMAT)return readEncrypted(o,pw);
  try{return await decrypt(o,pw);}catch(e){throw new Error('كلمة السر غلط أو الملف تالف');}
}
async function snapshot(withReceipts){
  const d={};for(const s of STORES.filter(x=>x!=='receipts'))d[s]=S[s];
  d.receipts=withReceipts?await getAll('receipts'):[];
  return {app:'HISABATI',version:1,exportedAt:Date.now(),data:d};
}
const b64=u=>{let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s);};
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function key(pw,salt,iterations){const m=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt:salt,iterations:iterations,hash:'SHA-256'},m,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
/* format 1 reader: fixed 150000 iterations, no AAD. Kept so old files still open. */
async function decrypt(o,pw){const pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(o.iv)},await key(pw,unb64(o.salt),LEGACY_KDF_ITERATIONS),unb64(o.ct));return JSON.parse(new TextDecoder().decode(pt));}
async function askExportPassword(msg){
  const ans=await new Promise(res=>{
    sheet('<h3>حماية النسخة بكلمة سر</h3>'+(msg?'<p class="err">'+esc(msg)+'</p>':'')+
      '<p class="sub">النسخة بتتشفر بكلمة السر (AES-256). 8 أحرف على الأقل، ونفس الكلمة في الخانتين. لو نسيتها مفيش طريقة لاسترجاع النسخة.</p>'+
      '<label>كلمة السر</label><input id="ask-i" type="password" autocomplete="new-password">'+
      '<label>تأكيد كلمة السر</label><input id="ask-i2" type="password" autocomplete="new-password">'+
      '<label style="display:flex;align-items:center;gap:8px;margin-top:12px"><input id="ask-plain" type="checkbox" style="width:auto;margin:0"> نسخة بدون تشفير (تتفتح من غير كلمة سر)</label>'+
      '<div class="row"><button class="btn" data-act="a-no">إلغاء</button><button class="btn pri" data-act="a-yes">تصدير</button></div>');
    sheetResolve=v=>{const a=$('#ask-i')?$('#ask-i').value:'';const b=$('#ask-i2')?$('#ask-i2').value:'';const p=$('#ask-plain')?!!$('#ask-plain').checked:false;sheetResolve=null;closeSheet();res(v?{pw:a,pw2:b,plain:p}:null);};
  });
  if(!ans)return null;
  if(ans.plain){
    if(ans.pw||ans.pw2)return {err:'لو عايز نسخة بدون تشفير سيب خانات كلمة السر فاضية.'};
    const ok=await confirmSheet('نسخة بدون تشفير','الملف ده مش هيتشفر: أي حد يفتحه هيقدر يقرا كل بياناتك المالية من غير كلمة سر.','تصدير بدون تشفير',true);
    return ok?{pw:''}:null;
  }
  const bad=pwError(ans.pw,ans.pw2);
  return bad?{err:bad}:{pw:ans.pw};
}
async function doExport(share){
  const snap=await snapshot(true);
  let pwAns=await askExportPassword('');
  while(pwAns&&pwAns.err)pwAns=await askExportPassword(pwAns.err);
  if(!pwAns)return;
  const out=pwAns.pw?await buildEncrypted(snap,pwAns.pw):snap;
  const name='hisabati-backup-'+HC.dk(Date.now())+(pwAns.pw?'-enc':'')+'.json';
  const blob=new Blob([JSON.stringify(out)],{type:'application/json'});
  const file=new File([blob],name,{type:'application/json'});
  if(share&&navigator.canShare&&navigator.canShare({files:[file]})){
    try{await navigator.share({files:[file]});}catch(e){return;}
  }else{
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  }
  await putMeta('lastBackup',Date.now());toast('تم تجهيز النسخة');render();
}
async function recordCounts(){const o={};for(const s of COUNT_STORES)o[s]=(await getAll(s)).length;return o;}
async function replaceAll(data,why,noPre){
  if(!noPre){const pre=await snapshot(true);await putMeta('preChange',{why:why,at:Date.now(),snap:pre,h:await sha256Hex(canonical(pre))});}
  const t=tx(STORES,'readwrite');
  try{
    STORES.forEach(s=>{t.objectStore(s).clear();});
    STORES.filter(s=>s!=='receipts').forEach(s=>(data[s]||[]).forEach(o=>t.objectStore(s).put(o)));
    (data.receipts||[]).forEach(o=>t.objectStore('receipts').put(o));
  }catch(e){try{t.abort();}catch(_){}if(!noPre)await putMeta('preChange',null);await loadAll();return false;}
  try{await done(t);}catch(e){if(!noPre)await putMeta('preChange',null);await loadAll();return false;}
  await loadAll();
  if(!noPre&&META.preChange){const c=await recordCounts();META.preChange.base=c;await putMeta('preChange',META.preChange);}
  return true;
}
/* Completeness: magic bytes and a successful atob() accept a file cut short mid-payload.
   Walk the JPEG to its real end: segments, then entropy data up to the EOI marker. */
function jpegComplete(b){
const n=b.length,at=i=>b.charCodeAt(i);
let p=2,sof=false,sos=false;
while(p+1<n){
if(at(p)!==0xFF)return false;
let m=at(p+1);
while(m===0xFF&&p+2<n){p++;m=at(p+1);}
if(m===0xD9)return sof&&sos;
if(m===0x01||(m>=0xD0&&m<=0xD7)){p+=2;continue;}
if(p+4>n)return false;
const len=(at(p+2)<<8)|at(p+3);
if(len<2||p+2+len>n)return false;
if(m>=0xC0&&m<=0xCF&&m!==0xC4&&m!==0xC8&&m!==0xCC)sof=true;
p+=2+len;
if(m!==0xDA)continue;
sos=true;
while(p+1<n&&!(at(p)===0xFF&&at(p+1)!==0x00&&at(p+1)!==0xFF&&!(at(p+1)>=0xD0&&at(p+1)<=0xD7)))p++;
if(p+1>=n)return false;
}
return false;
}
/* ---------- JPEG content validation ----------
   The structural walk above proves the container, so a file cut short without an
   end marker stops there. It cannot see damaged pixel data, and a truncation with
   FF D9 appended walks clean. This decodes the Huffman-coded stream and counts the
   blocks against the frame, so a scan that runs out early or leaves entropy data
   over is refused before anything is written.
   Embedded verbatim from jpeg-decode-validate.js 1.0.0
   (sha256 d52ac409075dbf4444fc07d34b23a5985df949d3c48a5dda8565ee25156642e0).
   The module body is byte-identical to the source; only the UMD wrapper was
   replaced by the IIFE below, so the app keeps no dependency and no network load. */
/* Policy for anything the validators cannot judge: progressive, arithmetic,
   lossless, over the size cap, or a file a validator will not pass a verdict on.
   It covers every image format, not just JPEG, so one line switches all of them.
   'refuse' is deliberate: an import whose content cannot be checked is not
   accepted, and the user can still add the picture through the app itself. */
const IMAGE_UNSUPPORTED_POLICY='refuse'; /* 'refuse' | 'pass' */
const jpegContentValidate=(function(){
  'use strict';

  var MAX_TOTAL_BLOCKS = 80e6;  // bounded work: refuse to decode past this
  var MAX_SCANS = 600;

  function fail(reason, code, detail) {
    return { ok: false, reason: reason, code: code, detail: detail || {} };
  }

  function toBytes(input) {
    if (input == null) return null;
    if (typeof Uint8Array !== 'undefined' && input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined') {
      if (input instanceof ArrayBuffer) return new Uint8Array(input);
      if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Huffman table: canonical code assignment + 16-bit fast lookup table */
  /* ------------------------------------------------------------------ */
  function HuffTable(bits, vals) {
    this.bits = bits;
    this.vals = vals;
    this.mincode = new Int32Array(17);
    this.maxcode = new Int32Array(17);
    this.valptr = new Int32Array(17);
    var fast = new Uint16Array(65536);   // entry = (codeLen << 8) | value, 0 = not a code
    var code = 0, k = 0, ok = true;
    for (var l = 1; l <= 16; l++) {
      var cnt = bits[l - 1] | 0;
      this.valptr[l] = k;
      this.mincode[l] = code;
      for (var i = 0; i < cnt; i++) {
        var v = vals[k];
        if (v === undefined) { ok = false; break; }
        var shift = 16 - l;
        var base = (code * (1 << shift)) & 0xFFFF;
        var rep = 1 << shift;
        var entry = (l << 8) | v;
        for (var j = 0; j < rep; j++) fast[(base + j) & 0xFFFF] = entry;
        code++; k++;
      }
      this.maxcode[l] = cnt > 0 ? code - 1 : -1;
      if (code > (1 << l)) ok = false;      // over-subscribed table
      code *= 2;
    }
    this.valid = ok && k === vals.length && k > 0;
    this.fast = fast;
  }

  /* ------------------------------------------------------------------ */
  /* Bit reader over entropy-coded data: unstuffs FF 00, stops at markers */
  /* ------------------------------------------------------------------ */
  function BitReader(data, start) {
    this.d = data;
    this.n = data.length;
    this.pos = start;
    this.base = start;        // byte index where this interval's bitstream starts
    this.buf = 0;
    this.cnt = 0;
    this.hitMarker = false;
    this.markerAt = -1;
    this.eof = false;
    this.eobrun = 0;
  }

  BitReader.prototype.readByte = function () {
    var d = this.d, p = this.pos, n = this.n;
    if (p >= n) { this.eof = true; return -1; }
    var b = d[p];
    if (b !== 0xFF) { this.pos = p + 1; return b; }
    var q = p + 1;
    while (q < n && d[q] === 0xFF) q++;          // fill bytes before a marker
    if (q >= n) { this.eof = true; return -1; }
    if (d[q] === 0x00) { this.pos = q + 1; return 0xFF; }  // stuffed FF
    this.hitMarker = true;
    this.markerAt = p;
    return -1;
  };

  BitReader.prototype.fill = function () {
    if (this.cnt >= 24) return true;
    var b = this.readByte();
    if (b < 0) return false;
    this.buf = ((this.buf << 8) | b) & 0xFFFFFF;
    this.cnt += 8;
    return true;
  };

  BitReader.prototype.getBit = function () {
    if (this.cnt === 0 && !this.fill()) return -1;
    this.cnt--;
    return (this.buf >>> this.cnt) & 1;
  };

  BitReader.prototype.getBits = function (nb) {
    if (nb === 0) return 0;
    while (this.cnt < nb) if (!this.fill()) return -1;
    var v = (this.buf >>> (this.cnt - nb)) & ((1 << nb) - 1);
    this.cnt -= nb;
    return v;
  };

  BitReader.prototype.decode = function (t) {
    if (this.cnt >= 16) {
      var idx = (this.buf >>> (this.cnt - 16)) & 0xFFFF;
      var e = t.fast[idx];
      if (e === 0) return -2;                    // no code at this prefix
      this.cnt -= (e >>> 8);
      return e & 0xFF;
    }
    var code = 0;
    for (var l = 1; l <= 16; l++) {
      var b = this.getBit();
      if (b < 0) return -1;                      // ran out of data
      code = (code << 1) | b;
      if (code <= t.maxcode[l]) return t.vals[t.valptr[l] + code - t.mincode[l]];
    }
    return -2;                                   // not a valid code
  };

  BitReader.prototype.consumedBits = function () {
    return (this.pos - this.base) * 8 - this.cnt;
  };

  /* Find the next real marker at or after p (skipping stuffed FF 00 and fill FF). */
  function findMarker(d, p, n) {
    var i = p;
    while (i < n - 1) {
      if (d[i] === 0xFF) {
        var c = d[i + 1];
        if (c === 0x00) { i += 2; continue; }
        if (c === 0xFF) { i += 1; continue; }
        return i;
      }
      i++;
    }
    return -1;
  }

  /* ------------------------------------------------------------------ */
  /* Per-component progressive bookkeeping (which coefficients are set)  */
  /* ------------------------------------------------------------------ */
  function BlockMask(blocks) {
    this.m = new Uint32Array(blocks * 2);
  }
  BlockMask.prototype.nz = function (i, k) {
    return (this.m[i + (k >= 32 ? 1 : 0)] >>> (k & 31)) & 1;
  };
  BlockMask.prototype.set = function (i, k) {
    this.m[i + (k >= 32 ? 1 : 0)] |= (1 << (k & 31));
  };

  /* ------------------------------------------------------------------ */
  /* Main                                                               */
  /* ------------------------------------------------------------------ */
  function validateJpeg(input) {
    try { return run(input); }
    catch (e) {
      return fail('damaged', 'internal-error', { message: String((e && e.message) || e) });
    }
  }

  function run(input) {
    var d = toBytes(input);
    if (!d) return fail('bad-argument', 'not-bytes');
    var n = d.length;
    if (n < 4) return fail('not-jpeg', 'too-short', { bytes: n });
    if (d[0] !== 0xFF || d[1] !== 0xD8) return fail('not-jpeg', 'no-soi', { first: [d[0], d[1]] });

    var pos = 2;
    var frame = null;
    var dri = 0;
    var dcT = [null, null, null, null];
    var acT = [null, null, null, null];
    var scanCount = 0;
    var totalBlocks = 0;
    var sawEOI = false;
    var guard = 0;
    var maskAlloc = 0;

    while (pos < n) {
      if (++guard > 8192) return fail('damaged', 'too-many-segments', { pos: pos });
      if (d[pos] !== 0xFF) return fail('damaged', 'expected-marker', { pos: pos, byte: d[pos] });
      var m = d[pos + 1];
      while (m === 0xFF) {                       // fill bytes
        pos++;
        if (pos + 1 >= n) return fail('damaged', 'truncated-marker', { pos: pos });
        m = d[pos + 1];
      }
      pos += 2;

      if (m === 0xD9) { sawEOI = true; break; }
      if (m === 0x01) continue;                                        // TEM
      if (m >= 0xD0 && m <= 0xD7) return fail('damaged', 'stray-restart', { marker: m });
      if (m === 0xD8) return fail('damaged', 'duplicate-soi', { pos: pos - 2 });

      if (pos + 1 >= n) return fail('damaged', 'truncated-segment', { marker: m, pos: pos });
      var len = (d[pos] << 8) | d[pos + 1];
      if (len < 2) return fail('damaged', 'bad-segment-length', { marker: m, pos: pos });
      var seg = pos + 2;
      var segEnd = pos + len;
      if (segEnd > n) return fail('damaged', 'truncated-segment', { marker: m, pos: pos, need: segEnd, have: n });

      /* --- frame headers --- */
      if (m === 0xC0 || m === 0xC1 || m === 0xC2) {
        if (frame) return fail('damaged', 'multiple-frames', { marker: m });
        var f = parseSOF(d, seg, segEnd, m);
        if (f.error) return f.error;
        frame = f.frame;
        if (frame.totalBlocks > MAX_TOTAL_BLOCKS) {
          return fail('unsupported', 'too-large', {
            width: frame.w, height: frame.h, blocks: frame.totalBlocks
          });
        }
      } else if (m === 0xC3 || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
        return fail('unsupported', 'unsupported-frame', {
          marker: '0x' + m.toString(16), sof: sofName(m)
        });
      } else if (m === 0xCC) {
        return fail('unsupported', 'arithmetic-conditioning', { marker: '0xFFCC' });
      } else if (m === 0xC4) {
        var r = parseDHT(d, seg, segEnd, dcT, acT);
        if (r) return r;
      } else if (m === 0xDB) {
        var q = parseDQT(d, seg, segEnd);
        if (q) return q;
      } else if (m === 0xDD) {
        if (segEnd - seg !== 2) return fail('damaged', 'bad-dri', { len: segEnd - seg });
        dri = (d[seg] << 8) | d[seg + 1];
      } else if (m === 0xDA) {
        if (!frame) return fail('damaged', 'sos-before-sof', { pos: pos - 2 });
        if (++scanCount > MAX_SCANS) return fail('unsupported', 'too-many-scans', { scans: scanCount });
        var s = parseSOS(d, seg, segEnd, frame);
        if (s.error) return s.error;
        var res = decodeScan(d, n, segEnd, frame, s.scan, dri, dcT, acT, scanCount, totalBlocks, maskAlloc);
        if (res.error) return res.error;
        totalBlocks += res.blocks;
        maskAlloc = res.maskAlloc;
        if (totalBlocks > MAX_TOTAL_BLOCKS) {
          return fail('unsupported', 'too-large', { blocksDecoded: totalBlocks });
        }
        pos = res.nextPos;
        continue;
      } else if (m >= 0xE0 && m <= 0xEF) {
        /* APPn: ignore */
      } else if (m === 0xFE) {
        /* COM: ignore */
      } else if (m === 0xDC) {
        /* DNL: ignore */
      } else {
        return fail('damaged', 'unknown-marker', { marker: '0x' + m.toString(16), pos: pos - 2 });
      }
      pos = segEnd;
    }

    if (!frame) return fail('damaged', 'no-frame', {});
    if (scanCount === 0) return fail('damaged', 'no-scan', {});
    if (!sawEOI) return fail('damaged', 'no-eoi', { bytes: n, pos: pos });

    return {
      ok: true,
      detail: {
        sof: sofName(frame.marker),
        progressive: frame.marker === 0xC2,
        width: frame.w,
        height: frame.h,
        components: frame.comps.length,
        sampling: frame.comps.map(function (c) { return c.h + 'x' + c.v; }).join(','),
        restartInterval: dri,
        scans: scanCount,
        blocksDecoded: totalBlocks
      }
    };
  }

  function sofName(m) {
    switch (m) {
      case 0xC0: return 'SOF0 baseline';
      case 0xC1: return 'SOF1 extended sequential';
      case 0xC2: return 'SOF2 progressive';
      case 0xC3: return 'SOF3 lossless';
      case 0xC5: return 'SOF5 differential sequential';
      case 0xC6: return 'SOF6 differential progressive';
      case 0xC7: return 'SOF7 differential lossless';
      case 0xC9: return 'SOF9 arithmetic sequential';
      case 0xCA: return 'SOF10 arithmetic progressive';
      case 0xCB: return 'SOF11 arithmetic lossless';
      case 0xCD: return 'SOF13 differential arithmetic sequential';
      case 0xCE: return 'SOF14 differential arithmetic progressive';
      case 0xCF: return 'SOF15 differential arithmetic lossless';
      default: return '0x' + m.toString(16);
    }
  }

  function parseSOF(d, seg, segEnd, marker) {
    if (segEnd - seg < 6) return { error: fail('damaged', 'short-sof', {}) };
    var prec = d[seg];
    var h = (d[seg + 1] << 8) | d[seg + 2];
    var w = (d[seg + 3] << 8) | d[seg + 4];
    var nc = d[seg + 5];
    if (prec !== 8 && prec !== 12) return { error: fail('unsupported', 'precision', { precision: prec }) };
    if (w === 0 || h === 0) return { error: fail('damaged', 'zero-dimension', { width: w, height: h }) };
    if (nc !== 1 && nc !== 3 && nc !== 4) return { error: fail('damaged', 'component-count', { components: nc }) };
    if (segEnd - seg < 6 + nc * 3) return { error: fail('damaged', 'short-sof', { components: nc }) };

    var comps = [];
    var hmax = 1, vmax = 1, i;
    for (i = 0; i < nc; i++) {
      var o = seg + 6 + i * 3;
      var c = {
        id: d[o],
        h: d[o + 1] >> 4,
        v: d[o + 1] & 15,
        tq: d[o + 2]
      };
      if (c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4) {
        return { error: fail('damaged', 'bad-sampling', { component: c.id, h: c.h, v: c.v }) };
      }
      comps.push(c);
      if (c.h > hmax) hmax = c.h;
      if (c.v > vmax) vmax = c.v;
    }

    var mcusX = Math.ceil(w / (8 * hmax));
    var mcusY = Math.ceil(h / (8 * vmax));
    var total = 0;
    for (i = 0; i < comps.length; i++) {
      var cp = comps[i];
      cp.blocksW = Math.ceil((w * cp.h) / (8 * hmax));
      cp.blocksH = Math.ceil((h * cp.v) / (8 * vmax));
      cp.paddedW = mcusX * cp.h;
      cp.paddedH = mcusY * cp.v;
      cp.blocks = cp.paddedW * cp.paddedH;
      cp.mask = null;
      total += cp.blocks;
    }

    return {
      frame: {
        marker: marker, prec: prec, w: w, h: h, comps: comps,
        hmax: hmax, vmax: vmax, mcusX: mcusX, mcusY: mcusY, totalBlocks: total
      }
    };
  }

  function parseDQT(d, seg, segEnd) {
    var p = seg;
    while (p < segEnd) {
      var pq = d[p] >> 4, tq = d[p] & 15;
      if (pq > 1 || tq > 3) return fail('damaged', 'bad-dqt', { pq: pq, tq: tq });
      p += 1 + 64 * (pq + 1);
    }
    if (p !== segEnd) return fail('damaged', 'bad-dqt-length', { over: p - segEnd });
    return null;
  }

  function parseDHT(d, seg, segEnd, dcT, acT) {
    var p = seg;
    while (p < segEnd) {
      var tc = d[p] >> 4, th = d[p] & 15;
      if (tc > 1 || th > 3) return fail('damaged', 'bad-dht', { tc: tc, th: th });
      if (p + 17 > segEnd) return fail('damaged', 'bad-dht-length', {});
      var bits = [], total = 0, i;
      for (i = 0; i < 16; i++) { bits.push(d[p + 1 + i]); total += d[p + 1 + i]; }
      if (total > 256) return fail('damaged', 'bad-dht-count', { count: total });
      if (p + 17 + total > segEnd) return fail('damaged', 'bad-dht-length', {});
      var vals = [];
      for (i = 0; i < total; i++) vals.push(d[p + 17 + i]);
      var t = new HuffTable(bits, vals);
      if (!t.valid) return fail('damaged', 'bad-huffman-table', { tc: tc, th: th, count: total });
      if (tc === 0) dcT[th] = t; else acT[th] = t;
      p += 17 + total;
    }
    return null;
  }

  function parseSOS(d, seg, segEnd, frame) {
    if (segEnd - seg < 1) return { error: fail('damaged', 'short-sos', {}) };
    var ns = d[seg];
    if (ns < 1 || ns > 4) return { error: fail('damaged', 'bad-sos-components', { ns: ns }) };
    if (segEnd - seg < 1 + ns * 2 + 3) return { error: fail('damaged', 'short-sos', { ns: ns }) };
    var comps = [];
    var i, j;
    for (i = 0; i < ns; i++) {
      var o = seg + 1 + i * 2;
      var id = d[o], tbl = d[o + 1];
      var found = null;
      for (j = 0; j < frame.comps.length; j++) if (frame.comps[j].id === id) found = frame.comps[j];
      if (!found) return { error: fail('damaged', 'unknown-scan-component', { id: id }) };
      for (j = 0; j < comps.length; j++) if (comps[j].comp === found) {
        return { error: fail('damaged', 'duplicate-scan-component', { id: id }) };
      }
      comps.push({ comp: found, td: tbl >> 4, ta: tbl & 15 });
    }
    var t = seg + 1 + ns * 2;
    var ss = d[t], se = d[t + 1], a = d[t + 2];
    var ah = a >> 4, al = a & 15;
    var progressive = frame.marker === 0xC2;

    if (progressive) {
      if (se > 63) return { error: fail('damaged', 'bad-spectral', { ss: ss, se: se }) };
      if (ss === 0 && se !== 0) return { error: fail('damaged', 'bad-dc-band', { ss: ss, se: se }) };
      if (ss !== 0 && se < ss) return { error: fail('damaged', 'bad-spectral-band', { ss: ss, se: se }) };
      if (ss !== 0 && ns !== 1) return { error: fail('damaged', 'interleaved-ac-scan', { ns: ns, ss: ss }) };
      if (ah > 13 || al > 13) return { error: fail('damaged', 'bad-approximation', { ah: ah, al: al }) };
    } else {
      if (ss !== 0 || se !== 63 || ah !== 0 || al !== 0) {
        return { error: fail('damaged', 'bad-sequential-scan', { ss: ss, se: se, ah: ah, al: al }) };
      }
    }

    return {
      scan: {
        comps: comps, ns: ns, ss: ss, se: se, ah: ah, al: al,
        progressive: progressive, start: segEnd
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* One scan: decode every block, count MCUs, check restarts and tail   */
  /* ------------------------------------------------------------------ */
  function decodeScan(d, n, start, frame, scan, dri, dcT, acT, scanIndex, blocksSoFar, maskAlloc) {
    var ns = scan.ns;
    var i, j;

    /* Successive-approximation (refinement) scans are not judged: this decoder
     * cannot reconcile its coefficient bookkeeping with the encoder's bit
     * stream for Ah > 0, so it refuses rather than risk a false verdict. */
    if (scan.progressive && scan.ah > 0) {
      return {
        error: fail('unsupported', 'progressive-successive-approximation', {
          scan: scanIndex, ss: scan.ss, se: scan.se, ah: scan.ah, al: scan.al
        })
      };
    }

    /* geometry */
    var mcusX, mcusY, blocksPerMcu = 0;
    if (ns > 1) {
      mcusX = frame.mcusX;
      mcusY = frame.mcusY;
      for (i = 0; i < ns; i++) blocksPerMcu += scan.comps[i].comp.h * scan.comps[i].comp.v;
    } else {
      var c0 = scan.comps[0].comp;
      mcusX = c0.blocksW;
      mcusY = c0.blocksH;
      blocksPerMcu = 1;
    }
    var totalMcus = mcusX * mcusY;
    if (totalMcus <= 0) return { error: fail('damaged', 'empty-scan', { scan: scanIndex }) };

    /* tables */
    for (i = 0; i < ns; i++) {
      var sc = scan.comps[i];
      var needDc = !scan.progressive || (scan.ss === 0);
      var needAc = !scan.progressive || (scan.ss !== 0);
      if (needDc && !dcT[sc.td]) {
        return { error: fail('damaged', 'missing-huffman-table', { scan: scanIndex, kind: 'DC', slot: sc.td }) };
      }
      if (needAc && !acT[sc.ta]) {
        return { error: fail('damaged', 'missing-huffman-table', { scan: scanIndex, kind: 'AC', slot: sc.ta }) };
      }
    }

    /* progressive coefficient state (only needed for AC scans) */
    if (scan.progressive && scan.ss !== 0) {
      for (i = 0; i < ns; i++) {
        var cp = scan.comps[i].comp;
        if (!cp.mask) {
          cp.mask = new BlockMask(cp.blocks);
          maskAlloc += cp.blocks * 8;
        }
      }
    }

    var br = new BitReader(d, start);
    var mcu = 0;
    var blocksDecoded = 0;
    var rstIdx = 0;

    for (mcu = 0; mcu < totalMcus; mcu++) {
      if (dri > 0 && mcu > 0 && mcu % dri === 0) {
        var rr = doRestart(br, d, n, rstIdx);
        if (rr) {
          rr.detail.scan = scanIndex;
          rr.detail.mcu = mcu;
          rr.detail.expectedMcus = totalMcus;
          return { error: rr };
        }
        rstIdx++;
      }
      if (ns > 1) {
        for (i = 0; i < ns; i++) {
          var sc2 = scan.comps[i];
          var cmp = sc2.comp;
          var bx = (mcu % mcusX) * cmp.h;
          var by = Math.floor(mcu / mcusX) * cmp.v;
          for (var vy = 0; vy < cmp.v; vy++) {
            for (var hx = 0; hx < cmp.h; hx++) {
              var e = decodeBlock(br, scan, sc2, cmp, (by + vy) * cmp.paddedW + (bx + hx), dcT, acT);
              if (e) {
                e.detail.scan = scanIndex;
                e.detail.mcu = mcu;
                e.detail.expectedMcus = totalMcus;
                return { error: e };
              }
              blocksDecoded++;
            }
          }
        }
      } else {
        var sc3 = scan.comps[0];
        var cmp3 = sc3.comp;
        var col3 = mcu % mcusX;
        var row3 = Math.floor(mcu / mcusX);
        var e3 = decodeBlock(br, scan, sc3, cmp3, row3 * cmp3.paddedW + col3, dcT, acT);
        if (e3) {
          e3.detail.scan = scanIndex;
          e3.detail.mcu = mcu;
          e3.detail.expectedMcus = totalMcus;
          return { error: e3 };
        }
        blocksDecoded++;
      }
    }

    /* end of scan: the marker must sit immediately after the last used byte */
    var used = Math.ceil(br.consumedBits() / 8);
    var expect = br.base + used;
    var extra = 0;
    if (!(expect + 1 < n && d[expect] === 0xFF && d[expect + 1] !== 0x00)) {
      var mk = findMarker(d, expect, n);
      if (mk < 0) {
        return {
          error: fail('damaged', 'truncated-after-scan', {
            scan: scanIndex, expectedMcus: totalMcus, pos: expect, bytes: n
          })
        };
      }
      extra = mk - expect;
      if (extra > 0) {
        return {
          error: fail('damaged', 'extra-data', {
            scan: scanIndex, extraBytes: extra, expectedMcus: totalMcus, pos: expect
          })
        };
      }
      expect = mk;
    } else {
      expect = expect;  // marker already at expect
    }

    return { nextPos: expect, blocks: blocksDecoded, maskAlloc: maskAlloc };
  }

  function doRestart(br, d, n, rstIdx) {
    var used = Math.ceil(br.consumedBits() / 8);
    var p = br.base + used;
    if (p + 1 >= n) return fail('damaged', 'missing-restart', { pos: p, expected: rstIdx });
    if (d[p] !== 0xFF) return fail('damaged', 'missing-restart', { pos: p, byte: d[p], expected: rstIdx });
    var q = p;
    while (q < n && d[q] === 0xFF) q++;
    if (q >= n) return fail('damaged', 'missing-restart', { pos: p, expected: rstIdx });
    var mk = d[q];
    if (mk < 0xD0 || mk > 0xD7) {
      return fail('damaged', 'missing-restart', { pos: p, found: '0x' + mk.toString(16), expected: rstIdx });
    }
    if ((mk - 0xD0) !== (rstIdx % 8)) {
      return fail('damaged', 'restart-order', { pos: p, found: mk - 0xD0, expected: rstIdx % 8 });
    }
    br.base = q + 1;
    br.pos = q + 1;
    br.buf = 0;
    br.cnt = 0;
    br.hitMarker = false;
    br.markerAt = -1;
    br.eof = false;
    br.eobrun = 0;
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Block decoders                                                     */
  /* ------------------------------------------------------------------ */
  function decodeBlock(br, scan, sc, comp, blkIdx, dcT, acT) {
    var s, v, k, rs, r, e;

    if (!scan.progressive) {
      var dct = dcT[sc.td], act = acT[sc.ta];
      s = br.decode(dct);
      if (s < 0) return huffErr(s, 'DC', 'baseline');
      if (s > 11) return fail('damaged', 'bad-dc-category', { s: s, component: comp.id });
      if (s && br.getBits(s) < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'DC value' });
      k = 1;
      while (k < 64) {
        rs = br.decode(act);
        if (rs < 0) return huffErr(rs, 'AC', 'baseline');
        r = rs >> 4; s = rs & 15;
        if (s === 0) {
          if (r === 15) { k += 16; continue; }
          break;                                  // EOB
        }
        if (s > 10) return fail('damaged', 'bad-ac-category', { s: s, component: comp.id });
        k += r;
        if (k > 63) return fail('damaged', 'coefficient-overflow', { k: k, component: comp.id });
        if (br.getBits(s) < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'AC value' });
        k++;
      }
      return null;
    }

    /* progressive */
    if (scan.ss === 0) {
      if (scan.ah === 0) {
        var dt = dcT[sc.td];
        s = br.decode(dt);
        if (s < 0) return huffErr(s, 'DC', 'progressive');
        if (s > 11) return fail('damaged', 'bad-dc-category', { s: s, component: comp.id });
        if (s && br.getBits(s) < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'DC value' });
        return null;
      }
      if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'DC refine' });
      return null;
    }

    var at = acT[sc.ta];
    var mask = comp.mask;
    var base = blkIdx * 2;

    if (scan.ah === 0) {
      /* AC first */
      if (br.eobrun > 0) { br.eobrun--; return null; }
      k = scan.ss;
      while (k <= scan.se) {
        rs = br.decode(at);
        if (rs < 0) return huffErr(rs, 'AC', 'progressive-first');
        r = rs >> 4; s = rs & 15;
        if (s === 0) {
          if (r === 15) { k += 16; continue; }
          br.eobrun = (1 << r);
          if (r) {
            v = br.getBits(r);
            if (v < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'EOB run' });
            br.eobrun += v;
          }
          br.eobrun--;
          return null;
        }
        if (s > 10) return fail('damaged', 'bad-ac-category', { s: s, component: comp.id });
        k += r;
        if (k > scan.se) return fail('damaged', 'coefficient-overflow', { k: k, component: comp.id, se: scan.se });
        if (br.getBits(s) < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'AC value' });
        mask.set(base, k);
        k++;
      }
      return null;
    }

    /* AC refinement */
    if (br.eobrun > 0) {
      for (k = scan.ss; k <= scan.se; k++) {
        if (mask.nz(base, k)) {
          if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine bit' });
        }
      }
      br.eobrun--;
      return null;
    }

    k = scan.ss;
    while (k <= scan.se) {
      if (mask.nz(base, k)) {
        if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine bit' });
        k++;
        continue;
      }
      rs = br.decode(at);
      if (rs < 0) return huffErr(rs, 'AC', 'progressive-refine');
      r = rs >> 4; s = rs & 15;
      if (s === 0) {
        if (r === 15) {
          /* skip 16 zero coefficients */
          var need = 16;
          while (k <= scan.se) {
            if (mask.nz(base, k)) {
              if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine bit' });
            } else {
              if (--need === 0) { k++; break; }
            }
            k++;
          }
          continue;
        }
        /* EOB run */
        br.eobrun = (1 << r);
        if (r) {
          v = br.getBits(r);
          if (v < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'EOB run' });
          br.eobrun += v;
        }
        br.eobrun--;
        while (k <= scan.se) {
          if (mask.nz(base, k)) {
            if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine bit' });
          }
          k++;
        }
        return null;
      }
      if (s !== 1) return fail('damaged', 'bad-ac-category', { s: s, component: comp.id, mode: 'refine' });
      /* Walk forward: skip the r zero coefficients this symbol stands for, pass
       * over coefficients that are already non-zero (each carries a correction
       * bit), and place the new coefficient on the first zero slot reached with
       * no zeros left to skip. */
      var placed = false;
      while (k <= scan.se) {
        if (mask.nz(base, k)) {
          if (br.getBit() < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine bit' });
          k++;
          continue;
        }
        if (r > 0) { r--; k++; continue; }
        var sign = br.getBit();
        if (sign < 0) return fail('damaged', 'scan-short', { component: comp.id, phase: 'refine sign' });
        mask.set(base, k);
        k++;
        placed = true;
        break;
      }
      if (!placed) return fail('damaged', 'coefficient-overflow', { k: k, component: comp.id, se: scan.se });
    }
    return null;
  }

  function huffErr(code, kind, mode) {
    if (code === -1) return fail('damaged', 'scan-short', { table: kind, mode: mode });
    return fail('damaged', 'bad-huffman-code', { table: kind, mode: mode });
  }

  return {
    validate: validateJpeg,
    validateJpeg: validateJpeg,
    version: '1.0.0',
    limits: { maxTotalBlocks: MAX_TOTAL_BLOCKS, maxScans: MAX_SCANS }
  };
})();
/* Verdict to import-path state: '' sound, 'damaged' content damage, 'unverified'
   could not verify (fail closed). notJpegState is the state a not-jpeg verdict
   maps to in this app. */
function jpegContentState(bytes,notJpegState){
  let r;
  try{r=jpegContentValidate.validate(bytes);}catch(e){return 'unverified';}
  if(r&&r.ok===true)return '';
  const reason=r&&r.reason;
  if(reason==='damaged')return 'damaged';
  if(reason==='not-jpeg')return notJpegState;
  if(reason==='unsupported')return IMAGE_UNSUPPORTED_POLICY==='pass'?'':'unverified';
  return 'unverified';
}

/* atob output (a binary string) to bytes without building a boxed list first:
   a preallocated buffer filled in 32K chunks. Uint8Array.from(str, fn) builds an
   intermediate array of boxed numbers, which costs about 20x the payload on a
   big receipt and can kill the tab in the middle of a restore. */
function binToBytes(bin){
  const n=bin.length,out=new Uint8Array(n);
  for(let i=0;i<n;i+=0x8000){
    const end=i+0x8000<n?i+0x8000:n;
    for(let j=i;j<end;j++)out[j]=bin.charCodeAt(j);
  }
  return out;
}

function receiptPayloadState(v){
  const pre='data:image/jpeg;base64,';
  if(typeof v!=='string'||!v)return 'missing';
  if(v.slice(0,pre.length)!==pre)return 'corrupt';
  let bin;try{bin=atob(v.slice(pre.length));}catch(e){return 'corrupt';}
  if(bin.length<64)return 'corrupt';
  if(!(bin.charCodeAt(0)===0xFF&&bin.charCodeAt(1)===0xD8&&bin.charCodeAt(2)===0xFF))return 'corrupt';
  if(!jpegComplete(bin))return 'corrupt';
  const content=jpegContentState(binToBytes(bin),'corrupt');
  if(content)return content;
  return '';
}
async function doImport(file){
  let o;
  try{o=JSON.parse(await file.text());}catch(e){return toast('الملف غير صالح');}
  if(o&&(o.format===BACKUP_FORMAT||o.enc)){
    const pw=await askText('النسخة مشفرة','كلمة السر','','فك التشفير','password');
    if(!pw)return;
    try{o=await openBackup(o,pw);}catch(e){return toast(e&&e.message?e.message:'كلمة السر غلط أو الملف تالف');}
  }
  const bad=HC.validate(o);
  if(bad)return toast('مرفوض: '+bad);
  if(o.data.receipts!=null&&!Array.isArray(o.data.receipts))return toast('مرفوض: قائمة الإيصالات في الملف مش صالحة');
  const rl=Array.isArray(o.data.receipts)?o.data.receipts:[];
  const rlabel=r=>{const t=(o.data.txs||[]).find(t=>t&&t.receiptId===r.id);let d='';try{d=t&&t.ts?new Date(t.ts).toISOString().slice(0,10):'';}catch(e){}const lb=t?((t.party||t.desc||'عملية')+' '+d).trim():'';return (lb?lb+' ':'')+'['+r.id+']';};
  /* one structure+content verdict per receipt, the filters below read that result */
  const rst=rl.map(r=>receiptPayloadState(r&&r.data));
  const corr=rl.filter((r,i)=>rst[i]==='corrupt'&&r&&typeof r.id==='string'&&r.id);
  if(corr.length){const cn=corr.slice(0,3).map(rlabel).join('، ')+(corr.length>3?' وغيرها':'');return toast('الاستيراد اتوقف (HISABATI): '+corr.length+' إيصال في النسخة صورته تالفة. السجل: '+cn+'. المرفق: صورة الإيصال. مفيش أي حاجة اتغيرت.');}
  const dam=rl.filter((r,i)=>rst[i]==='damaged'&&r&&typeof r.id==='string'&&r.id);
  if(dam.length){const dn=dam.slice(0,3).map(rlabel).join('، ')+(dam.length>3?' وغيرها':'');return toast('الاستيراد اتوقف (HISABATI): '+dam.length+' إيصال في النسخة صورته تالفة في المحتوى. السجل: '+dn+'. المرفق: صورة الإيصال. مفيش أي حاجة اتغيرت.');}
  const unv=rl.filter((r,i)=>rst[i]==='unverified'&&r&&typeof r.id==='string'&&r.id);
  if(unv.length){const un=unv.slice(0,3).map(rlabel).join('، ')+(unv.length>3?' وغيرها':'');return toast('الاستيراد اتوقف (HISABATI): '+unv.length+' إيصال في النسخة مش ممكن التحقق من صورته. السجل: '+un+'. المرفق: صورة الإيصال. مفيش أي حاجة اتغيرت.');}
  const badr=rl.filter((r,i)=>!r||typeof r.id!=='string'||!r.id||rst[i]==='missing');
  if(badr.length){const bn=badr.slice(0,3).map(r=>(r&&r.id)?rlabel(r):'إيصال').join('، ')+(badr.length>3?' وغيرها':'');return toast('الاستيراد اتوقف (HISABATI): '+badr.length+' إيصال في النسخة من غير صورة. السجل: '+bn+'. المرفق: صورة الإيصال. مفيش أي حاجة اتغيرت.');}
  const n=o.data.txs.length,rid=new Set((o.data.receipts||[]).map(r=>r&&r.id));
  const miss=o.data.txs.filter(t=>t.receiptId&&!rid.has(t.receiptId));
  const mn=miss.slice(0,3).map(t=>(t.party||t.desc||'عملية')+' '+(t.ts?new Date(t.ts).toISOString().slice(0,10):'')).join('، ')+(miss.length>3?' وغيرها':'');
  if(!await confirmSheet('استبدال البيانات','النسخة فيها '+n+' عملية و'+o.data.projects.length+' مشروع و'+rl.length+' إيصال. هيتم استبدال كل بياناتك الحالية (وبيتحفظ نسخة قبل الاستبدال).'+(miss.length?' ⚠ '+miss.length+' عملية من '+n+' إيصالاتها مش موجودة جوه النسخة ('+mn+'): هتتستورد من غير صورة الإيصال.':''),'استبدال',true))return;
  if(!await replaceAll(o.data,'import'))return toast('الاستيراد ماحصلش ومفيش أي حاجة اتغيرت — البيانات القديمة زي ما هي');
  await log('import','data','',null,null,'استيراد نسخة: '+n+' عملية');
  toast('تم الاستيراد'+(miss.length?' — '+miss.length+' عملية من غير إيصال':''));view='home';render();
}
async function undoImport(){
  const pre=META.preChange;
  if(!pre||!pre.snap||!pre.snap.data)return toast('مفيش استبدال سابق تتراجع عنه');
  if(pre.snap.app!=='HISABATI')return toast('النسخة المحفوظة محفوظة من تطبيق تاني ('+pre.snap.app+') — التراجع اتوقف');
  const bad=HC.validate(pre.snap);
  if(bad)return toast('النسخة المحفوظة تالف ('+bad+') — التراجع اتوقف، مفيش أي حاجة اتغيرت');
  const unverified=!pre.h;
  if(!unverified&&(await sha256Hex(canonical(pre.snap)))!==pre.h)return toast('بصمة النسخة المحفوظة مش مطابقة للي اتكتب وقت الحفظ — التراجع اتوقف');
  const d=pre.snap.data,want={};
  for(const s of STORES)want[s]=((s==='receipts'?d.receipts:d[s])||[]).length;
  const base=pre.base;
  const baseOk=base&&typeof base==='object'&&COUNT_STORES.every(k=>Number.isInteger(base[k])&&base[k]>=0);
  const cur=baseOk?await recordCounts():null;
  const added=baseOk?COUNT_STORES.reduce((n,k)=>n+Math.max(0,(cur[k]||0)-(base[k]||0)),0):null;
  if(!await confirmSheet('التراجع','هيرجع كل شيء لحالته قبل آخر '+(pre.why==='wipe'?'مسح':'استبدال')+' ('+fdt(pre.at)+'). '+(unverified?'النسخة المحفوظة دي ملهاش بصمة تحقق، فمش ممكن أتأكد إنها اتلفت أو اتغيرت. ':'')+(added===null?'مش قادر أتأكد من عدد السجلات اللي اتضافت بعد الاستبدال (النسخة المحفوظة دي قديمة أو الحفظ ما اكتملش)، فمش هتشوف رقم. لو ضفت أي حاجة بعد الاستبدال ممكن تضيع لو كملت.':added?'الاستبدال نفسه هيتشال وترجع بياناتك اللي كانت قبله، وكمان هيتشال '+added+' سجل اتضاف بعد الاستبدال، وأي تعديل عملته عليه هيرجع لحاله القديمة.':'الاستبدال نفسه هيتشال وترجع بياناتك اللي كانت قبله. مفيش سجلات اتضافت بعد الاستبدال، بس أي تعديل عملته عليه هيرجع لحاله القديمة.')+' التراجع نفسه مش بيتراجع.','تراجع',true))return;
  if(!await replaceAll(d,'undo',true))return toast('التراجع ماحصلش ومفيش أي حاجة اتغيرت — النسخة المحفوظة لسه موجودة');
  const got={};for(const s of STORES.filter(x=>x!=='receipts'))got[s]=(S[s]||[]).length;got.receipts=(await getAll('receipts')).length;
  const miss=Object.keys(want).filter(k=>got[k]!==want[k]);
  if(miss.length){await log('undo','data','',null,null,'التراجع لم يكتمل: '+miss.join('، '));return toast('التراجع لم يكتمل ('+miss.join('، ')+') — النسخة المحفوظة لسه موجودة');}
  await putMeta('preChange',null);
  await log('undo','data','',null,null,'تراجع عن آخر '+(pre.why==='wipe'?'مسح':'استبدال'));
  toast('تم التراجع');view='backup';render();
}
/* ---------- events ---------- */
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]');if(!el)return;
  const a=el.dataset.act,id=el.dataset.id,v=el.dataset.v;
  if(a==='sheet-bg'){if(e.target===el&&!sheetResolve)closeSheet();return;}
  if(a==='c-yes'||a==='a-yes'){sheetResolve&&sheetResolve(true);return;}
  if(a==='c-no'||a==='a-no'){sheetResolve&&sheetResolve(false);return;}
  e.preventDefault();
  if(a==='tab'||a==='goto'){view=v;window.scrollTo(0,0);render();}
  else if(a==='goto-pending'){view='tx';render();const p=$('#pend');if(p)p.scrollIntoView();}
  else if(a==='pick-project'){scope=id;render();}
  else if(a==='add-tx')txForm(null,v);
  else if(a==='f-type'){TF.type=v;drawTx();}
  else if(a==='f-save')saveTxForm();
  else if(a==='sheet-close')closeSheet();
  else if(a==='tx-open')txDetail(id);
  else if(a==='tx-edit')txForm(S.txs.find(x=>x.id===id));
  else if(a==='tx-del'){
    const t=S.txs.find(x=>x.id===id);
    if(await confirmSheet('حذف العملية','هتتحذف '+HC.TYPES[t.type]+' بمبلغ '+F(t.amount)+' ج.م ويتسجل الحذف في السجل.','حذف',true)){
      S.txs=S.txs.filter(x=>x.id!==id);await del('txs',id);if(t.receiptId)await del('receipts',t.receiptId);await log('delete','tx',id,t,null);toast('تم الحذف');render();
    }
  }
  else if(a==='tx-confirm'){const t=S.txs.find(x=>x.id===id);const b=clone(t);t.status='confirmed';await put('txs',t);await log('confirm','tx',id,b,t);closeSheet();toast('تم التأكيد');render();}
  else if(a==='collect')payForm('tx',id);
  else if(a==='p-save')savePay(el.dataset.kind,id);
  else if(a==='add-liab')liabForm();
  else if(a==='l-save')saveLiab(id);
  else if(a==='liab-open')liabDetail(id);
  else if(a==='liab-edit')liabForm(S.liabs.find(x=>x.id===id));
  else if(a==='liab-pay')payForm('liab',id);
  else if(a==='liab-del'){
    const l=S.liabs.find(x=>x.id===id);
    if(await confirmSheet('حذف الالتزام','هيتحذف الالتزام '+l.creditor+(l.payments.length?' وكل سداداته (السيولة هترجع كأنها ما اتخصمتش)':'')+'.','حذف',true)){S.liabs=S.liabs.filter(x=>x.id!==id);await del('liabs',id);await log('delete','liab',id,l,null);toast('تم الحذف');render();}
  }
  else if(a==='tf'){txf.type=v;render();}
  else if(a==='rk'){rep.kind=v;render();}
  else if(a==='rprev'){rep.anchor=HC.shift(rep.kind,rep.anchor,-1);render();}
  else if(a==='rnext'){rep.anchor=HC.shift(rep.kind,rep.anchor,1);render();}
  else if(a==='add-project'){const n=await askText('مشروع جديد','اسم المشروع','','إضافة');if(n){const p={id:uid(),name:n,archived:false,created:Date.now()};S.projects.push(p);await put('projects',p);const ac={id:uid(),projectId:p.id,name:'الخزنة (كاش)'};S.accounts.push(ac);await put('accounts',ac);await log('create','project',p.id,null,p);render();}}
  else if(a==='ren-project'){const p=proj(id);const n=await askText('تعديل اسم المشروع','الاسم',p.name,'حفظ');if(n&&n!==p.name){const b=clone(p);p.name=n;await put('projects',p);await log('update','project',id,b,p);render();}}
  else if(a==='arch-project'){const p=proj(id);if(await confirmSheet(p.archived?'استرجاع المشروع':'أرشفة المشروع',p.archived?'هيرجع يظهر في القوائم.':'هيختفي من القوائم، وبياناته وأرصدته تفضل محفوظة ومتتمسحش.','تأكيد')){const b=clone(p);p.archived=!p.archived;await put('projects',p);await log('archive','project',id,b,p);render();}}
  else if(a==='add-acc'){const n=await askText('حساب جديد','اسم الحساب (مثال: البنك الأهلي، إنستاباي)','','إضافة');if(n){const ac={id:uid(),projectId:id,name:n};S.accounts.push(ac);await put('accounts',ac);await log('create','account',ac.id,null,ac);render();}}
  else if(a==='open-bal')openBalForm(id);
  else if(a==='ob-save')saveOpenBal(id);
  else if(a==='ren-acc'){const ac=acct(id);const n=await askText('تعديل اسم الحساب','الاسم',ac.name,'حفظ');if(n&&n!==ac.name){const b=clone(ac);ac.name=n;await put('accounts',ac);await log('update','account',id,b,ac);render();}}
  else if(a==='add-cat'){const n=await askText(v==='income'?'مصدر إيراد جديد':'تصنيف جديد','الاسم','','إضافة');if(n){const c={id:uid(),kind:v,name:n};S.categories.push(c);await put('categories',c);await log('create','category',c.id,null,c);render();}}
  else if(a==='ren-cat'){const c=cat(id);const n=await askText('تعديل','الاسم',c.name,'حفظ');if(n&&n!==c.name){const b=clone(c);c.name=n;await put('categories',c);await log('update','category',id,b,c);render();}}
  else if(a==='del-cat'){const c=cat(id);if(S.txs.some(t=>t.categoryId===id))return toast('التصنيف مستخدم في عمليات، عدّل اسمه بدل الحذف');if(await confirmSheet('حذف التصنيف',c.name,'حذف',true)){S.categories=S.categories.filter(x=>x.id!==id);await del('categories',id);await log('delete','category',id,c,null);render();}}
  else if(a==='export')doExport(false);
  else if(a==='share')doExport(true);
  else if(a==='import'){$('#impfile').click();}
  else if(a==='undo-import')undoImport();
  else if(a==='wipe'){
    if(await confirmSheet('مسح كل البيانات','هيتمسح كل شيء من الجهاز (المشاريع والعمليات والالتزامات). هتتحفظ نسخة قبل المسح داخل التطبيق. خد نسخة احتياطية الأول لو مش متأكد.','مسح كل شيء',true)){
      if(!await replaceAll({projects:[],accounts:[],categories:[],txs:[],liabs:[],audit:[],receipts:[]},'wipe'))return toast('المسح ماحصلش ومفيش أي حاجة اتغيرت');
      await seed();await log('wipe','data','',null,null,'مسح كل البيانات');toast('تم المسح');view='home';render();
    }
  }
});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='scope'){scope=t.value;render();}
  else if(t.id==='racc'){rep.acc=t.value;render();}
  else if(t.id==='impfile'){const f=t.files[0];t.value='';if(f)doImport(f);}
  else if(t.id==='f-proj')drawTx();
});
document.addEventListener('input',e=>{
  if(e.target.id==='q'){txf.q=e.target.value;const pos=e.target.selectionStart;render();const q=$('#q');q.focus();q.setSelectionRange(pos,pos);}
});
/* ---------- boot ---------- */
window.HISABATI={get S(){return S;},get META(){return META;}};
(async function(){
  db=await open();
  await loadAll();
  if(!META.seeded&&!S.projects.length)await seed();
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
  render();
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  window.__ready=true;
})();
})();
