/* LONGdreamin 核心：四個面板共用的登入、同步、離線佇列（資料在 Google 試算表，經 Apps Script 讀寫） */
(function(){
  const CFG_K="ld.gas.v1",CACHE_K="ld.gas.cache.v2",Q_K="ld.gas.queue.v1";
  const PREFIX={board:"",ccg:"cc.",deep:"dk.",money:"mm."};
  const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}}};
  const cfg=()=>ls.get(CFG_K,null);
  const err=(m,code,retryable)=>Object.assign(new Error(m),{code,retryable:!!retryable});
  async function call(body){const c=cfg();if(!c)throw err("未設定","not_configured");
    let r;try{r=await fetch(c.url,{method:"POST",body:JSON.stringify({...body,key:c.key}),redirect:"follow"})}catch(e){throw err("連不上","offline",true)}
    let j;try{j=await r.json()}catch(e){throw err("回應錯誤","bad_response",true)}
    if(!j.ok)throw err(j.error||"錯誤",j.error==="unknown action"?"old_backend":(j.code||"tool_error"));return j.data}

  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  let store=ls.get(CACHE_K,{rev:"",docs:{}}),queue=ls.get(Q_K,{}),fresh=false,online=true,epoch=0;
  const L=[],pend={},stateCbs=[];
  const docsOf=c=>store.docs[c]||(store.docs[c]={});
  const split=k=>{const i=k.lastIndexOf("/");return [k.slice(0,i),k.slice(i+1)]};
  const waiting=()=>Object.keys(queue).length;
  function view(c){const d={...docsOf(c)};for(const k in queue){const [qc,id]=split(k);if(qc!==c)continue;queue[k]===null?delete d[id]:d[id]=queue[k]}return d}
  const metaOf=()=>({fromCache:!fresh||!online,hasPendingWrites:waiting()>0});
  const docSnap=(coll,id)=>{const d=view(coll)[id];return {id,exists:d!==undefined,data:()=>clone(d),metadata:metaOf()}};
  const colSnap=coll=>{const v=view(coll);return {docs:Object.keys(v).map(id=>({id,exists:true,data:()=>clone(v[id])})),metadata:metaOf()}};
  function fire(l){try{l.cb(l.id?docSnap(l.coll,l.id):colSnap(l.coll))}catch(e){console.error(e)}}
  function emit(){L.slice().forEach(fire);tell()}
  function tell(){const s={online,fresh,waiting:waiting()};stateCbs.forEach(f=>{try{f(s)}catch(e){}})}

  function drop(e){const off=e.code==="offline"||e.code==="bad_response";if(off&&online){online=false;emit()}else tell()}
  let pulling=false;
  async function pull(){if(pulling||!cfg())return;pulling=true;const ep=epoch;
    try{const r=await call({action:"all",v:2,rev:fresh?store.rev:""});online=true;kf=0;
      if(ep!==epoch){setTimeout(pull,300);return}            // 讀取途中剛寫入過，這份是舊的，重讀
      fresh=true;if(!r.same){store={rev:r.rev,docs:r.docs};ls.set(CACHE_K,store)}emit()}
    catch(e){drop(e);if(e.code==="bad_key")keyFail();L.forEach(l=>{try{l.err&&l.err(e)}catch(x){}})}
    finally{pulling=false}}
  let flushing=false,ft=null,backoff=1500;
  function sched(ms){clearTimeout(ft);ft=setTimeout(flush,ms)}
  async function flush(){if(flushing||!cfg())return;const keys=Object.keys(queue);if(!keys.length)return;flushing=true;
    const sent={},writes=keys.map(k=>{const [coll,id]=split(k);sent[k]=JSON.stringify(queue[k]);return {coll,id,data:queue[k]}});
    try{const r=await call({action:"write",v:2,writes});epoch++;online=true;
      writes.forEach(w=>{const k=w.coll+"/"+w.id;w.data===null?delete docsOf(w.coll)[w.id]:docsOf(w.coll)[w.id]=w.data;if(JSON.stringify(queue[k])===sent[k])delete queue[k]});
      store.rev="";ls.set(CACHE_K,store);ls.set(Q_K,queue);backoff=1500;flushing=false;
      writes.forEach(w=>{const k=w.coll+"/"+w.id;if(pend[k]&&!(k in queue)){pend[k].forEach(f=>f());delete pend[k]}});
      if(waiting())sched(300);else emit()}
    catch(e){flushing=false;drop(e);if(e.code==="bad_key"){keyFail();return}backoff=Math.min(backoff*2,60000);sched(backoff)}}
  let kf=0;function keyFail(){if(++kf<3){setTimeout(()=>{pull();flush()},2000);return}showSetup("密鑰錯誤，請重新設定")}
  function put(coll,id,data){const k=coll+"/"+id;queue[k]=data===null?null:clone(data);
    if(!ls.set(Q_K,queue)){try{localStorage.removeItem(CACHE_K)}catch(e){}ls.set(Q_K,queue)}   // 空間不足時，先犧牲快取，保住還沒送出的修改
    emit();sched(400);return new Promise(res=>{(pend[k]=pend[k]||[]).push(res)})}

  function dbFor(p){
    const listen=(coll,id,cb,er)=>{const l={coll,id,cb,err:er};L.push(l);setTimeout(()=>L.includes(l)&&fire(l),0);return ()=>{const i=L.indexOf(l);if(i>=0)L.splice(i,1)}};
    const doc=(c,id)=>({id,set:d=>put(c,id,d),update:d=>put(c,id,{...(view(c)[id]||{}),...d}),delete:()=>put(c,id,null),get:async()=>docSnap(c,id),onSnapshot:(cb,er)=>listen(c,id,cb,er)});
    return {collection:c=>({doc:id=>doc(p+c,id),get:async()=>colSnap(p+c),onSnapshot:(cb,er)=>listen(p+c,null,cb,er)}),doc:path=>{const [c,id]=split(path);return doc(p+c,id)}}}

  /* 記帳試算表：同一瞬間的多個讀取合併成一次，Apps Script 才不會塞車 */
  let batch=null;
  function readRange(range){return new Promise((ok,no)=>{if(!batch){const b=batch=[];setTimeout(async()=>{batch=null;
      try{const r=await call({action:"sheet",op:"get",ranges:b.map(x=>x.range)});b.forEach((x,i)=>{const v=r.ranges[i];v.error?x.no(err(v.error,"tool_error")):x.ok({values:v.values||[]})})}
      catch(e){b.forEach(x=>x.no(e))}},20)}batch.push({range,ok,no})})}
  const mcp={callTool:async(server,tool,input)=>{
    if(tool==="get_values")return {payload:await readRange(input.range)};
    if(tool==="update_values")return {payload:await call({action:"sheet",op:"update",range:input.range,values:input.values})};
    if(tool==="append_values")return {payload:await call({action:"sheet",op:"append",range:input.range,values:input.values})};
    return {payload:await call({action:"cal",tool,input})}}};
  const user={isOwner:async()=>true,canEdit:async()=>true,id:async()=>"owner",me:async()=>({id:"owner"})};

  /* 私人設定（不放在公開程式碼裡）：等第一次讀到資料再交給面板 */
  function priv(id){return new Promise(res=>{let done=false;const fin=v=>{if(done)return;done=true;off();clearTimeout(t);res(v)};
    const l={coll:"priv",id,cb:s=>{if(s.exists)fin(s.data());else if(!s.metadata.fromCache)fin(null)},err:()=>{}};
    const off=()=>{const i=L.indexOf(l);if(i>=0)L.splice(i,1)};L.push(l);const t=setTimeout(()=>fin(null),20000);setTimeout(()=>fire(l),0)})}

  window.LD={
    panel:n=>({use:async w=>!cfg()?null:w==="db"?dbFor(PREFIX[n]):w==="mcp"?mcp:w==="user"?user:null}),
    priv,pull,flush,configured:()=>!!cfg(),onState:f=>{stateCbs.push(f);tell()},showSetup:m=>showSetup(m)};

  try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
  if(cfg()){pull();flush();setInterval(()=>{if(document.visibilityState==="visible"){pull();flush()}},30000)}
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&cfg()){pull();flush()}});
  addEventListener("online",()=>{if(cfg()){flush();pull()}});
  addEventListener("offline",()=>drop({code:"offline"}));

  /* ---- 連線設定 ---- */
  function showSetup(msg){if(document.getElementById("gas-setup"))return;const c=cfg()||{},q=s=>String(s||"").replace(/[&"<>]/g,x=>({"&":"&amp;",'"':"&quot;","<":"&lt;",">":"&gt;"}[x]));
    document.documentElement.classList.add("gas-lock");const w=document.createElement("div");w.id="gas-setup";
    w.innerHTML=`<form><img src="icon-192.png" width="48" height="48" alt=""><h2>連接你的資料</h2>${msg?`<p class="gerr">${q(msg)}</p>`:""}
      <label>網頁應用程式網址<input name="url" type="url" required placeholder="https://script.google.com/macros/s/…/exec" value="${q(c.url)}"></label>
      <label>密鑰<input name="key" type="password" required autocomplete="off" value="${q(c.key)}"></label>
      <p class="gerr" id="gas-err" role="alert" hidden></p>
      <div class="gbtns">${cfg()?`<button type="button" id="gas-x">取消</button>`:""}<button type="submit">連線</button></div></form>`;
    document.body.appendChild(w);const f=w.querySelector("form");
    w.querySelector("#gas-x")?.addEventListener("click",()=>{w.remove();document.documentElement.classList.remove("gas-lock")});
    f.onsubmit=async e=>{e.preventDefault();const url=f.url.value.trim(),key=f.key.value.trim(),b=f.querySelector("[type=submit]"),er=w.querySelector("#gas-err");
      const fail=m=>{er.textContent=m;er.hidden=false;b.disabled=false;b.textContent="連線"};
      b.disabled=true;b.textContent="連線中…";er.hidden=true;
      if(!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)&&!window.LD_TEST)return fail("網址格式不對：要是 https://script.google.com/macros/s/……/exec（部署後「網頁應用程式」那一欄的網址）");
      try{let j;try{const r=await fetch(url+"?action=ping&key="+encodeURIComponent(key),{redirect:"follow"});j=await r.json()}catch(x){throw new Error("連不到後端。請確認部署時「誰可以存取」選的是「所有人」，不是「擁有 Google 帳戶的所有人」")}
        if(!j.ok)throw new Error(j.code==="bad_key"?"密鑰不對，請到 Apps Script「專案設定 → 指令碼屬性」複製 KEY 的值":(j.error||"失敗"));
        ls.set(CFG_K,{url,key});localStorage.removeItem(CACHE_K);location.reload()}
      catch(x){fail(x.message||String(x))}}}
})();
