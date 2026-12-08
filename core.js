/* HISABATI core: pure accounting logic. All money = integer piasters (1 EGP = 100). */
(function(root){
const HC={};
HC.TYPES={income:'إيراد',expense:'مصروف',transfer:'تحويل',capital_in:'رأس مال (إيداع)',capital_out:'سحب رأس مال',opening:'رصيد افتتاحي'};
HC.OPEN_PARTY='رصيد افتتاحي';HC.OPEN_DESC='رصيد افتتاحي عند بداية التسجيل في التطبيق';
/* records saved by the previous version as capital_in with the exact opening-balance marker */
HC.isLegacyOpening=t=>!!t&&t.type==='capital_in'&&t.party===HC.OPEN_PARTY&&t.desc===HC.OPEN_DESC;
HC.AR='٠١٢٣٤٥٦٧٨٩';
HC.parseMoney=function(s){
  s=String(s==null?'':s).replace(/[٠-٩]/g,d=>HC.AR.indexOf(d)).replace(/[٫]/g,'.').replace(/[,،\s]/g,'');
  if(!/^\d{1,11}(\.\d{1,2})?$/.test(s))return null;
  const p=s.split('.');
  return parseInt(p[0],10)*100+parseInt(((p[1]||'')+'00').slice(0,2),10);
};
HC.fmt=function(p){
  const neg=p<0,a=Math.abs(p),w=Math.trunc(a/100),c=a%100;
  let t=String(w).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  if(c)t+='.'+String(c).padStart(2,'0');
  return (neg?'-':'')+t;
};
HC.pad=n=>String(n).padStart(2,'0');
HC.dk=function(ts){const d=new Date(ts);return d.getFullYear()+'-'+HC.pad(d.getMonth()+1)+'-'+HC.pad(d.getDate());};
HC.confirmed=t=>t.status!=='pending';
HC.paidOf=t=>(t.payments||[]).reduce((s,p)=>s+p.amount,0);
HC.remOf=t=>t.amount-HC.paidOf(t);
HC.liabPaid=l=>(l.payments||[]).reduce((s,p)=>s+p.amount,0);
HC.liabRem=l=>l.amount-HC.liabPaid(l);
HC.liabStatus=function(l,now){
  const r=HC.liabRem(l);
  if(r<=0)return 'paid';
  if(l.due&&l.due<HC.dk(now||Date.now()))return 'overdue';
  return HC.liabPaid(l)>0?'partial':'unpaid';
};
/* every cash movement of one account, derived only from records */
HC.events=function(S,accId){
  const ev=[];
  S.txs.forEach(t=>{
    if(!HC.confirmed(t))return;
    if(t.type==='income'){(t.payments||[]).forEach(p=>{if(p.accountId===accId)ev.push({ts:p.ts,delta:p.amount,kind:'income',ref:t.id,label:t.party||'إيراد'});});}
    else if(t.type==='expense'){if(t.accountId===accId)ev.push({ts:t.ts,delta:-t.amount,kind:'expense',ref:t.id,label:t.party||'مصروف'});}
    else if(t.type==='transfer'){
      if(t.accountId===accId)ev.push({ts:t.ts,delta:-t.amount,kind:'transfer',ref:t.id,label:'تحويل صادر'});
      if(t.toAccountId===accId)ev.push({ts:t.ts,delta:t.amount,kind:'transfer',ref:t.id,label:'تحويل وارد'});
    }
    else if(t.type==='capital_in'){if(t.accountId===accId)ev.push({ts:t.ts,delta:t.amount,kind:'capital_in',ref:t.id,label:'إيداع رأس مال'});}
    else if(t.type==='capital_out'){if(t.accountId===accId)ev.push({ts:t.ts,delta:-t.amount,kind:'capital_out',ref:t.id,label:'سحب رأس مال'});}
    else if(t.type==='opening'){if(t.accountId===accId)ev.push({ts:t.ts,delta:t.amount,kind:'opening',ref:t.id,label:'رصيد افتتاحي'});}
  });
  (S.liabs||[]).forEach(l=>(l.payments||[]).forEach(p=>{if(p.accountId===accId)ev.push({ts:p.ts,delta:-p.amount,kind:'liab_pay',ref:l.id,label:'سداد التزام: '+l.creditor});}));
  ev.sort((a,b)=>a.ts-b.ts);
  return ev;
};
HC.balance=(S,accId)=>HC.events(S,accId).reduce((s,e)=>s+e.delta,0);
HC.liquidity=(S,pid)=>S.accounts.filter(a=>a.projectId===pid).reduce((s,a)=>s+HC.balance(S,a.id),0);
HC.statement=function(S,accId){
  let run=0;
  return HC.events(S,accId).map(e=>{run+=e.delta;return Object.assign({},e,{balance:run});});
};
/* totals for a project (pid) or null = each computed per project by caller. range [from,to) in ms */
HC.totals=function(S,pid,from,to){
  const inR=ts=>(from==null||ts>=from)&&(to==null||ts<to);
  const ok=t=>(pid==null||t.projectId===pid)&&HC.confirmed(t);
  const o={revenue:0,collected:0,expenses:0,capitalIn:0,capitalOut:0,opening:0,liabPaid:0,transfers:0};
  S.txs.forEach(t=>{
    if(!ok(t))return;
    if(t.type==='income'){ if(inR(t.ts))o.revenue+=t.amount; (t.payments||[]).forEach(p=>{if(inR(p.ts))o.collected+=p.amount;}); }
    else if(!inR(t.ts))return;
    else if(t.type==='expense')o.expenses+=t.amount;
    else if(t.type==='capital_in')o.capitalIn+=t.amount;
    else if(t.type==='capital_out')o.capitalOut+=t.amount;
    else if(t.type==='opening')o.opening+=t.amount;
    else if(t.type==='transfer')o.transfers+=t.amount;
  });
  (S.liabs||[]).forEach(l=>{ if(pid!=null&&l.projectId!==pid)return; (l.payments||[]).forEach(p=>{if(inR(p.ts))o.liabPaid+=p.amount;}); });
  o.net=o.revenue-o.expenses;
  return o;
};
HC.receivables=(S,pid)=>S.txs.filter(t=>t.type==='income'&&HC.confirmed(t)&&(pid==null||t.projectId===pid)).reduce((s,t)=>s+HC.remOf(t),0);
HC.dueTotal=(S,pid)=>(S.liabs||[]).filter(l=>pid==null||l.projectId===pid).reduce((s,l)=>s+HC.liabRem(l),0);
HC.byCategory=function(S,pid,from,to){
  const m={};
  S.txs.forEach(t=>{
    if(t.type!=='expense'||!HC.confirmed(t)||(pid!=null&&t.projectId!==pid)||t.ts<from||t.ts>=to)return;
    m[t.categoryId||'-']=(m[t.categoryId||'-']||0)+t.amount;
  });
  return Object.keys(m).map(k=>({categoryId:k,amount:m[k]})).sort((a,b)=>b.amount-a.amount);
};
HC.range=function(kind,anchor){
  const d=new Date(anchor);d.setHours(0,0,0,0);
  let s,e;
  if(kind==='day'){s=new Date(d);e=new Date(d);e.setDate(e.getDate()+1);}
  else if(kind==='week'){const back=(d.getDay()+1)%7;s=new Date(d);s.setDate(s.getDate()-back);e=new Date(s);e.setDate(e.getDate()+7);}
  else{s=new Date(d.getFullYear(),d.getMonth(),1);e=new Date(d.getFullYear(),d.getMonth()+1,1);}
  return [s.getTime(),e.getTime()];
};
HC.shift=function(kind,anchor,n){
  const d=new Date(anchor);
  if(kind==='day')d.setDate(d.getDate()+n);else if(kind==='week')d.setDate(d.getDate()+7*n);else{d.setDate(1);d.setMonth(d.getMonth()+n);}
  return d.getTime();
};
/* validation of a backup payload; returns error string or null */
HC.validate=function(d){
  if(!d||d.app!=='HISABATI'||!d.data)return 'ملف غير صالح';
  const x=d.data;
  for(const k of ['projects','accounts','categories','txs','liabs','audit'])if(!Array.isArray(x[k]))return 'ملف ناقص: '+k;
  for(const k of ['projects','accounts','categories','txs','liabs','audit','receipts']){if(x[k]==null)continue;if(!Array.isArray(x[k]))return 'قائمة غير صالحة: '+k;if(x[k].some(o=>!o||typeof o!=='object'||typeof o.id!=='string'||!o.id))return 'سجل بدون معرف: '+k;}
  const acc=new Set(x.accounts.map(a=>a.id)),proj=new Set(x.projects.map(p=>p.id));
  if(x.accounts.some(a=>!proj.has(a.projectId)))return 'حساب بدون مشروع';
  for(const t of x.txs){
    if(!HC.TYPES[t.type]||!Number.isInteger(t.amount)||t.amount<=0||!Number.isFinite(t.ts))return 'عملية غير صالحة';
    if(!proj.has(t.projectId))return 'عملية بدون مشروع';
    if(t.type==='income'){if(!(t.payments||[]).every(p=>Number.isInteger(p.amount)&&p.amount>0&&acc.has(p.accountId)))return 'دفعة غير صالحة';}
    else if(!acc.has(t.accountId)||(t.type==='transfer'&&!acc.has(t.toAccountId)))return 'حساب غير موجود';
  }
  for(const l of x.liabs){if(!Number.isInteger(l.amount)||l.amount<=0||!proj.has(l.projectId))return 'التزام غير صالح';if(!(l.payments||[]).every(p=>Number.isInteger(p.amount)&&p.amount>0&&acc.has(p.accountId)))return 'سداد غير صالح';}
  return null;
};
root.HC=HC;
})(typeof window!=='undefined'?window:globalThis);
if(typeof module!=='undefined')module.exports=HC;
