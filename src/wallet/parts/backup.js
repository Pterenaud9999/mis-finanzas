/* ================= Respaldo: exportar / importar ================= */
const BK_COLS = ["cards","periods","plans","trash","mov","trf"];
const BK_CFG = ["config/budget","config/wallet","config/efectivo","config/pagos","config/cuentas","config/cats","config/super","config/prefs","config/distrib","config/ajustes"];
function bkOnce(ref){ return new Promise(res=>{ let done=false, un=null; un = ref.onSnapshot(s=>{ if (done) return; done=true; res(s); setTimeout(()=>{ try{ un&&un(); }catch(e){} },0); }, ()=>{ if (!done){ done=true; res(null); } }); }); }
const blobToDataURL = b => new Promise((ok,ko)=>{ const r = new FileReader(); r.onload=()=>ok(r.result); r.onerror=ko; r.readAsDataURL(b); });
/* Aviso de avance visible (el pie del menú queda oculto al exportar) */
function bkProg(html, btns){ let t = document.getElementById("bk-prog");
  if (!t){ t = document.createElement("div"); t.id = "bk-prog"; t.className = "bk-toast"; t.setAttribute("role","status"); t.setAttribute("aria-live","polite"); document.body.appendChild(t); }
  t.innerHTML = `<span>${html}</span>${btns||""}<button class="iconbtn" aria-label="Cerrar" data-act="bkpclose">×</button>`; return t; }
