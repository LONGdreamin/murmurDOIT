/* 放在每個面板最前面：把面板接到外殼的核心。單獨打開面板時，導回外殼的對應分頁 */
(function(){const n=document.currentScript.dataset.panel;
  if(window.parent===window||!window.parent.LD){location.replace("./#"+n);window.claude={use:async()=>null};window.LDpriv=async()=>null;return}
  const LD=window.parent.LD;
  window.claude=LD.panel(n);window.showSetup=m=>LD.showSetup(m);window.LDpriv=id=>LD.priv(id);
  /* 大份快取放 IndexedDB，不佔 localStorage 的 5MB */
  const open=()=>new Promise((ok,no)=>{const r=indexedDB.open("ld-panels",1);r.onupgradeneeded=()=>r.result.createObjectStore("kv");r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  window.LDbig={get:async k=>{try{const d=await open();return await new Promise(ok=>{const q=d.transaction("kv").objectStore("kv").get(n+"."+k);q.onsuccess=()=>{ok(q.result??null);d.close()};q.onerror=()=>{ok(null);d.close()}})}catch(e){return null}},
    set:async(k,v)=>{try{const s=JSON.parse(JSON.stringify(v)),d=await open();const t=d.transaction("kv","readwrite");t.objectStore("kv").put(s,n+"."+k);t.oncomplete=t.onerror=()=>d.close()}catch(e){}}};
})();
