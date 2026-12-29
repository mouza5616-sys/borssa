"use strict";
const KEY="borssa_orders_v1", PINKEY="borssa_admin_pin_hash", BACKUPKEY="borssa_last_backup_at";
const STATUSES={new:"جديد",confirmed:"تم التأكيد",shipped:"تم الشحن",delivered:"تم التسليم",cancelled:"ملغي"};
const PAYMENTS=["عند الاستلام (معاينة)","إنستاباي","فودافون كاش","فيزا / فوري"];
const MAX_TOTAL=10000000, MAX_ORDERS=5000, MAX_FILE_BYTES=2*1024*1024;
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- validation / normalization (form, storage and imports share this) ---------- */
function latinDigits(s){return String(s??"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g,d=>"۰۱۲۳۴۵۶۷۸۹".indexOf(d))}
function cleanText(v,max,keepNewlines){
  let t=String(v??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,"");
  t=keepNewlines?t.replace(/\r\n?/g,"\n").split("\n").map(x=>x.trim()).filter(Boolean).join("\n")
                 :t.replace(/\s+/g," ").trim();
  return t.slice(0,max);
}
function canonicalPhone(v){
  const p=latinDigits(v).replace(/[\s\-()]/g,"");
  const m=p.match(/^(?:\+?20|0)?(1[0125]\d{8})$/);
  return m?"0"+m[1]:null;
}
function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,9)}
/* Returns a clean order, or null when a required field is invalid. */
function normalizeOrder(o,strict){
  if(!o||typeof o!=="object"||Array.isArray(o))return null;
  const customer=cleanText(o.customer,80);
  const phone=canonicalPhone(o.phone);
  const total=typeof o.total==="number"?o.total:Number(latinDigits(o.total).replace(/[,\s]/g,""));
  if(customer.length<1||!phone)return null;
  if(!Number.isFinite(total)||total<0||total>MAX_TOTAL)return null;
  let status=o.status==null||o.status===""?"new":String(o.status);
  if(!STATUSES[status]){if(strict)return null;status="new"}
  const payment=o.payment==null||o.payment===""?PAYMENTS[0]:cleanText(o.payment,40);
  if(strict&&!PAYMENTS.includes(payment))return null;
  let createdAt;
  if(o.createdAt==null||o.createdAt===""){createdAt=new Date().toISOString()}
  else{
    const d=new Date(o.createdAt);
    if(Number.isNaN(d.getTime())||d.getTime()>Date.now()+86400000)return null;
    createdAt=d.toISOString();
  }
  const rawId=String(o.id??"").trim();
  return{
    id:/^[A-Za-z0-9_-]{1,64}$/.test(rawId)?rawId:newId(),
    createdAt,customer,phone,
    governorate:cleanText(o.governorate,40),
    items:cleanText(o.items,1000,true),
    total:Math.round(total*100)/100,
    payment,status,
    notes:cleanText(o.notes,300)
  };
}
function normalizeList(list,strict){
  const seen=new Set(),clean=[];let invalid=0,duplicates=0;
  for(const o of list){
    const n=normalizeOrder(o,strict);
    if(!n){invalid++;continue}
    if(seen.has(n.id)){duplicates++;continue}
    seen.add(n.id);clean.push(n);
  }
  return{clean,invalid,duplicates};
}
/* Accepts the current backup envelope and the old plain-array export. */
function parseBackupData(data){
  let list=null;
  if(Array.isArray(data)){list=data}
  else if(data&&typeof data==="object"&&Array.isArray(data.orders)){
    if(data.app!=="borssa-orders-backup")throw new Error("not-a-borssa-backup");
    if(Number(data.version)>2)throw new Error("backup-version-too-new");
    list=data.orders;
  }else throw new Error("bad-backup-shape");
  if(list.length>MAX_ORDERS)throw new Error("too-many-orders");
  return normalizeList(list,true);
}
function mergeOrders(current,incoming){
  const ids=new Set(current.map(o=>o.id));
  const added=incoming.filter(o=>!ids.has(o.id));
  return{orders:current.concat(added),added:added.length,duplicates:incoming.length-added.length};
}