function bkProgClose(){ const t = document.getElementById("bk-prog"); if (t){ if (t._url) URL.revokeObjectURL(t._url); t.remove(); } }
const BKX = {file:null};
async function exportBackup(pass, opts){
  opts = opts || {}; const conFotos = opts.fotos !== false;
  document.getElementById("bk-toast")?.remove();
  if (!db){ bkProg("No se pudo leer la base de datos. Recarga la app e inténtalo de nuevo."); return; }
  try {
    bkProg("Preparando respaldo… leyendo datos");
    for (let i=0; i<60 && !HIST.loaded && !HIST.failed; i++) await new Promise(r=>setTimeout(r,500));
    if (!HIST.loaded){ bkProg("No se pudo cargar el historial; el respaldo quedaría incompleto. Revisa tu conexión e inténtalo de nuevo."); return; }
    const out = {v:1, app:"mis-finanzas", fecha:new Date().toISOString(), docs:{}, hist:{meta:HIST.meta, months:HIST.months}, fotos:{}};
    for (const c of BK_COLS){ const s = await bkOnce(db.collection(c)); (s?.docs||[]).forEach(d=>{ out.docs[c+"/"+d.id] = d.data(); }); }
    for (const p of BK_CFG){ const s = await bkOnce(db.doc(p)); if (s?.exists) out.docs[p] = s.data(); }
    let faltan = 0;
    if (conFotos){
      const ids = [...new Set(Object.entries(out.docs).filter(([k])=>k.startsWith("mov/")).flatMap(([,v])=>(v.items||[]).flatMap(x=>x.fotos||[])))];
      let n = 0; const total = ids.length;
      const una = async id => { try { const b = window.MF_fotoBlob ? await window.MF_fotoBlob(id) : await fetch(fotoSrc(id)).then(r=>{ if(!r.ok) throw 0; return r.blob(); }); out.fotos[id] = await blobToDataURL(b); } catch(e){ faltan++; } n++; if (n%3===0 || n===total) bkProg(`Preparando respaldo… fotos ${n} de ${total}`); };
      const cola = ids.slice(); await Promise.all(Array.from({length:Math.min(6, cola.length)}, async ()=>{ while (cola.length) await una(cola.shift()); }));
    }
    if (pass) bkProg("Cifrando respaldo…");
    const fname = `mis-finanzas-respaldo-${todayISO}${conFotos?"":"-sin-fotos"}${pass?"-cifrado":""}.json`, txt = pass ? await secCifrar(JSON.stringify(out), pass) : JSON.stringify(out);
    const resumen = `${Object.keys(out.docs).length} documentos${conFotos?`, ${Object.keys(out.fotos).length} fotos`:", sin fotos"}${faltan?` (${faltan} fotos no disponibles)`:""}`;
    let dl = null; try { dl = !window.MF_PWA && window.claude?.use ? await window.claude.use("downloads") : null; } catch(e){}
    if (dl){ try { await dl.save({filename:fname, data:txt}); bkProg(`✅ Respaldo listo: ${resumen}`); } catch(e){ bkProg("No se guardó el respaldo"); } return; }
    const blob = new Blob([txt], {type:"application/json"});
    BKX.file = new File([blob], fname, {type:"application/json"});
    const mb = (blob.size/1048576).toFixed(1);
    const puedeCompartir = window.MF_PWA && navigator.canShare && navigator.canShare({files:[BKX.file]});
    const t = bkProg(`✅ Respaldo listo (${mb} MB): ${resumen}`, `<button class="btn sm primary" data-act="bkpdl">Descargar</button>${puedeCompartir?`<button class="btn sm" data-act="bkpshare">Compartir</button>`:""}`);
    t._url = URL.createObjectURL(blob);
  } catch(e){ bkProg("No se pudo crear el respaldo: " + esc(String(e?.message||e))); }
}
document.addEventListener("click", async e=>{
  const a = e.target.closest?.("[data-act]"); if (!a) return; const act = a.dataset.act;
  if (act==="bkpclose"){ e.stopImmediatePropagation(); bkProgClose(); return; }
  if (act==="bkpdl" && BKX.file){ e.stopImmediatePropagation(); const t = document.getElementById("bk-prog");
    const l = document.createElement("a"); l.href = t?._url || URL.createObjectURL(BKX.file); l.download = BKX.file.name; document.body.appendChild(l); l.click(); l.remove();
    try { localStorage.setItem("mf-lastBackup", String(Date.now())); } catch(err){}
    bkProg(`Descargado: <b>${esc(BKX.file.name)}</b> (carpeta Descargas). Súbelo a Google Drive.`, `<button class="btn sm" data-act="bkpdl">Descargar otra vez</button>`).
      _url = t?._url; return; }
  if (act==="bkpshare" && BKX.file){ e.stopImmediatePropagation();
    try { await navigator.share({files:[BKX.file], title:"Respaldo Mis finanzas"}); try { localStorage.setItem("mf-lastBackup", String(Date.now())); } catch(err){} bkProg("Respaldo compartido ✅"); }
    catch(err){ if (err?.name!=="AbortError") bkProg("No se pudo compartir; usa Descargar.", `<button class="btn sm primary" data-act="bkpdl">Descargar</button>`); } return; }
}, true);
async function importBackup(file){
  if (!window.MF_import) return;
  try {
    let j = JSON.parse(await file.text());
    if (j.enc){ const pw = prompt("Este respaldo está cifrado. Escribe su contraseña:"); if (!pw) return;
      try { j = await secDescifrar(j, pw); } catch(err){ alert("Contraseña incorrecta o archivo dañado."); return; } }
    if (j.app!=="mis-finanzas" || !j.docs){ alert("Ese archivo no es un respaldo de Mis finanzas."); return; }
    if (!confirm(`Importar respaldo del ${String(j.fecha||"").slice(0,10)}: ${Object.keys(j.docs).length} documentos y ${Object.keys(j.fotos||{}).length} fotos. Los datos con el mismo nombre se reemplazan. ¿Continuar?`)) return;
    $("sync").textContent = "Importando…";
    await window.MF_import(j);
    $("sync").textContent = "Respaldo importado";
    setTimeout(()=>location.reload(), 600);
  } catch(e){ alert("No se pudo importar: "+(e?.message||e)); }
}
document.addEventListener("click", e=>{
  const a = e.target.closest("[data-act]"); if (!a) return;
  if (a.dataset.act==="bkexport"){ e.stopImmediatePropagation(); exportBackup(); }
  if (a.dataset.act==="bkverify"){ e.stopImmediatePropagation(); if (typeof openDrawer==="function") openDrawer(false); $("bk-vfile")?.click(); }
  if (a.dataset.act==="bkvclose"){ e.stopImmediatePropagation(); const b = document.getElementById("bkv"); if (b){ b.hidden = true; b.innerHTML = ""; } if (!S.sheet && !S.tx && !S.xl) document.body.classList.remove("locked"); }
  if (a.dataset.act==="bkimport"){ e.stopImmediatePropagation(); $("bk-file")?.click(); }
  if (a.dataset.act==="logout" && window.MF_logout){ e.stopImmediatePropagation(); if (confirm("¿Cerrar sesión en este dispositivo?")) window.MF_logout(); }
}, true);
document.addEventListener("change", async e=>{ if (e.target.id==="bk-fotos" && db){ S.prefs = {...(S.prefs||{}), fotosBorrar:e.target.value}; await db.doc("config/prefs").set(S.prefs); purgeFotos().catch(()=>{}); return; }
  if (e.target.id==="bk-file" && e.target.files?.[0]) importBackup(e.target.files[0]);
  if (e.target.id==="bk-vfile" && e.target.files?.[0]){ const f = e.target.files[0]; e.target.value = ""; verifyBackup(f); } });
