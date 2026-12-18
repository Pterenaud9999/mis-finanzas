/* ================= Revisión de datos (solo lectura) =================
   Busca registros que afectan saldos pero no cuadran: cuentas inexistentes,
   nombres repetidos, divisiones que no suman, pagos que no cuadran con el periodo. */
function revisarDatos(){
  const L = (S.ctas?.list)||[], base = BASE_CTAS, R = [];
  const add = (grupo, txt, f) => R.push({grupo, txt, f: f||""});
  // nombres válidos (nombre + alias) y a cuántas cuentas apunta cada uno
  const due = {}; L.forEach((c,i)=>[c.n, ...(c.alias||[])].forEach(n=>{ (due[n] = due[n]||new Set()).add(i); }));
  Object.entries(due).forEach(([n,s])=>{ if (s.size>1) add("Cuentas", `El nombre <b>${esc(n)}</b> pertenece a ${s.size} cuentas (${[...s].map(i=>esc(L[i].n)).join(", ")}); sus movimientos se cuentan en todas.`); });
  // cuentas borradas: sus movimientos anteriores al borrado ya se traspasaron
  const borradas = {}; (S.trash||[]).filter(t=>t.tipo==="cta" && t.data?.n).forEach(t=>{ const f = String(t.borrado||"").slice(0,10); [t.data.n, ...(t.data.alias||[])].forEach(n=>{ if (!due[n]) borradas[n] = f > (borradas[n]||"") ? f : borradas[n]; }); });
  const huerfana = (n, f) => { if (!n || due[n]) return false; if (borradas[n] != null) return f > borradas[n]; return true; };
  const quien = n => borradas[n]!=null ? `la cuenta borrada <b>${esc(n)}</b>` : `<b>${esc(n)}</b>, que no existe`;
  // movimientos
  const ids = {};
  allMonths().forEach(ym=>{ monthItems(ym).forEach(x=>{
    if (x.id){ ids[x.id] = (ids[x.id]||0)+1; }
    if (x.f<=base || x.tdc) return;
    const d = `${dLong(x.f)} · ${esc(x.cat||"")} ${fmt(+x.m||0)}`;
    if (Array.isArray(x.ctas) && x.ctas.length){
      const s = r2(x.ctas.reduce((a,p)=>a+(+p.m||0),0));
      if (Math.abs(s-(+x.m||0))>0.009) add("Movimientos", `${d}: dividido entre cuentas suma ${fmt(s)} en vez de ${fmt(+x.m||0)}.`, x.f);
      x.ctas.forEach(p=>{ if (huerfana(p.cta, x.f)) add("Movimientos", `${d}: una parte va a ${quien(p.cta)}; no se resta de ninguna cuenta.`, x.f); });
    } else if (huerfana(x.cta, x.f)) add("Movimientos", `${d}: usa ${quien(x.cta)}; no afecta ningún saldo.`, x.f);
    if (!(+x.m>0)) add("Movimientos", `${d}: monto en cero o negativo.`, x.f);
  }); });
  Object.entries(ids).forEach(([id,n])=>{ if (n>1) add("Movimientos", `Hay ${n} movimientos con el mismo identificador (${esc(id)}); podría ser un duplicado.`); });
  // transferencias
  trfItems().forEach(x=>{ if (x.f<=base) return; const d = `${dLong(x.f)} · ${esc(x.de)} → ${esc(x.a)} ${fmt(+x.m||0)}`;
    if (x.de===x.a) add("Transferencias", `${d}: origen y destino son la misma cuenta.`, x.f);
    if (!(+x.m>0)) add("Transferencias", `${d}: monto en cero o negativo.`, x.f);
    [x.de, x.a].forEach(n=>{ if (huerfana(n, x.f)) add("Transferencias", `${d}: usa ${quien(n)}; el dinero sale o entra de una cuenta que no se suma.`, x.f); }); });
  // pagos de tarjeta
  S.periods.forEach(p=>{ const c = card(p.card), nom = esc(c?.nombre||"Tarjeta"), pg = p.pagos||[];
    const d = `${nom}, periodo con pago ${dLong(p.due||"")}`;
    pg.forEach(g=>{ if (g.f<=base) return;
      if (Array.isArray(g.partes) && g.partes.length){ const s = r2(g.partes.reduce((a,q)=>a+(+q.m||0),0));
        if (Math.abs(s-(+g.m||0))>0.009) add("Pagos de tarjeta", `${d}: el pago de ${fmt(+g.m||0)} está dividido en partes que suman ${fmt(s)}.`, g.f);
        g.partes.forEach(q=>{ if (huerfana(q.cta, g.f)) add("Pagos de tarjeta", `${d}: una parte sale de ${quien(q.cta)}.`, g.f); });
      } else if (huerfana(g.cta, g.f)) add("Pagos de tarjeta", `${d}: el pago de ${fmt(+g.m||0)} sale de ${quien(g.cta)}.`, g.f); });
    if (pg.length){ const s = r2(pg.reduce((a,g)=>a+(+g.m||0),0)), t = r2(total(p));
      if (s > t + 0.009) add("Pagos de tarjeta", `${d}: pagaste ${fmt(s)} pero el periodo suma ${fmt(t)} (${fmt(s-t)} de más).`, p.due);
      else if (p.status==="pagado" && s < t - 0.009) add("Pagos de tarjeta", `${d}: está marcado como pagado, pero los pagos registrados suman ${fmt(s)} de ${fmt(t)}.`, p.due);
      else if (p.status!=="pagado" && s >= t - 0.009 && t>0) add("Pagos de tarjeta", `${d}: ya está cubierto (${fmt(s)}) pero sigue como "${esc(p.status)}".`, p.due); }
  });
  // ajustes manuales
  ((S.ajustes?.items)||[]).forEach(a=>{ if (a.cta && !due[a.cta] && borradas[a.cta]==null) add("Cuentas", `Hay un ajuste de ${fmt(+a.m||0)} a <b>${esc(a.cta)}</b>, que no existe.`); });
  return R.sort((a,b)=>a.grupo.localeCompare(b.grupo) || String(b.f).localeCompare(String(a.f)));
}
function revRender(){
  let box = document.getElementById("revx");
  if (!box){ box = document.createElement("div"); box.id = "revx"; box.className = "sheet"; box.setAttribute("role","dialog"); box.setAttribute("aria-label","Revisión de datos"); document.body.appendChild(box); }
  box.hidden = false; document.body.classList.add("locked");
  let h;
  if (!HIST.loaded) h = `<p>Cargando historial…</p>`;
  else { const R = revisarDatos(), g = {}; R.forEach(r=>(g[r.grupo] = g[r.grupo]||[]).push(r));
    const t = cuentasTotals();
    h = `<p class="sub" style="margin-top:0">Revisa los registros posteriores al ${dLong(BASE_CTAS)} que afectan tus saldos. No modifica nada.</p>
      <p>Balance: <b class="num">${fmt(t.total)}</b> · Todas las cuentas: <b class="num">${fmt(t.todas)}</b></p>` +
      (R.length ? `<p><b>⚠️ ${R.length} ${R.length===1?"detalle":"detalles"} por revisar</b></p>` + revFixHTML(g) + Object.entries(g).map(([k,v])=>`<h3 style="margin:14px 0 6px">${k} (${v.length})</h3><ul class="rev-l">${v.slice(0,100).map(r=>`<li>${r.txt}</li>`).join("")}${v.length>100?`<li class="sub">…y ${v.length-100} más</li>`:""}</ul>`).join("")
      : `<p><b>✅ Todo cuadra.</b> Todos los movimientos, transferencias y pagos apuntan a cuentas existentes, las divisiones suman su total y los pagos coinciden con sus periodos.</p>`);
  }
  box.innerHTML = `<div class="sheet-in"><div class="sheet-top"><button class="btn" data-act="revclose" aria-label="Cerrar">←</button><b>Revisión de datos</b></div><div class="panel">${h}</div></div>`;
  if (!HIST.loaded) setTimeout(()=>{ if (!box.hidden) revRender(); }, 800);
}
document.addEventListener("click", e=>{
  const a = e.target.closest?.("[data-act]"); if (!a) return;
  if (a.dataset.act==="revopen"){ e.stopImmediatePropagation(); if (typeof openDrawer==="function") openDrawer(false); revRender(); }
  if (a.dataset.act==="revclose"){ e.stopImmediatePropagation(); const b = document.getElementById("revx"); if (b){ b.hidden = true; b.innerHTML = ""; } if (!S.sheet && !S.tx && !S.xl) document.body.classList.remove("locked"); }
}, true);