function load(){
  try{
    const a=JSON.parse(localStorage.getItem(KEY)||"[]");
    return Array.isArray(a)?normalizeList(a.slice(0,MAX_ORDERS)).clean:[];
  }catch(e){return[]}
}
let orders=load();
function save(){
  try{localStorage.setItem(KEY,JSON.stringify(orders));return true}
  catch(e){alert("تعذر الحفظ في المتصفح (المساحة ممتلئة غالبًا). نزّل نسخة احتياطية الآن ثم احذف طلبات قديمة.");return false}
}
async function hash(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("borssa:"+t));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}

/* PIN gate (client-side only) */
const storedPin=localStorage.getItem(PINKEY);
if(!storedPin)$("#gateHint").textContent="أول مرة: اختر رقمًا سريًا للوحة على هذا الجهاز";
async function tryGate(){
  const pin=$("#pin").value.trim();
  if(pin.length<4){$("#gateErr").textContent="الرقم السري 4 أرقام على الأقل";return}
  const h=await hash(pin);
  if(!storedPin){localStorage.setItem(PINKEY,h)}
  else if(h!==storedPin){$("#gateErr").textContent="الرقم السري غير صحيح";return}
  $("#gate").hidden=true;$("#app").hidden=false;render();
}
$("#gateBtn").addEventListener("click",tryGate);
$("#pin").addEventListener("keydown",e=>{if(e.key==="Enter")tryGate()});
$("#lockBtn").addEventListener("click",()=>location.reload());