/* Recordatorio semanal de respaldo */
setTimeout(()=>{ if (!window.MF_PWA) return; let last = 0; try { last = +localStorage.getItem("mf-lastBackup")||0; } catch(e){}
  const days = last ? Math.floor((Date.now()-last)/86400000) : null; if (days!==null && days<7) return; if (document.getElementById("bk-prog") || (document.getElementById("bkcx") && !document.getElementById("bkcx").hidden)) return;
  const t = document.createElement("div"); t.id = "bk-toast"; t.className = "bk-toast";
  t.innerHTML = `<span>${days===null?"Aún no tienes respaldo":"Hace "+days+" días de tu último respaldo"}. Guárdalo en Google Drive.</span><button class="btn sm primary" data-act="bkexport">Respaldar</button><button class="iconbtn" aria-label="Cerrar" onclick="this.parentNode.remove()">×</button>`;
  document.body.appendChild(t); }, 6000);

/* Fotos de tickets: borrado automático */
const fotosModo = () => (S.prefs && S.prefs.fotosBorrar) || "nunca";
async function purgeFotos(){
  if (!window.MF_deleteFoto || !db || !HIST.loaded) return;
  const modo = fotosModo(); if (modo==="nunca") return;
  const lim = iso(new Date(today.getFullYear(), today.getMonth(), today.getDate()-30));
  for (const ym of allMonths()){
    const items = monthItems(ym); let ch = false;
    const out = items.map(x=>{
      if (!(x.fotos||[]).length) return x;
      const digit = x.ticket ? (x.ticket.items||[]).length && x.ticket.items.every(i=>i.ok) : !!x.det;
      const borrar = modo==="confirmar" ? digit : (modo==="30" && x.f < lim);
      if (!borrar) return x;
      x.fotos.forEach(id=>window.MF_deleteFoto(id)); ch = true; const y = {...x}; delete y.fotos; return y;
    });
    if (ch) await writeMonth(ym, out);
  }
}
window.MF_purgeFotos = purgeFotos;
setTimeout(()=>purgeFotos().catch(()=>{}), 8000);

(function(){ const d = $("drawer")?.querySelector(".dr-foot"); if (!d) return;
  const box = document.createElement("div");
  box.innerHTML = `<div class="dr-sep">Respaldo</div><button data-act="bkexport"><span>⬇️</span>Exportar respaldo</button><button data-act="xlopen"><span>📊</span>Exportar Excel</button><button data-act="revopen"><span>🩺</span>Revisar datos</button>` +
    (window.MF_PWA ? `<label class="bk-pref">Fotos de tickets<select id="bk-fotos"><option value="nunca">Conservar siempre</option><option value="confirmar">Borrar al confirmar los datos</option><option value="30">Borrar después de 30 días</option></select></label><button data-act="bkverify"><span>🔎</span>Verificar respaldo</button><button data-act="bkimport"><span>⬆️</span>Importar respaldo</button><input type="file" id="bk-file" accept="application/json,.json" hidden><input type="file" id="bk-vfile" accept="application/json,.json" hidden><button data-act="logout"><span>🚪</span>Cerrar sesión</button>` : "");
  d.before(...box.childNodes); })();

(async()=>{ try { const d = await claude.use("db"); if (!d) return; d.doc("config/prefs").onSnapshot(sn=>{ S.prefs = sn.exists ? sn.data() : {}; const el = document.getElementById("bk-fotos"); if (el) el.value = fotosModo(); }); } catch(e){} })();