/* ---- Corregir desde la revisión y aviso automático ---- */
const REV_AYUDA = {
  "Movimientos": "Abre el movimiento en Inicio (toca el día) y corrige la cuenta o el monto; si era un duplicado, bórralo.",
  "Transferencias": "Cuentas › Historial de transferencias › toca la transferencia y corrige origen, destino o monto.",
  "Pagos de tarjeta": "Wallet › tarjeta › periodo: cambia el estado con la etiqueta de arriba (Pagado / Parcial ▾), o quita el pago con × y regístralo de nuevo con el monto correcto.",
  "Posibles duplicados": "Mismo monto en la misma tarjeta o cuenta con 3 días o menos de diferencia. Borra el que sobra (si también está en Inicio, se borra de los dos lados y queda en la Papelera) o marca «No es duplicado» si fueron dos compras reales.",
  "Cuentas": "Cuentas › toca la cuenta › ✏️ para corregir nombre o saldo."
};
function revFixHTML(g){
  const ch = typeof ctaChoques==="function" ? ctaChoques().length : 0, hu = typeof ctaHuerfanas==="function" ? ctaHuerfanas().length : 0, du = typeof ctaDups==="function" ? ctaDups().length : 0;
  let h = "";
  if (ch) h += `<button class="btn sm primary" data-act="revfix" data-t="choq">🔧 Unir copias viejas de cuentas (${ch})</button>`;
  if (hu) h += `<button class="btn sm primary" data-act="revfix" data-t="huer">🔧 Asignar cuentas que no existen (${hu})</button>`;
  if (du) h += `<button class="btn sm primary" data-act="revfix" data-t="dup">🔧 Unir cuentas repetidas (${du})</button>`;
  const est = revEstados().length;
  if (est) h += `<button class="btn sm primary" data-act="revfix" data-t="estado">🔧 Marcar como pagados los periodos ya cubiertos (${est})</button>`;
  const manual = Object.keys(g).filter(k=>REV_AYUDA[k]);
  return (h ? `<div class="actions" style="flex-wrap:wrap">${h}</div>` : "") + (manual.length ? `<details class="rev-help"><summary>¿Cómo corrijo el resto a mano?</summary><ul class="rev-l">${manual.map(k=>`<li><b>${k}:</b> ${REV_AYUDA[k]}</li>`).join("")}</ul></details>` : "");
}
function revEstados(){ return S.periods.filter(p=>{ const pg = p.pagos||[]; if (!pg.length || p.status==="pagado") return false; const t = r2(total(p)); return t>0 && r2(pg.reduce((a,g)=>a+(+g.m||0),0)) >= t - 0.009; }); }
function revFirma(R){ let h = 0; const t = R.map(r=>r.txt).join("|"); for (let i=0;i<t.length;i++) h = (h*31 + t.charCodeAt(i))|0; return R.length+":"+h; }
let revT = null;
function revAuto(){
  clearTimeout(revT); revT = setTimeout(()=>{
    if (!HIST.loaded || !S.ctas?.list?.length || document.documentElement.classList.contains("mf-locked")) return;
    const R = revisarDatos(), btn = document.querySelector('[data-act="revopen"]');
    if (btn){ let b = btn.querySelector(".rev-badge"); if (R.length){ if (!b){ b = document.createElement("b"); b.className = "rev-badge"; btn.appendChild(b); } b.textContent = R.length; } else b?.remove(); }
    const t = document.getElementById("rev-toast");
    if (!R.length){ t?.remove(); try{ localStorage.removeItem("mf-revOk"); }catch(_){} return; }
    let ok = null; try{ ok = localStorage.getItem("mf-revOk"); }catch(_){}
    if (ok === revFirma(R) || t) return;
    const d = document.createElement("div"); d.id = "rev-toast"; d.className = "bk-toast"; d.setAttribute("role","alert");
    d.innerHTML = `<span>⚠️ Tus datos tienen ${R.length} ${R.length===1?"detalle":"detalles"} por revisar (pueden afectar tus saldos).</span><button class="btn sm primary" data-act="revopen">Revisar</button><button class="iconbtn" data-act="revlater" aria-label="Recordar después">×</button>`;
    document.body.appendChild(d);
  }, 2500);
}
if (typeof renderCuentas==="function"){ const rc0 = renderCuentas; renderCuentas = function(){ const r = rc0.apply(this, arguments); revAuto(); return r; }; }
document.addEventListener("click", e=>{
  const a = e.target.closest?.("[data-act]"); if (!a) return;
  if (a.dataset.act==="revlater"){ e.stopImmediatePropagation(); try{ localStorage.setItem("mf-revOk", revFirma(revisarDatos())); }catch(_){} document.getElementById("rev-toast")?.remove(); }
  if (a.dataset.act==="revopen") document.getElementById("rev-toast")?.remove();
  if (a.dataset.act==="revfix" && a.dataset.t==="estado"){ e.stopImmediatePropagation(); const ps = revEstados();
    (async()=>{ if (db) await save(async()=>{ for (const p of ps) await db.doc("periods/"+p.id).update({status:"pagado"}); }); setTimeout(()=>{ const b = document.getElementById("revx"); if (b && !b.hidden) revRender(); }, 300); })(); return; }
  if (a.dataset.act==="revfix"){ e.stopImmediatePropagation(); const t = a.dataset.t;
    const b = document.getElementById("revx"); if (b){ b.hidden = true; b.innerHTML = ""; } if (!S.sheet && !S.tx && !S.xl) document.body.classList.remove("locked");
    S.choqOpen = t==="choq"; S.huerOpen = t==="huer"; S.dupOpen = t==="dup"; S.choqSel = {}; S.huerSel = {}; S.dupSel = {}; S.trfView = false; S.ctaUbi = false;
    location.hash = "#cuentas"; renderCuentas(); setTimeout(()=>document.querySelector(".dup-box")?.scrollIntoView({block:"start", behavior:"smooth"}), 150); }
}, true);