/* Local (device) calendar day, so "today" matches Egypt time, not UTC. */
function localDay(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
function todayStr(){return localDay(new Date())}
function orderDay(o){const d=new Date(o.createdAt);return Number.isNaN(d.getTime())?"":localDay(d)}
function orderTime(o){const d=new Date(o.createdAt);return Number.isNaN(d.getTime())?"":String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")}
function money(n){return Number(n||0).toLocaleString("ar-EG")+" ج"}

function renderStats(){
  const today=orders.filter(o=>orderDay(o)===todayStr()&&o.status!=="cancelled");
  const sum=a=>a.reduce((s,o)=>s+Number(o.total||0),0);
  const by=s=>orders.filter(o=>o.status===s).length;
  $("#stats").innerHTML=[
    ["طلبات اليوم",today.length],["إجمالي اليوم",money(sum(today))],
    ["جديد",by("new")],["تم التأكيد",by("confirmed")],
    ["تم الشحن",by("shipped")],["تم التسليم",by("delivered")],["ملغي",by("cancelled")],
    ["كل الطلبات",orders.length],["إجمالي الكل (بدون الملغي)",money(sum(orders.filter(o=>o.status!=="cancelled")))]
  ].map(([l,v])=>`<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
  const last=localStorage.getItem(BACKUPKEY);
  const lastDate=last?new Date(last):null;
  const stale=!lastDate||Number.isNaN(lastDate.getTime())||Date.now()-lastDate.getTime()>7*86400000;
  $("#lastBackup").textContent=orders.length===0?"لا توجد طلبات بعد، فلا حاجة لنسخة احتياطية الآن."
    :!lastDate||Number.isNaN(lastDate.getTime())?"⚠️ لم تُنزَّل أي نسخة احتياطية من هذا الجهاز بعد."
    :"آخر نسخة احتياطية: "+localDay(lastDate)+(stale?" — مرّ أكثر من أسبوع، نزّل نسخة جديدة.":"");
}

/* Arabic-insensitive search: hamza/taa-marbuta/alef-maqsura variants, diacritics, Arabic digits. */
function normSearch(s){
  return latinDigits(s).toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g,"")
    .replace(/[إأآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/ؤ/g,"و").replace(/ئ/g,"ي")
    .trim();
}
function filtered(){
  const q=normSearch($("#search").value), qDigits=q.replace(/\D/g,"");
  const st=$("#statusFilter").value, day=$("#dayFilter").value;
  return orders.filter(o=>{
    if(st&&o.status!==st)return false;
    if(day&&orderDay(o)!==day)return false;
    if(!q)return true;
    const hay=normSearch([o.customer,o.governorate,o.items,o.notes,o.payment,STATUSES[o.status]||"",o.id].join(" "));
    return hay.includes(q)||(qDigits.length>=3&&o.phone.includes(qDigits));
  }).sort((a,b)=>(b.createdAt||"").localeCompare(a.createdAt||""));
}

function render(){
  renderStats();
  const list=filtered();
  $("#countLabel").textContent=`(${list.length} من ${orders.length})`;
  if(!list.length){$("#ordersWrap").innerHTML='<div class="empty">لا توجد طلبات مطابقة. أضف أول طلب من النموذج بالأعلى.</div>';return}
  $("#ordersWrap").innerHTML=`<table><thead><tr><th>التاريخ</th><th>العميل</th><th>المنتجات</th>
    <th>الإجمالي</th><th>الدفع</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>${
    list.map(o=>`<tr>
      <td>${esc(orderDay(o))}<br><span class="muted">${esc(orderTime(o))}</span></td>
      <td><b>${esc(o.customer)}</b><br><a class="wa" target="_blank" rel="noopener noreferrer"
        href="https://wa.me/20${esc(o.phone.slice(1))}">${esc(o.phone)}</a>
        ${o.governorate?`<br><span class="muted">${esc(o.governorate)}</span>`:""}
        ${o.notes?`<br><span class="muted">${esc(o.notes)}</span>`:""}</td>
      <td>${esc(o.items||"—").replace(/\n/g,"<br>")}</td>
      <td><b>${esc(money(o.total))}</b></td><td>${esc(o.payment||"—")}</td>
      <td><span class="badge st-${esc(o.status)}">${esc(STATUSES[o.status]||o.status)}</span><br>
        <select class="u-a7" data-status="${esc(o.id)}" aria-label="تغيير حالة الطلب">
          ${Object.entries(STATUSES).map(([v,l])=>`<option value="${v}"${v===o.status?" selected":""}>${l}</option>`).join("")}
        </select></td>
      <td><button class="danger small" data-del="${esc(o.id)}" aria-label="حذف الطلب">حذف</button></td>
    </tr>`).join("")}</tbody></table>`;
  document.querySelectorAll("[data-status]").forEach(sel=>sel.addEventListener("change",()=>{
    const o=orders.find(x=>x.id===sel.dataset.status);
    if(!o||!STATUSES[sel.value]){render();return}
    const sensitive=sel.value==="cancelled"||o.status==="delivered"||o.status==="cancelled";
    if(sensitive&&!confirm(`تغيير حالة طلب ${o.customer} من «${STATUSES[o.status]}» إلى «${STATUSES[sel.value]}»؟`)){render();return}
    o.status=sel.value;if(!save())render();else render();
  }));
  document.querySelectorAll("[data-del]").forEach(btn=>btn.addEventListener("click",()=>{
    const o=orders.find(x=>x.id===btn.dataset.del);
    if(o&&confirm(`حذف طلب ${o.customer} نهائيًا؟ لا يمكن التراجع إلا من نسخة احتياطية.`)){
      orders=orders.filter(x=>x.id!==btn.dataset.del);save();render();
    }}));
}

$("#orderForm").addEventListener("submit",e=>{
  e.preventDefault();
  const f=new FormData(e.target);
  const order=normalizeOrder({
    customer:f.get("customer"),phone:f.get("phone"),governorate:f.get("governorate"),
    items:f.get("items"),total:f.get("total"),payment:f.get("payment"),
    status:f.get("status"),notes:f.get("notes")
  });
  if(!order||order.customer.length<2||order.total<=0){
    $("#formErr").textContent="راجع البيانات: الاسم حرفان على الأقل، ورقم هاتف مصري صحيح (01xxxxxxxxx)، وإجمالي أكبر من صفر.";
    return;
  }
  const dup=orders.some(o=>o.phone===order.phone&&o.total===order.total&&o.items===order.items&&orderDay(o)===todayStr()&&o.status!=="cancelled");
  if(dup&&!confirm("يوجد طلب اليوم بنفس الرقم والإجمالي والمنتجات. حفظه كطلب جديد أيضًا؟"))return;
  $("#formErr").textContent="";
  orders.push(order);
  if(save()){e.target.reset()}
  render();
});
["search","statusFilter","dayFilter"].forEach(id=>$("#"+id).addEventListener("input",render));
$("#clearFilters").addEventListener("click",()=>{$("#search").value="";$("#statusFilter").value="";$("#dayFilter").value="";render()});

function download(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement("a");a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function backupPayload(list){
  return JSON.stringify({app:"borssa-orders-backup",version:2,exportedAt:new Date().toISOString(),count:list.length,orders:list},null,2);
}
function downloadBackup(prefix){
  download(prefix+"-"+todayStr()+".json",backupPayload(orders),"application/json");
  try{localStorage.setItem(BACKUPKEY,new Date().toISOString())}catch(e){}
  renderStats();
}
$("#exportJson").addEventListener("click",()=>downloadBackup("borssa-backup"));
$("#backupBtn").addEventListener("click",()=>{
  downloadBackup("borssa-backup");
  $("#backupMsg").textContent=`تم تنزيل نسخة احتياطية بها ${orders.length} طلب. احفظ الملف في مكان آمن.`;
});

/* CSV: neutralize spreadsheet formulas even after leading spaces/tabs (OWASP). */
function csvCell(v){
  if(typeof v==="number"&&Number.isFinite(v))return String(v);
  let t=String(v??"");
  if(/^\s*[=+\-@|%]/.test(t)||/^[\t\r]/.test(t))t="'"+t;
  return '"'+t.replace(/"/g,'""')+'"';
}
$("#exportCsv").addEventListener("click",()=>{
  const rows=[["التاريخ","العميل","الهاتف","المحافظة","المنتجات","الإجمالي","الدفع","الحالة","ملاحظات","المعرف"],
    ...orders.map(o=>[orderDay(o),o.customer,o.phone,o.governorate,o.items,o.total,o.payment,STATUSES[o.status]||o.status,o.notes,o.id])];
  download("borssa-orders-"+todayStr()+".csv","﻿"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n"),"text/csv;charset=utf-8");
});

$("#importBtn").addEventListener("click",()=>$("#importFile").click());
$("#importFile").addEventListener("change",async e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file)return;
  const msg=$("#backupMsg");msg.textContent="";
  if(file.size>MAX_FILE_BYTES){alert("الملف كبير جدًا (الحد 2 ميجابايت). تأكد أنه ملف نسخة احتياطية صحيح.");return}
  let parsed;
  try{parsed=parseBackupData(JSON.parse(await file.text()))}
  catch(err){
    alert(err&&err.message==="backup-version-too-new"
      ?"هذه النسخة من إصدار أحدث من اللوحة. حدّث الصفحة ثم حاول مجددًا."
      :"ملف غير صالح: ليس نسخة احتياطية لطلبات بورصة.");
    return;
  }
  const {clean,invalid,duplicates}=parsed;
  if(!clean.length){alert(`لا توجد طلبات صالحة في الملف (${invalid} غير صالح). لم يتغير شيء.`);return}
  const mode=document.querySelector('input[name="restoreMode"]:checked')?.value||"merge";
  const skipped=(invalid?`، وسيُتخطى ${invalid} غير صالح`:"")+(duplicates?`، و${duplicates} مكرر داخل الملف`:"");
  if(mode==="replace"){
    if(!confirm(`استبدال كل الطلبات الحالية (${orders.length}) بطلبات الملف (${clean.length}${skipped})؟\nستُنزَّل أولًا نسخة أمان من الطلبات الحالية.`))return;
    downloadBackup("borssa-backup-before-restore");
    orders=clean;
    if(save())msg.textContent=`تمت الاستعادة بالاستبدال: ${clean.length} طلب الآن${skipped}.`;
  }else{
    const merged=mergeOrders(orders,clean);
    if(!merged.added){alert(`كل طلبات الملف (${clean.length}) موجودة أصلًا، فلم يُضف شيء${skipped}.`);return}
    if(!confirm(`دمج الملف مع الحالي؟ سيُضاف ${merged.added} طلب جديد، ويُتخطى ${merged.duplicates} موجود أصلًا${skipped}.`))return;
    orders=merged.orders;
    if(save())msg.textContent=`تم الدمج: أُضيف ${merged.added} طلب، وتُخطي ${merged.duplicates} مكرر${skipped}.`;
  }
  render();
});
