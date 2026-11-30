/* GitHub Pages 版：用 Google Apps Script 取代 claude.ai 的 db / mcp */
(function(){
  const CFG_K="ld.gas.v1",CACHE_K="ld.gas.cache.v1",Q_K="ld.gas.queue.v1";
  const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
  const cfg=()=>ls.get(CFG_K,null);
  async function call(body){const c=cfg();if(!c)throw Object.assign(new Error("未設定"),{code:"not_configured"});
    let r;try{r=await fetch(c.url,{method:"POST",body:JSON.stringify({...body,key:c.key}),redirect:"follow"})}catch(e){throw Object.assign(new Error("連不上"),{code:"offline",retryable:true})}
    let j;try{j=await r.json()}catch(e){throw Object.assign(new Error("回應錯誤"),{code:"bad_response",retryable:true})}
    if(!j.ok)throw Object.assign(new Error(j.error||"錯誤"),{code:j.code||"tool_error"});return j.data}
  window.gasCall=call;

  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  let store=ls.get(CACHE_K,{rev:"",docs:{tasks:{},events:{},meta:{},ccg:{}}});
  let queue=ls.get(Q_K,{});   // "coll/id" -> data | null
  let fresh=false;const L=[];
  const docsOf=c=>store.docs[c]||(store.docs[c]={});
  function view(c){const d={...docsOf(c)};for(const k in queue){const [qc,id]=k.split("/");if(qc!==c)continue;queue[k]===null?delete d[id]:d[id]=queue[k]}return d}
  function emit(){L.forEach(l=>{try{if(l.id){const d=view(l.coll)[l.id];l.cb({id:l.id,exists:d!==undefined,data:()=>clone(d)})}
      else{const v=view(l.coll);l.cb({docs:Object.keys(v).map(id=>({id,data:()=>clone(v[id])})),metadata:{fromCache:!fresh,hasPendingWrites:Object.keys(queue).length>0}})}}catch(e){console.error(e)}})}
  let pulling=false;
  async function pull(){if(pulling||!cfg())return;pulling=true;
    try{const r=await call({action:"all",rev:fresh?store.rev:""});fresh=true;kf=0;
      if(!r.same){store={rev:r.rev,docs:r.docs};ls.set(CACHE_K,store)}emit()}
    catch(e){if(e.code==="bad_key")keyFail();L.forEach(l=>l.err&&l.err(e))}
    finally{pulling=false}}
  let flushing=false,ft=null,backoff=1500;
  function sched(ms){clearTimeout(ft);ft=setTimeout(flush,ms)}
  async function flush(){if(flushing||!cfg())return;const keys=Object.keys(queue);if(!keys.length)return;flushing=true;
    const writes=keys.map(k=>{const i=k.indexOf("/");return {coll:k.slice(0,i),id:k.slice(i+1),data:queue[k]}});const sent={};keys.forEach(k=>sent[k]=JSON.stringify(queue[k]));
    try{const r=await call({action:"write",writes});
      writes.forEach(w=>{const k=w.coll+"/"+w.id;w.data===null?delete docsOf(w.coll)[w.id]:docsOf(w.coll)[w.id]=w.data;if(JSON.stringify(queue[k])===sent[k])delete queue[k]});
      store.rev=r.rev;ls.set(CACHE_K,store);ls.set(Q_K,queue);backoff=1500;flushing=false;
      writes.forEach(w=>{const p=pend[w.coll+"/"+w.id];if(p&&!queue[w.coll+"/"+w.id]){p.forEach(f=>f[0]());delete pend[w.coll+"/"+w.id]}});
      if(Object.keys(queue).length)sched(300);else emit()}
    catch(e){flushing=false;if(e.code==="bad_key"){keyFail();return}backoff=Math.min(backoff*2,60000);sched(backoff)}}
  let kf=0;async function keyFail(){if(++kf<3){setTimeout(()=>{pull();flush()},2000);return}showSetup("密鑰錯誤，請重新設定")}
  try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
  const pend={};
  function put(coll,id,data){const k=coll+"/"+id;queue[k]=data===null?null:clone(data);ls.set(Q_K,queue);emit();sched(400);
    return new Promise(res=>{(pend[k]=pend[k]||[]).push([res])})}
  function docRef(coll,id){return {id,set:d=>put(coll,id,d),update:d=>put(coll,id,{...(view(coll)[id]||{}),...d}),delete:()=>put(coll,id,null),
    get:async()=>{const d=view(coll)[id];return {id,exists:d!==undefined,data:()=>clone(d)}},
    onSnapshot(cb,err){const l={coll,id,cb,err};L.push(l);setTimeout(()=>{const d=view(coll)[id];cb({id,exists:d!==undefined,data:()=>clone(d)})},0);return ()=>L.splice(L.indexOf(l),1)}}}
  const db={collection:c=>({doc:id=>docRef(c,id),onSnapshot(cb,err){const l={coll:c,cb,err};L.push(l);setTimeout(()=>{const v=view(c);cb({docs:Object.keys(v).map(id=>({id,data:()=>clone(v[id])})),metadata:{fromCache:!fresh,hasPendingWrites:Object.keys(queue).length>0}})},0);return ()=>L.splice(L.indexOf(l),1)}}),
    doc:p=>{const i=p.indexOf("/");return docRef(p.slice(0,i),p.slice(i+1))}};
  const mcp={callTool:async(server,tool,input)=>({payload:await call({action:"cal",tool,input})})};
  window.claude={use:async n=>!cfg()?null:n==="db"?db:n==="mcp"?mcp:null};

  if(cfg()){pull();flush();setInterval(()=>{if(document.visibilityState==="visible"){pull();flush()}},30000)}
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&cfg()){pull();flush()}});
  addEventListener("online",()=>{if(cfg()){flush();pull()}});
  window.gasPull=pull;

  /* ---- 設定畫面 ---- */
  function showSetup(msg){if(document.getElementById("gas-setup"))return;const c=cfg()||{};document.documentElement.classList.add("gas-lock");
    const w=document.createElement("div");w.id="gas-setup";
    w.innerHTML=`<form><div class="glogo"><svg viewBox="0 0 40 40" width="44" height="44"><rect width="40" height="40" rx="10" fill="#C2572F"/><circle cx="20" cy="20" r="11" fill="none" stroke="#FFFBF7" stroke-width="2.4"/><path d="M15 20.3l3.6 3.8 6.6-7.6" fill="none" stroke="#FFFBF7" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div><h2>連接你的資料</h2>${msg?`<p class="gerr">${msg}</p>`:""}
      <label>網頁應用程式網址<input name="url" type="url" required placeholder="https://script.google.com/macros/s/…/exec" value="${c.url||""}"></label>
      <label>密鑰<input name="key" required autocomplete="off" value="${c.key||""}"></label>
      <p class="gerr" id="gas-err" hidden></p>
      <div class="gbtns">${cfg()?`<button type="button" id="gas-x">取消</button>`:""}<button type="submit">連線</button></div></form>`;
    document.body.appendChild(w);
    const f=w.querySelector("form");w.querySelector("#gas-x")?.addEventListener("click",()=>{w.remove();document.documentElement.classList.remove("gas-lock")});
    f.onsubmit=async e=>{e.preventDefault();const url=f.url.value.trim(),key=f.key.value.trim(),b=f.querySelector("[type=submit]"),er=w.querySelector("#gas-err");
      b.disabled=true;b.textContent="連線中…";er.hidden=true;
      if(!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)){er.textContent="網址格式不對：要是 https://script.google.com/macros/s/……/exec（部署後「網頁應用程式」那一欄的網址）";er.hidden=false;b.disabled=false;b.textContent="連線";return}
      try{let j;try{const r=await fetch(url+"?action=ping&key="+encodeURIComponent(key),{redirect:"follow"});j=await r.json()}catch(x){throw new Error("連不到後端。請確認部署時「誰可以存取」選的是「所有人」，不是「擁有 Google 帳戶的所有人」")}
        if(!j.ok)throw new Error(j.code==="bad_key"?"密鑰不對，請到 Apps Script「專案設定 → 指令碼屬性」複製 KEY 的值":(j.error||"失敗"));
        ls.set(CFG_K,{url,key});localStorage.removeItem(CACHE_K);location.reload()}
      catch(err){er.textContent=(err.message||err);er.hidden=false;b.disabled=false;b.textContent="連線"}}}
  window.showSetup=showSetup;
  const st=document.createElement("style");st.textContent=`html.gas-lock body>*:not(#gas-setup){display:none!important}html.gas-lock body{overflow:hidden}
#gas-setup .glogo{display:flex;justify-content:center}#gas-setup h2{text-align:center;color:var(--fg,#3a2a24)!important;letter-spacing:0!important}
#gas-setup{position:fixed;inset:0;z-index:999;background:var(--bg,#F6EEE6);display:flex;align-items:center;justify-content:center;padding:16px}
#gas-setup form{background:var(--surface,#fffbf7);color:var(--fg,#3a2a24);border-radius:16px;padding:22px;width:100%;max-width:420px;display:flex;flex-direction:column;gap:14px;box-shadow:0 20px 60px rgba(0,0,0,.25)}
#gas-setup h2{margin:0;font-size:20px}#gas-setup label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:700;color:var(--muted,#8a7266)}
#gas-setup input{font:inherit;font-size:15px;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#e4d3c3);background:var(--bg,#f6eee6);color:inherit}
#gas-setup .gbtns{display:flex;gap:8px;justify-content:flex-end}#gas-setup button{font:inherit;font-weight:700;border:0;border-radius:10px;padding:10px 18px;background:var(--surface-2,#f0e4d8);color:inherit}
#gas-setup button[type=submit]{background:var(--accent,#c25728);color:#fff}#gas-setup .gerr{margin:0;color:var(--late,#c0392b);font-size:13px}`;
  document.head.appendChild(st);
  if(!cfg()||/[?&]setup\b/.test(location.search))addEventListener("DOMContentLoaded",()=>showSetup());
})();