/* ---- Posibles gastos duplicados (mismo monto, misma tarjeta/cuenta, ≤3 días) ---- */
const DUP_DIAS = 3;
function dupDias(a, b){ return Math.abs((new Date(a+"T12:00") - new Date(b+"T12:00"))/864e5); }
function dupIgn(){ try{ return new Set(JSON.parse(localStorage.getItem("mf-dupIgn")||"[]")); }catch(_){ return new Set(); } }
function revDups(){
  const out = [], ign = dupIgn();
  S.periods.forEach(p=>{ if ((p.due||"") < BASE_CTAS) return; const its = (p.items||[]);
    its.forEach((a,i)=>{ if (a.adelanto || !(+a.monto>0) || !a.fecha) return;
      for (let j=i+1;j<its.length;j++){ const b = its[j]; if (b.adelanto || !b.fecha) continue;
        const mismo = a.movId && a.movId===b.movId; if (mismo && ((a.cuota||1)!==(b.cuota||1) || (a.parte||0)!==(b.parte||0))) continue;
        if (Math.abs((+a.monto||0)-(+b.monto||0))>0.005 || dupDias(a.fecha,b.fecha)>DUP_DIAS) continue;
        const k = ["p", p.id, a.fecha, a.concepto, a.monto, b.fecha, b.concepto, b.monto].join("|"); if (ign.has(k)) continue;
        out.push({k, tipo:"p", p, a, b, mismo, nom: card(p.card)?.nombre || "Tarjeta"}); } }); });
  const movs = []; allMonths().forEach(ym=>monthItems(ym).forEach(x=>{ if (x.t!=="i" && !x.tdc && x.f>BASE_CTAS && +x.m>0) movs.push(x); }));
  movs.sort((x,y)=>x.f.localeCompare(y.f));
  movs.forEach((a,i)=>{ for (let j=i+1;j<movs.length;j++){ const b = movs[j]; if (dupDias(a.f,b.f)>DUP_DIAS) break;
    if (a.id===b.id || Math.abs((+a.m||0)-(+b.m||0))>0.005 || (a.cta||"")!==(b.cta||"")) continue;
    const k = ["m", a.id, b.id].join("|"); if (ign.has(k)) continue;
    out.push({k, tipo:"m", a, b, nom: a.cta || "cuenta"}); } });
  return out;
}
function dupLado(d, w){ const x = d[w];
  return d.tipo==="p" ? `«${esc(x.concepto||"Sin concepto")}» ${dShort(x.fecha)}${x.movId && !d.mismo?' <span class="sub">(también en Inicio)</span>':""}${d.mismo?' <span class="sub">(copia del mismo gasto de Inicio)</span>':""}` : `«${esc(x.n||x.cat||"Gasto")}» ${dShort(x.f)}`; }
