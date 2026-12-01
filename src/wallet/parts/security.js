/* ================= Seguridad: bloqueo con PIN / biometría, respaldo cifrado, cierre global ================= */
const SEC_KEY = "mf-lock";
const secGet = () => { try { return JSON.parse(localStorage.getItem(SEC_KEY) || "{}"); } catch(e){ return {}; } };
const secSet = o => { try { localStorage.setItem(SEC_KEY, JSON.stringify(o)); } catch(e){} };
const b64 = buf => { const u = new Uint8Array(buf); let s = ""; for (let i=0; i<u.length; i+=0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i+0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
async function secKdf(pass, salt, iter, uso){
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits","deriveKey"]);
  if (uso==="bits") return crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations:iter, hash:"SHA-256"}, k, 256);
  return crypto.subtle.deriveKey({name:"PBKDF2", salt, iterations:iter, hash:"SHA-256"}, k, {name:"AES-GCM", length:256}, false, ["encrypt","decrypt"]);
}
async function secHashPin(pin, saltB64, iter){ return b64(await secKdf(pin, unb64(saltB64), iter, "bits")); }
function secEq(a, b){ if (a.length!==b.length) return false; let r = 0; for (let i=0;i<a.length;i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r===0; }

/* ---------- Respaldo cifrado (AES-GCM + PBKDF2) ---------- */
async function secCifrar(txt, pass){
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 250000;
  const key = await secKdf(pass, salt, iter);
  const data = await crypto.subtle.encrypt({name:"AES-GCM", iv}, key, new TextEncoder().encode(txt));
  return JSON.stringify({app:"mis-finanzas", enc:"AES-GCM", kdf:"PBKDF2-SHA256", iter, salt:b64(salt), iv:b64(iv), data:b64(data)});
}
async function secDescifrar(j, pass){
  const key = await secKdf(pass, unb64(j.salt), j.iter||250000);
  const out = await crypto.subtle.decrypt({name:"AES-GCM", iv:unb64(j.iv)}, key, unb64(j.data));
  return JSON.parse(new TextDecoder().decode(out));
}

/* ---------- Pantalla de bloqueo ---------- */
const LK = {pin:"", busy:false};
function secBloqueado(){ return document.documentElement.classList.contains("mf-locked"); }
function secBloquear(){
  const c = secGet(); if (!c.on || !c.hash) return;
  document.documentElement.classList.add("mf-locked"); LK.pin = ""; secLockRender();
  if (c.bio && !LK.bioTried){ LK.bioTried = true; setTimeout(secBio, 250); }
}
function secDesbloquear(){
  document.documentElement.classList.remove("mf-locked"); LK.pin = ""; LK.bioTried = false;
  const c = secGet(); c.fallos = 0; c.espera = 0; secSet(c);
  document.getElementById("lockx")?.remove();
}
function secLockRender(msg){
  let box = document.getElementById("lockx");
  if (!box){ box = document.createElement("div"); box.id = "lockx"; box.setAttribute("role","dialog"); box.setAttribute("aria-label","App bloqueada"); document.body.appendChild(box); }
  const c = secGet(), espera = Math.max(0, Math.ceil(((c.espera||0) - Date.now())/1000)), n = c.len || 4;
  box.innerHTML = `<div class="lk-in"><img src="icon-192.png" alt="" class="lk-logo" onerror="this.remove()"><b>Mis finanzas</b>
    <p class="lk-msg" role="status">${msg || (espera ? `Demasiados intentos. Espera ${espera} s.` : "Ingresa tu PIN")}</p>
    <div class="lk-dots" aria-hidden="true">${Array.from({length:n},(_,i)=>`<span class="${i<LK.pin.length?"on":""}"></span>`).join("")}</div>
    <div class="lk-pad">${[1,2,3,4,5,6,7,8,9].map(d=>`<button type="button" data-lk="${d}" ${espera?"disabled":""}>${d}</button>`).join("")}
      ${c.bio?`<button type="button" data-lk="bio" aria-label="Usar huella o rostro"><i class="ti ti-fingerprint"></i></button>`:"<span></span>"}<button type="button" data-lk="0" ${espera?"disabled":""}>0</button><button type="button" data-lk="del" aria-label="Borrar">⌫</button></div>
    <button type="button" class="linkbtn lk-olv" data-lk="olvido">¿Olvidaste tu PIN?</button></div>`;
  if (espera) setTimeout(()=>{ if (secBloqueado()) secLockRender(); }, 1000);
}
async function secProbar(){
  const c = secGet(); if (LK.busy) return; LK.busy = true;
  const ok = secEq(await secHashPin(LK.pin, c.salt, c.iter||150000), c.hash); LK.busy = false;
  if (ok){ secDesbloquear(); return; }
  c.fallos = (c.fallos||0) + 1; if (c.fallos >= 5) c.espera = Date.now() + 30000 * Math.pow(2, Math.min(c.fallos-5, 5));
  secSet(c); LK.pin = ""; secLockRender(c.fallos>=5 ? null : `PIN incorrecto (${c.fallos}/5)`);
  document.querySelector(".lk-dots")?.classList.add("lk-err");
}
async function secBio(){
  const c = secGet(); if (!c.bio || !window.PublicKeyCredential) return;
  try {
    await navigator.credentials.get({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)), allowCredentials:[{type:"public-key", id:unb64(c.bio)}], userVerification:"required", timeout:60000}});
    secDesbloquear();
  } catch(e){ secLockRender("No se reconoció. Usa tu PIN."); }
}
document.addEventListener("click", async e=>{
  const b = e.target.closest("[data-lk]"); if (!b) return; e.preventDefault(); e.stopImmediatePropagation();
  const k = b.dataset.lk, c = secGet();
  if (k==="bio") return secBio();
  if (k==="olvido"){ if (confirm("Para restablecer el PIN debes iniciar sesión otra vez con tu correo y contraseña. Se cerrará la sesión en este dispositivo (tus datos siguen en la nube). ¿Continuar?")){ secSet({}); document.documentElement.classList.remove("mf-locked"); if (window.MF_logout) window.MF_logout(); else location.reload(); } return; }
  if ((c.espera||0) > Date.now()) return;
  if (k==="del"){ LK.pin = LK.pin.slice(0,-1); secLockRender(); return; }
  if (LK.pin.length < (c.len||4)){ LK.pin += k; secLockRender(); }
  if (LK.pin.length === (c.len||4)) secProbar();
}, true);
document.addEventListener("keydown", e=>{
  if (!secBloqueado()) return; e.stopImmediatePropagation();
  const c = secGet(); if ((c.espera||0) > Date.now()) return;
  if (/^\d$/.test(e.key) && LK.pin.length < (c.len||4)){ LK.pin += e.key; secLockRender(); if (LK.pin.length===(c.len||4)) secProbar(); }
  else if (e.key==="Backspace"){ LK.pin = LK.pin.slice(0,-1); secLockRender(); }
}, true);
let secOculta = 0;
document.addEventListener("visibilitychange", ()=>{
  const c = secGet(); if (!c.on) return;
  if (document.visibilityState==="hidden") secOculta = Date.now();
  else if (secOculta && Date.now() - secOculta >= (c.mins??1) * 60000) secBloquear();
});
(function(){ const c = secGet(); if (c.on && c.hash) secBloquear(); else document.documentElement.classList.remove("mf-locked");
  try { const s = JSON.parse(localStorage.getItem("mf-sec")||"{}"); if (s.ocultarAlAbrir && typeof ctaPref==="function"){ const p = ctaPref(); p.hide = true; ctaPrefSet(p); } } catch(e){} })();