/* ---------- Verificar respaldo: abre, descifra y compara contra la app sin modificar nada ---------- */
function bkResumen(docs, hist){
  const col = c => Object.keys(docs).filter(k=>k.startsWith(c+"/"));
  const toO = x => Array.isArray(x) && typeof toObj==="function" ? toObj(x) : x;
  const months = new Set([...Object.keys(hist?.months||{}), ...col("mov").map(k=>k.slice(4))]);
  let movs = 0, neto = 0;
  months.forEach(ym=>{ const d = docs["mov/"+ym]; const its = d ? (d.items||[]) : (hist?.months?.[ym]||[]).map(toO);
    movs += its.length; its.forEach(x=>{ const m = +x?.m||0; neto += x?.t==="i" ? m : x?.t==="g" ? -m : 0; }); });
  const trf = col("trf").reduce((a,k)=>a+((docs[k]?.items)||[]).length, 0);
  return { "Tarjetas": col("cards").length, "Periodos de tarjeta": col("periods").length, "Planes MSI/MCI": col("plans").length,
    "Cuentas": (docs["config/cuentas"]?.list||[]).length, "Meses con movimientos": months.size, "Movimientos": movs,
    "Transferencias": trf, "Neto de movimientos": Math.round(neto*100)/100 };
}
async function bkActual(){
  const docs = {};
  for (const c of BK_COLS){ const s = await bkOnce(db.collection(c)); (s?.docs||[]).forEach(d=>{ docs[c+"/"+d.id] = d.data(); }); }
  for (const p of BK_CFG){ const s = await bkOnce(db.doc(p)); if (s?.exists) docs[p] = s.data(); }
  return bkResumen(docs, {months:HIST.months});
}
function bkvShow(html){
  let box = document.getElementById("bkv");
  if (!box){ box = document.createElement("div"); box.id = "bkv"; box.className = "sheet"; box.setAttribute("role","dialog"); box.setAttribute("aria-label","Verificar respaldo"); document.body.appendChild(box); }
  box.hidden = false; document.body.classList.add("locked");
  box.innerHTML = `<div class="sheet-in"><div class="sheet-top"><button class="btn" data-act="bkvclose" aria-label="Cerrar">←</button><b>Verificar respaldo</b></div><div class="panel">${html}</div></div>`;
}
async function verifyBackup(file){
  bkvShow(`<p>Leyendo ${esc(file.name)}…</p>`);
  let j;
  try { j = JSON.parse(await file.text()); } catch(e){ bkvShow(`<p class="tx-warn">❌ El archivo no es un JSON válido (está dañado o incompleto).</p>`); return; }
  if (j.enc){ const pw = prompt("Este respaldo está cifrado. Escribe su contraseña:"); if (!pw){ bkvShow(`<p>Verificación cancelada.</p>`); return; }
    bkvShow(`<p>Descifrando…</p>`);
    try { j = await secDescifrar(j, pw); } catch(e){ bkvShow(`<p class="tx-warn">❌ Contraseña incorrecta o archivo dañado.</p>`); return; } }
  if (j.app!=="mis-finanzas" || !j.docs){ bkvShow(`<p class="tx-warn">❌ Ese archivo no es un respaldo de Mis finanzas.</p>`); return; }
  bkvShow(`<p>Comparando con tus datos actuales…</p>`);
  for (let i=0; i<60 && !HIST.loaded && !HIST.failed; i++) await new Promise(r=>setTimeout(r,500));
  const R = bkResumen(j.docs, j.hist), A = db && HIST.loaded ? await bkActual() : null;
  const fmtV = (k,v) => k==="Neto de movimientos" ? fmt(v) : String(v);
  let dif = 0;
  const filas = Object.keys(R).map(k=>{ const a = A ? A[k] : null; const ok = a===null || Math.abs(a-R[k])<0.005; if (!ok) dif++;
    return `<tr><td>${k}</td><td class="n num">${fmtV(k,R[k])}</td><td class="n num">${a===null?"—":fmtV(k,a)}</td><td>${a===null?"":ok?"✅":"⚠️"}</td></tr>`; }).join("");
  const fotos = Object.keys(j.fotos||{}).length;
  const fecha = j.fecha ? new Date(j.fecha).toLocaleString("es-MX",{dateStyle:"medium",timeStyle:"short"}) : "—";
  bkvShow(`<p><b>✅ El respaldo se abre correctamente.</b><br><span class="sub">Creado: ${esc(fecha)} · ${Object.keys(j.docs).length} documentos · ${fotos} fotos</span></p>
    <table class="tbl" style="width:100%"><tr><th style="text-align:left">Concepto</th><th class="n">Respaldo</th><th class="n">App hoy</th><th></th></tr>${filas}</table>
    <p class="sub">${!A ? "No se pudieron leer los datos actuales para comparar." : dif ? `${dif} concepto(s) difieren. Es normal si registraste movimientos después de crear el respaldo.` : "Todo coincide con tus datos actuales."} No se modificó nada.</p>`);
}