if (typeof revisarDatos==="function"){ const rd0 = revisarDatos; revisarDatos = function(){ const R = rd0.apply(this, arguments);
  revDups().forEach(d=>{ const m = d.tipo==="p" ? +d.a.monto : +d.a.m;
    R.push({grupo:"Posibles duplicados", f: d.tipo==="p" ? d.a.fecha : d.a.f, k: d.k, txt: `<b>${esc(d.nom)}</b> · ${fmt(m)}: ${dupLado(d,"a")} y ${dupLado(d,"b")}.<div class="actions" style="flex-wrap:wrap;margin-top:4px"><button class="btn sm danger" data-act="dupdel" data-k="${esc(d.k)}" data-w="a">Borrar el 1.º</button><button class="btn sm danger" data-act="dupdel" data-k="${esc(d.k)}" data-w="b">Borrar el 2.º</button><button class="btn sm" data-act="dupign" data-k="${esc(d.k)}">No es duplicado</button></div>`}); });
  return R; }; }
async function dupBorrar(k, w){
  const d = revDups().find(x=>x.k===k); if (!d || !db) return false; const x = d[w];
  await save(async()=>{
    if (d.tipo==="m" || (x.movId && !d.mismo)) await delMovById(d.tipo==="m" ? x.id : x.movId); // copia repetida del mismo gasto de Inicio: solo se quita de la tarjeta
    else { const P = S.periods.find(q=>q.id===d.p.id), idx = (P.items||[]).indexOf(x); if (idx<0) return;
      await toTrash({tipo:"gasto", card:P.card, pid:P.id, due:P.due, data:{...x}});
      await db.doc("periods/"+P.id).update({items:(P.items||[]).filter((_,j)=>j!==idx).map(i=>({...i}))}); }
  });
  return true;
}
document.addEventListener("click", e=>{
  const a = e.target.closest?.("[data-act]"); if (!a) return;
  if (a.dataset.act==="dupdel"){ e.stopImmediatePropagation(); a.disabled = true; dupBorrar(a.dataset.k, a.dataset.w).then(()=>setTimeout(()=>{ const b = document.getElementById("revx"); if (b && !b.hidden) revRender(); }, 300)); }
  if (a.dataset.act==="dupign"){ e.stopImmediatePropagation(); const s = dupIgn(); s.add(a.dataset.k); try{ localStorage.setItem("mf-dupIgn", JSON.stringify([...s])); }catch(_){} revRender(); }
}, true);

/* ================= Aviso visible cuando no se puede guardar ================= */
function avisoGuardado(msg){
  let t = document.getElementById("save-err");
  if (!t){ t = document.createElement("div"); t.id = "save-err"; t.className = "bk-toast"; t.setAttribute("role","alert"); document.body.appendChild(t); }
  t.innerHTML = `<span>⚠️ ${esc(msg)}</span><button class="iconbtn" aria-label="Cerrar" onclick="this.parentNode.remove()">×</button>`;
}