/* ---------- Configuración › Seguridad ---------- */
const SEC = {paso:null, pin1:"", msg:""};
function secPrefs(){ try { return JSON.parse(localStorage.getItem("mf-sec")||"{}"); } catch(e){ return {}; } }
function secHTML(){
  const c = secGet(), p = secPrefs();
  let h = `<div class="panel cfg-sec" id="sec-box"><b>Seguridad</b>`;
  if (SEC.paso){
    h += `<p class="sub" style="margin:0">${SEC.paso==="pin1"?"Escribe un PIN de 4 a 6 dígitos":"Escríbelo otra vez para confirmar"}</p>
      <input id="sec-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" style="font-size:22px;letter-spacing:6px;text-align:center">
      ${SEC.msg?`<p class="tx-warn" style="margin:0">${esc(SEC.msg)}</p>`:""}
      <div class="actions"><button type="button" class="btn primary" data-act="secpinok">${SEC.paso==="pin1"?"Siguiente":"Guardar PIN"}</button><button type="button" class="btn" data-act="secpincancel">Cancelar</button></div>`;
    return h + `</div>`;
  }
  h += `<label class="cfg-row"><span>Bloquear la app con PIN<span class="sub">Se pide al abrir y al volver después del tiempo elegido</span></span><input type="checkbox" id="sec-on" ${c.on?"checked":""}></label>`;
  if (c.on){
    h += `<div class="cfg-row"><span>Bloquear al volver después de</span><select id="sec-mins">${[[0,"Inmediato"],[1,"1 min"],[5,"5 min"],[15,"15 min"]].map(([v,l])=>`<option value="${v}" ${(c.mins??1)==v?"selected":""}>${l}</option>`).join("")}</select></div>
      <label class="cfg-row ${SEC.bioOk===false?"off":""}" for="sec-bio"><span>Desbloquear con huella o Face ID<span class="sub">${SEC.bioOk===false?"Este dispositivo o navegador no lo permite; usa el PIN.":"Si falla, siempre puedes usar el PIN"}</span></span><input type="checkbox" id="sec-bio" ${c.bio?"checked":""} ${SEC.bioOk===false?"disabled":""}></label>
      <div class="cfg-row"><span>PIN</span><button type="button" class="btn sm" data-act="secpin">Cambiar PIN</button></div>
      <div class="cfg-row"><span>Bloquear ahora</span><button type="button" class="btn sm" data-act="seclock">🔒 Bloquear</button></div>`;
  }
  h += `<label class="cfg-row"><span>Ocultar montos al abrir<span class="sub">Cuentas abre con los montos ocultos; los muestras con el ojo</span></span><input type="checkbox" id="sec-hide" ${p.ocultarAlAbrir?"checked":""}></label>`;
  if (window.MF_PWA) h += `<div class="cfg-row"><span>Cerrar sesión en todos los dispositivos<span class="sub">Úsalo si perdiste un celular. Tendrás que iniciar sesión otra vez en cada uno.</span></span><button type="button" class="btn sm danger" data-act="seclogoutall">${SEC.confirmAll?"¿Seguro? Toca otra vez":"Cerrar todas"}</button></div>`;
  if (SEC.msg) h += `<p class="sub" role="status" style="margin:0;color:var(--ok)">${esc(SEC.msg)}</p>`;
  return h + `</div>`;
}
{ const orig = cfgRender;
  cfgRender = function(){ orig(); const box = document.getElementById("cfgx"); const sh = box?.querySelector(".sheet-in"); if (!sh) return;
    const tmp = document.createElement("div"); tmp.innerHTML = secHTML(); const p = sh.querySelector(":scope > p.sub:last-child"); sh.insertBefore(tmp.firstElementChild, p || null);
    if (SEC.bioOk===undefined && window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable){ PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(v=>{ SEC.bioOk = !!v; if (!v) cfgRender(); }).catch(()=>{ SEC.bioOk=false; }); }
    else if (!window.PublicKeyCredential) SEC.bioOk = false;
    document.getElementById("sec-pin")?.focus(); };
}
async function secGuardarPin(pin){
  const salt = b64(crypto.getRandomValues(new Uint8Array(16))), iter = 150000;
  const c = secGet(); c.on = true; c.salt = salt; c.iter = iter; c.len = pin.length; c.hash = await secHashPin(pin, salt, iter); c.fallos = 0; c.espera = 0; if (c.mins==null) c.mins = 1; secSet(c);
}
async function secActivarBio(){
  try {
    const cred = await navigator.credentials.create({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)), rp:{name:"Mis finanzas"}, user:{id:crypto.getRandomValues(new Uint8Array(16)), name:"mis-finanzas", displayName:"Mis finanzas"}, pubKeyCredParams:[{type:"public-key", alg:-7},{type:"public-key", alg:-257}], authenticatorSelection:{authenticatorAttachment:"platform", userVerification:"required", residentKey:"discouraged"}, timeout:60000}});
    const c = secGet(); c.bio = b64(cred.rawId); secSet(c); SEC.msg = "Huella / Face ID activado."; return true;
  } catch(e){ SEC.msg = "No se pudo activar la huella / Face ID en este dispositivo."; return false; }
}
document.addEventListener("click", async e=>{
  const a = e.target.closest("[data-act]"); if (!a || !document.getElementById("sec-box")) return; const act = a.dataset.act;
  if (!/^sec/.test(act)) return; e.stopImmediatePropagation(); SEC.msg = "";
  if (act==="secpin"){ SEC.paso = "pin1"; SEC.pin1 = ""; }
  if (act==="secpincancel"){ SEC.paso = null; SEC.pin1 = ""; }
  if (act==="secpinok"){ const v = document.getElementById("sec-pin")?.value || "";
    if (!/^\d{4,6}$/.test(v)){ SEC.msg = "El PIN debe tener de 4 a 6 números."; }
    else if (SEC.paso==="pin1"){ SEC.pin1 = v; SEC.paso = "pin2"; }
    else if (v!==SEC.pin1){ SEC.msg = "No coinciden. Escríbelo otra vez."; SEC.paso = "pin1"; SEC.pin1 = ""; }
    else { await secGuardarPin(v); SEC.paso = null; SEC.pin1 = ""; SEC.msg = "PIN guardado. La app se bloqueará al abrirla."; } }
  if (act==="seclock"){ cfgClose(); secBloquear(); return; }
  if (act==="seclogoutall"){ if (!SEC.confirmAll){ SEC.confirmAll = true; } else { SEC.confirmAll = false; if (window.MF_logoutAll) await window.MF_logoutAll(); return; } }
  cfgRender();
}, true);
document.addEventListener("change", async e=>{
  if (e.target.id==="sec-on"){ if (e.target.checked){ SEC.paso = "pin1"; } else { secSet({}); SEC.msg = "Bloqueo desactivado en este dispositivo."; } cfgRender(); }
  if (e.target.id==="sec-mins"){ const c = secGet(); c.mins = +e.target.value; secSet(c); }
  if (e.target.id==="sec-bio"){ if (e.target.checked) await secActivarBio(); else { const c = secGet(); delete c.bio; secSet(c); } cfgRender(); }
  if (e.target.id==="sec-hide"){ const p = secPrefs(); p.ocultarAlAbrir = e.target.checked; try { localStorage.setItem("mf-sec", JSON.stringify(p)); } catch(err){} }
});

/* ---------- Respaldo: elegir cifrado ---------- */
const BKC = {open:false, msg:"", fotos:false};
function bkcRender(){
  let box = document.getElementById("bkcx");
  if (!box){ box = document.createElement("div"); box.id = "bkcx"; box.className = "sheet"; box.setAttribute("role","dialog"); box.setAttribute("aria-label","Exportar respaldo"); document.body.appendChild(box); }
  box.hidden = false; document.body.classList.add("locked");
  box.innerHTML = `<div class="sheet-in"><div class="sheet-top"><button class="btn" data-act="bkcclose" aria-label="Cerrar">←</button><b>Exportar respaldo</b></div>
    <div class="panel cfg-sec"><b>🔐 Respaldo cifrado (recomendado)</b>
      <p class="sub" style="margin:0">Nadie podrá leer el archivo sin la contraseña, aunque lo encuentre en tu Drive o en tus descargas. <b>Si la olvidas, no se puede recuperar.</b></p>
      <label for="bkc-p1">Contraseña del respaldo (mínimo 8 caracteres)<input id="bkc-p1" type="password" autocomplete="new-password"></label>
      <label for="bkc-p2">Confírmala<input id="bkc-p2" type="password" autocomplete="new-password"></label>
      ${BKC.msg?`<p class="tx-warn" style="margin:0">${esc(BKC.msg)}</p>`:""}
      <label class="bk-chk" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="bkc-fotos" ${BKC.fotos?"checked":""}> Incluir fotos de tickets (más lento y pesado)</label>
      <div class="actions"><button type="button" class="btn primary" data-act="bkcgo">Exportar cifrado</button><button type="button" class="btn" data-act="bkcplain">Exportar sin cifrar</button></div></div></div>`;
  document.getElementById("bkc-p1")?.focus();
}
function bkcClose(){ BKC.msg = ""; const b = document.getElementById("bkcx"); if (b){ b.hidden = true; b.innerHTML = ""; } if (!S.sheet && !S.tx && !S.xl) document.body.classList.remove("locked"); }
window.addEventListener("click", async e=>{
  const a = e.target.closest?.("[data-act]"); if (!a) return; const act = a.dataset.act;
  if (act==="bkexport"){ e.stopImmediatePropagation(); if (typeof openDrawer==="function") openDrawer(false); document.getElementById("bk-toast")?.remove(); BKC.msg = ""; bkcRender(); return; }
  if (act==="bkcclose"){ e.stopImmediatePropagation(); bkcClose(); return; }
  if (act==="bkcplain"){ e.stopImmediatePropagation(); const f = !!document.getElementById("bkc-fotos")?.checked; BKC.fotos = f; bkcClose(); exportBackup(null, {fotos:f}); return; }
  if (act==="bkcgo"){ e.stopImmediatePropagation(); BKC.fotos = !!document.getElementById("bkc-fotos")?.checked; const p1 = document.getElementById("bkc-p1")?.value || "", p2 = document.getElementById("bkc-p2")?.value || "";
    if (p1.length < 8){ BKC.msg = "Usa al menos 8 caracteres."; bkcRender(); return; }
    if (p1!==p2){ BKC.msg = "Las contraseñas no coinciden."; bkcRender(); return; }
    bkcClose(); exportBackup(p1, {fotos:BKC.fotos}); return; }
}, true);
document.addEventListener("keydown", e=>{ if (e.key==="Escape" && document.getElementById("bkcx") && !document.getElementById("bkcx").hidden){ e.stopImmediatePropagation(); bkcClose(); } }, true);
