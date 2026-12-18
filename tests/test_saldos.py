"""Pruebas de saldos de Mis finanzas.

Carga la app compilada (index.html de la raíz) en Chrome sin conexión a Supabase,
con datos ficticios en la caché local, y comprueba que los saldos de las cuentas
cuadran antes y después de cada operación.

Uso (desde la raíz del repo):  python3 tests/test_saldos.py
Requiere: pip install playwright  y  Chrome/Chromium (CHROME=/ruta si no está en /usr/bin/google-chrome).
"""
import asyncio, json, os, sys, threading, functools, http.server, socketserver
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get("CHROME", "/usr/bin/google-chrome")

# ---------- Datos ficticios (fecha base de saldos en la app: 2026-11-19) ----------
FIX = {
  "config/cuentas": {"list": [
    {"id": "a", "n": "A", "s": 1000, "t": True},
    {"id": "b", "n": "B", "s": 500, "t": True},
    {"id": "c", "n": "C", "s": 0, "t": False, "alias": ["C viejo"]},
    {"id": "z", "n": "Z", "s": 0, "t": True},
  ]},
  "mov/2026-11": {"items": [
    {"id": "m1", "t": "g", "f": "2026-11-10", "cat": "X", "cta": "A", "m": 50,  "n": "antes de la base: no cuenta"},
    {"id": "m2", "t": "g", "f": "2026-11-20", "cat": "X", "cta": "A", "m": 100, "n": ""},
    {"id": "m3", "t": "i", "f": "2026-11-21", "cat": "Salario", "cta": "B", "m": 300, "n": ""},
    {"id": "m4", "t": "g", "f": "2026-11-22", "cat": "X", "cta": "A", "m": 80, "n": "con tarjeta: no cuenta", "tdc": "k1"},
    {"id": "m5", "t": "g", "f": "2026-11-23", "cat": "X", "cta": "A", "m": 90, "n": "dividido", "ctas": [{"cta": "A", "m": 30}, {"cta": "B", "m": 60}]},
    {"id": "m6", "t": "g", "f": "2026-11-24", "cat": "X", "cta": "C viejo", "m": 20, "n": "nombre anterior"},
  ]},
  "mov/2026-12": {"items": [
    {"id": "m7", "t": "i", "f": "2026-12-01", "cat": "X", "cta": "A", "m": 10.10, "n": ""},
  ]},
  "trf/2026-11": {"items": [
    {"id": "t0", "de": "A", "a": "B", "m": 999, "f": "2026-11-15", "n": "antes de la base"},
    {"id": "t1", "de": "A", "a": "B", "m": 200, "f": "2026-11-25", "n": ""},
  ]},
  "trf/2026-12": {"items": [
    {"id": "t2", "de": "B", "a": "C", "m": 50, "f": "2026-12-01", "n": ""},
  ]},
  "config/ajustes": {"items": [{"cta": "B", "m": -5}]},
  "cards/k1": {"id": "k1", "nombre": "Tarjeta prueba", "corte": 1, "pago": 20},
  "periods/p1": {"id": "p1", "card": "k1", "due": "2026-12-20", "status": "abierto",
                 "items": [{"fecha": "2026-11-22", "concepto": "compra", "monto": 400}]},
}
# Saldos esperados, calculados a mano:
#  A = 1000 -100 -30 -200 +10.10 = 680.10     (m1, m4 y t0 no cuentan)
#  B = 500 +300 -60 +200 -50 -5  = 885
#  C = 0 -20 +50                 = 30         (m6 entra por el alias "C viejo")
ESPERADO = {"A": 680.10, "B": 885, "C": 30, "Z": 0}

class Server(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    class H(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(H, directory=ROOT)
    s = Server(("127.0.0.1", 0), h); threading.Thread(target=s.serve_forever, daemon=True).start(); return s

RES = []
def check(nombre, ok, detalle=""):
    RES.append(ok); print(("  ✅ " if ok else "  ❌ ") + nombre + ("" if ok else f"  → {detalle}"))

async def saldos(pg):
    return await pg.evaluate("() => Object.fromEntries((S.ctas?.list||[]).map(c=>[c.n, ctaSaldo(c)]))")

async def esperar(pg, expr, ms=5000):
    try: await pg.wait_for_function(expr, timeout=ms); return True
    except Exception: return False

def iguales(a, b): return all(abs(a.get(k, 1e9) - v) < 0.005 for k, v in b.items()) and set(a) == set(b)

async def nueva_pagina(p, url):
    b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
    ctx = await b.new_context(service_workers="block")
    pg = await ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.route("**/*supabase.co/**", lambda r: r.abort())
    await pg.goto(url)
    docs = {k: {"data": v, "updated_at": "2026-11-30T00:00:00Z"} for k, v in FIX.items()}
    await pg.evaluate("""docs => new Promise(ok=>{ const r = indexedDB.open("mis-finanzas",1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("fotos"); };
      r.onsuccess = () => { const t = r.result.transaction("kv","readwrite");
        t.objectStore("kv").put({docs, lastSync:null, outbox:[], user:{id:"u-prueba", email:"prueba@ejemplo.com"}}, "state");
        t.oncomplete = () => { r.result.close(); ok(); }; }; })""", docs)
    await pg.reload()
    await esperar(pg, "() => typeof S!=='undefined' && S.ctas?.list?.length===4 && HIST.loaded && S.periods?.length===1 && Object.keys(S.movDb||{}).length===2 && Object.keys(S.trfDb||{}).length===2", 15000)
    return b, pg, errs

async def enviar_form(pg, form, campos, estado):
    """Simula el envío de un formulario de la app (data-form) con los campos dados."""
    await pg.evaluate("""([form, campos, estado]) => { Object.assign(S, estado);
      const f = document.createElement("form"); f.dataset.form = form; f.hidden = true;
      for (const [id, v] of Object.entries(campos)){ const i = document.createElement("input"); i.id = id;
        if (typeof v === "boolean"){ i.type = "checkbox"; i.checked = v; } else i.value = String(v); f.appendChild(i); }
      document.body.appendChild(f); f.dispatchEvent(new SubmitEvent("submit", {bubbles:true, cancelable:true})); f.remove(); }""", [form, campos, estado])

async def main():
    srv = serve(); url = f"http://127.0.0.1:{srv.server_address[1]}/index.html"
    async with async_playwright() as p:
        b, pg, errs = await nueva_pagina(p, url)

        print("1. Cálculo de saldos")
        s = await saldos(pg)
        check("Saldo de cada cuenta = cálculo a mano", iguales(s, ESPERADO), f"{s} ≠ {ESPERADO}")
        t = await pg.evaluate("() => cuentasTotals()")
        check("Total (solo cuentas que suman) = A + B + Z", abs(t["total"] - 1565.10) < 0.005, t)
        check("Todas las cuentas = A + B + C + Z", abs(t["todas"] - 1595.10) < 0.005, t)

        print("2. Transferencias")
        await enviar_form(pg, "trf", {"tr-de": "A", "tr-a": "Z", "tr-m": "45.50", "tr-f": "2026-12-01", "tr-n": "prueba"}, {"trfEdit": {"nuevo": True}})
        ok = await esperar(pg, "() => Math.abs(ctaSaldo(S.ctas.list[3]) - 45.5) < 0.005")
        s = await saldos(pg)
        check("Nueva transferencia A→Z 45.50 mueve el dinero", ok and abs(s["A"] - 634.60) < 0.005 and abs(s["Z"] - 45.5) < 0.005, s)
        check("El total no cambia con una transferencia", abs((await pg.evaluate("() => cuentasTotals().total")) - 1565.10) < 0.005)
        tid = await pg.evaluate("() => trfItems().find(x=>x.n==='prueba')?.id")
        await enviar_form(pg, "trf", {"tr-de": "A", "tr-a": "Z", "tr-m": "45.50", "tr-f": "2026-11-28", "tr-n": "prueba"},
                          {"trfEdit": {"id": tid, "f": "2026-12-01"}})
        ok = await esperar(pg, "() => (S.trfDb['2026-11']?.items||[]).some(x=>x.n==='prueba') && !(S.trfDb['2026-12']?.items||[]).some(x=>x.n==='prueba')")
        n = await pg.evaluate("() => trfItems().filter(x=>x.n==='prueba').length")
        donde = await pg.evaluate("() => Object.fromEntries(Object.entries(S.trfDb).map(([k,v])=>[k,(v.items||[]).filter(x=>x.n==='prueba').map(x=>x.f)]))")
        check("Editar la fecha a otro mes la mueve sin duplicarla", ok and n == 1, f"copias={n} {donde}")
        check("…y los saldos siguen iguales", abs((await saldos(pg))["Z"] - 45.5) < 0.005)

        print("3. Pagos de tarjeta")
        await pg.evaluate("() => { const p = S.periods[0]; openPay(p, 'parcial'); S.payForm.m = 150; S.payForm.cta = 'A'; S.payForm.f = '2026-12-01'; return doPay(p, true); }")
        ok = await esperar(pg, "() => (S.periods[0].pagos||[]).length===1")
        s = await saldos(pg); st = await pg.evaluate("() => [S.periods[0].status, faltante(S.periods[0])]")
        check("Pago parcial de 150 desde A descuenta de A", ok and abs(s["A"] - 484.60) < 0.005, s)
        check("El periodo queda 'parcial' y faltan 250", st[0] == "parcial" and abs(st[1] - 250) < 0.005, st)
        await pg.evaluate("() => { const p = S.periods[0]; openPay(p, 'total'); S.payForm.f = '2026-12-01'; S.payForm.cta = 'A'; S.payForm.partes = [{cta:'A', m:100}, {cta:'B', m:150}]; return doPay(p, true); }")
        ok = await esperar(pg, "() => (S.periods[0].pagos||[]).length===2")
        s = await saldos(pg); st = await pg.evaluate("() => [S.periods[0].status, faltante(S.periods[0])]")
        check("Pago dividido 100 A + 150 B descuenta de ambas", ok and abs(s["A"] - 384.60) < 0.005 and abs(s["B"] - 735) < 0.005, s)
        check("El periodo queda 'pagado' y faltan 0", st[0] == "pagado" and abs(st[1]) < 0.005, st)

        print("4. Renombrar cuenta")
        antes = (await saldos(pg))["C"]
        await enviar_form(pg, "cta", {"ct-n": "C nueva", "ct-s": str(antes), "ct-t": False}, {"ctaEdit": {"i": 2}})
        ok = await esperar(pg, "() => S.ctas.list[2].n==='C nueva'")
        c = await pg.evaluate("() => ({n:S.ctas.list[2].n, alias:S.ctas.list[2].alias, saldo:ctaSaldo(S.ctas.list[2])})")
        check("Renombrar conserva el saldo (historial por alias)", ok and abs(c["saldo"] - antes) < 0.005, c)
        check("Guarda los dos nombres anteriores como alias", set(c["alias"] or []) >= {"C viejo", "C"}, c)
        await enviar_form(pg, "cta", {"ct-n": "C nueva", "ct-s": "100", "ct-t": False}, {"ctaEdit": {"i": 2}})
        await esperar(pg, "() => Math.abs(ctaSaldo(S.ctas.list[2]) - 100) < 0.005")
        s = await saldos(pg)
        check("Corregir 'Saldo actual' a 100 deja la cuenta exactamente en 100", abs(s.get("C nueva", -1) - 100) < 0.005, s)

        print("5. Borrar cuenta")
        await pg.evaluate("() => ctaBorrar({i:3})")
        await pg.wait_for_timeout(600)
        check("No borra una cuenta con saldo si no se indica destino", await pg.evaluate("() => S.ctas.list.some(c=>c.n==='Z')"))
        tot0 = await pg.evaluate("() => cuentasTotals().total")
        await pg.evaluate("() => ctaBorrar({i:3}, 'B')")
        ok = await esperar(pg, "() => !S.ctas.list.some(c=>c.n==='Z')")
        s = await saldos(pg); tot1 = await pg.evaluate("() => cuentasTotals().total")
        check("Al borrar Z, su saldo pasa a B", ok and abs(s["B"] - 780.5) < 0.005, s)
        check("El total no cambia al borrar con traspaso", abs(tot0 - tot1) < 0.005, f"{tot0} → {tot1}")
        check("La cuenta borrada queda en la Papelera", await esperar(pg, "() => (S.trash||[]).some(t=>t.tipo==='cta')"))

        print("6. Guardado de movimientos")
        it = await pg.evaluate("""async () => { const ym='2026-11'; await writeMonth(ym, monthItems(ym)); await new Promise(r=>setTimeout(r,300));
          return monthItems(ym).find(x=>x.id==='m5'); }""")
        check("Reescribir el mes conserva el gasto dividido (ctas)", it and len(it.get("ctas") or []) == 2, it)
        check("…y conserva la marca de tarjeta (tdc)", await pg.evaluate("() => monthItems('2026-11').find(x=>x.id==='m4')?.tdc === 'k1'"))

        print("7. Revisión de datos")
        r = await pg.evaluate("() => revisarDatos().map(x=>x.txt)")
        check("Con datos correctos no reporta nada", r == [], r)
        await pg.evaluate("""async () => { const ym='2026-12'; await writeMonth(ym, [...monthItems(ym),
            {id:'e1', t:'g', f:'2026-12-01', cat:'X', cta:'NoExiste', m:5, n:''},
            {id:'e2', t:'g', f:'2026-12-01', cat:'X', cta:'A', m:50, n:'', ctas:[{cta:'A', m:20}, {cta:'B', m:20}]}]);
          await writeTrfMonth(ym, [...trfMonth(ym), {id:'e3', de:'A', a:'A', m:5, f:'2026-12-01', n:''}]); }""")
        await esperar(pg, "() => monthItems('2026-12').some(x=>x.id==='e2')")
        r = await pg.evaluate("() => revisarDatos().map(x=>x.txt)")
        txt = " | ".join(r)
        check("Detecta movimiento en cuenta inexistente", "NoExiste" in txt, r)
        check("Detecta división que no suma el total", "suma" in txt and "en vez de" in txt, r)
        check("Detecta transferencia a la misma cuenta", "misma cuenta" in txt, r)
        check("No reporta de más (3 detalles)", len(r) == 3, r)
        await pg.evaluate("() => { revRender(); }")
        check("La pantalla Revisar datos se muestra", "3 detalles" in (await pg.inner_text("#revx")))

        print("7b. Asignar cuenta sin relacionar")
        h = await pg.evaluate("() => ctaHuerfanas().map(o=>o.n)")
        check("Detecta el nombre sin relacionar (solo NoExiste)", h == ["NoExiste"], h)
        a0 = (await saldos(pg))["A"]
        await pg.evaluate("""() => { S.huerOpen = true; S.huerSel = {0: String(S.ctas.list.findIndex(c=>c.n==='A'))};
          const b = document.createElement('button'); b.dataset.act = 'huerok'; document.body.appendChild(b); b.click(); b.remove(); }""")
        ok = await esperar(pg, "() => (S.ctas.list.find(c=>c.n==='A').alias||[]).includes('NoExiste')")
        s = await saldos(pg)
        check("Asignarlo a A descuenta el gasto de 5 de A", ok and abs(s["A"] - (a0 - 5)) < 0.005, f"{a0} → {s['A']}")
        check("Ya no queda nada sin relacionar", await pg.evaluate("() => ctaHuerfanas().length === 0"))
        await pg.evaluate("() => document.getElementById('revx')?.setAttribute('hidden','')")

        print("7c. Copia vieja de una cuenta renombrada")
        tot0 = await pg.evaluate("() => cuentasTotals().total"); a0 = (await saldos(pg))["A"]
        await pg.evaluate("""() => { const l = S.ctas.list.map(c=>({...c})); const a = l.find(c=>c.n==='A');
          a.n = 'A nueva'; a.alias = [...(a.alias||[]), 'A'];
          l.push({id:'aold', n:'A', s:a.s, t:true, alias:['NoExiste']}); S.ctas = {...S.ctas, list:l}; renderCuentas(); }""")
        ch = await pg.evaluate("() => ctaChoques().map(o=>[o.ix.map(i=>S.ctas.list[i].n).sort(), S.ctas.list[o.actual].n])")
        check("Detecta la copia vieja y cuál es la renombrada", ch == [[["A", "A nueva"], "A nueva"]], ch)
        dob = await pg.evaluate("() => cuentasTotals().total")
        check("…que duplicaba el saldo en el total", abs(dob - tot0 - a0) < 0.005, f"{tot0} → {dob}")
        await pg.evaluate("() => { S.choqSel = {}; return ctaChoqAplicar(); }")
        ok = await esperar(pg, "() => !S.ctas.list.some(c=>c.n==='A')")
        s = await saldos(pg)
        check("Unir: queda solo 'A nueva' con el mismo saldo", ok and abs(s.get("A nueva", -1) - a0) < 0.005, s)
        check("El total vuelve a ser el de antes", abs((await pg.evaluate("() => cuentasTotals().total")) - tot0) < 0.005)
        check("La copia vieja va a la Papelera", await esperar(pg, "() => (S.trash||[]).some(t=>t.tipo==='cta' && t.data?.id==='aold')"))
        check("Revisar datos ya no reporta nombres repetidos", await pg.evaluate("() => !revisarDatos().some(x=>x.grupo==='Cuentas')"))

        print("7d. Aviso automático y corregir desde Revisar datos")
        await pg.evaluate("""() => { const l = S.ctas.list.map(c=>({...c})); l.push({id:'bold', n:'B viejo', s:0, t:true}); const b = l.find(c=>c.n==='B'); b.alias = [...(b.alias||[]), 'B viejo'];
          S.ctas = {...S.ctas, list:l}; try{ localStorage.removeItem('mf-revOk'); }catch(_){} renderCuentas(); }""")
        check("Aparece el aviso automático sin abrir nada", await esperar(pg, "() => !!document.getElementById('rev-toast')", 6000))
        await pg.click("#rev-toast [data-act=revopen]")
        check("Revisar datos ofrece el botón para unir", await esperar(pg, "() => !!document.querySelector('#revx [data-act=revfix][data-t=choq]')"))
        await pg.click("#revx [data-act=revfix][data-t=choq]")
        check("El botón lleva a Cuentas con la herramienta abierta", await esperar(pg, "() => S.choqOpen && !!document.querySelector('[data-act=choqok]')"))
        await pg.evaluate("() => { S.choqSel = {}; return ctaChoqAplicar(); }")
        ok = await esperar(pg, "() => !S.ctas.list.some(c=>c.n==='B viejo') && !revisarDatos().some(x=>x.grupo==='Cuentas')", 6000)
        check("Al corregir, ese detalle desaparece de la revisión", ok)
        await pg.evaluate("() => { document.getElementById('rev-toast')?.remove(); localStorage.removeItem('mf-revOk'); revAuto(); }")
        await esperar(pg, "() => !!document.getElementById('rev-toast')", 6000)
        await pg.click("#rev-toast [data-act=revlater]"); await pg.evaluate("() => { renderCuentas(); }"); await pg.wait_for_timeout(3200)
        check("Con × no vuelve a avisar hasta que cambie algo", await pg.evaluate("() => !document.getElementById('rev-toast')"))

        await pg.evaluate("() => db.doc('periods/p1').update({status:'parcial'})")
        await esperar(pg, "() => S.periods[0].status==='parcial'")
        await pg.evaluate("() => revRender()")
        check("Periodo cubierto pero 'parcial': ofrece botón", await esperar(pg, "() => !!document.querySelector('#revx [data-act=revfix][data-t=estado]')"))
        await pg.click("#revx [data-act=revfix][data-t=estado]")
        check("…y lo marca como pagado", await esperar(pg, "() => S.periods[0].status==='pagado'"))
        await pg.evaluate("() => { const b = document.getElementById('revx'); if (b){ b.hidden = true; b.innerHTML = ''; } }")

        print("7e. Posibles gastos duplicados")
        await pg.evaluate("""() => { const p = S.periods[0]; const items = [...(p.items||[]).map(i=>({...i})),
            {fecha:'2026-12-05', concepto:'Uber Eats', monto:123.45}, {fecha:'2026-12-06', concepto:'Uber Eats pedido', monto:123.45},
            {fecha:'2026-12-05', concepto:'Otro', monto:50}, {fecha:'2026-12-20', concepto:'Otro', monto:50}];
          return db.doc('periods/'+p.id).update({items}); }""")
        await esperar(pg, "() => (S.periods[0].items||[]).length >= 4")
        n0 = await pg.evaluate("() => S.periods[0].items.length")
        d = await pg.evaluate("() => revDups().map(x=>[x.a.concepto, x.b.concepto])")
        check("Detecta el duplicado (mismo monto, 1 día) y no el de 15 días", d == [["Uber Eats", "Uber Eats pedido"]], d)
        await pg.evaluate("() => revRender()")
        await esperar(pg, "() => !!document.querySelector('#revx [data-act=dupdel][data-w=b]')")
        await pg.click("#revx [data-act=dupdel][data-w=b]")
        ok = await esperar(pg, "() => S.periods[0].items.length === %d - 1 && !S.periods[0].items.some(i=>i.concepto==='Uber Eats pedido')" % n0)
        check("Borrar el 2.º lo quita del periodo", ok)
        check("…y va a la Papelera", await esperar(pg, "() => (S.trash||[]).some(t=>t.tipo==='gasto' && t.data?.concepto==='Uber Eats pedido')"))
        check("Ya no aparece como duplicado", await pg.evaluate("() => revDups().length === 0"))
        await pg.evaluate("() => { const b = document.getElementById('revx'); if (b){ b.hidden = true; b.innerHTML = ''; } }")

        print("7f. Prevención de duplicados al guardar")
        r = await pg.evaluate("""async () => { const it = {id:'mdup1', t:'g', f:'2026-12-08', cat:'X', m:77.7, n:'Prueba', tdc:'k1', cta:'TDC'};
          await addLinks(it, {}); await addLinks(it, {}); return S.periods.flatMap(p=>p.items||[]).filter(i=>i.movId==='mdup1').length; }""")
        check("Si el guardado se repite, el gasto no se duplica en la tarjeta", r == 1, r)
        await pg.evaluate("() => { openTx(null); Object.assign(S.tx, {t:'g', cat:'X', expr:'91.23', tdc:'k1', f:'2026-12-09', n:'Doble'}); renderTx(); }")
        await pg.evaluate("() => { const b = document.querySelector('.tx-save'); b.click(); b.click(); b.click(); }")
        await esperar(pg, "() => !S.tx", 6000); await pg.wait_for_timeout(800)
        r = await pg.evaluate("() => allMonths().flatMap(ym=>monthItems(ym)).filter(y=>y.n==='Doble').length")
        check("Tocar «Añadir» varias veces guarda un solo gasto", r == 1, r)
        await pg.evaluate("""() => { const p = S.periods.find(q=>q.card==='k1'); return db.doc('periods/'+p.id).update({items:[...(p.items||[]).map(i=>({...i})), {fecha:'2026-12-10', concepto:'Solo wallet', monto:45.6}]}); }""")
        await esperar(pg, "() => S.periods.some(p=>(p.items||[]).some(i=>i.concepto==='Solo wallet'))")
        await pg.evaluate("() => { openTx(null); Object.assign(S.tx, {t:'g', cat:'X', expr:'45.6', tdc:'k1', f:'2026-12-11', n:'Mismo de wallet'}); renderTx(); document.querySelector('.tx-save').click(); }")
        check("Al capturar un gasto que ya está en la Wallet, avisa", await esperar(pg, "() => !!document.querySelector('[data-act=txduplink]')"))
        await pg.click("[data-act=txduplink]")
        await esperar(pg, "() => !S.tx", 6000); await pg.wait_for_timeout(800)
        r = await pg.evaluate("() => { const its = S.periods.flatMap(p=>p.items||[]).filter(i=>Math.abs(i.monto-45.6)<0.005); return [its.length, its.every(i=>!!i.movId)]; }")
        check("«Es el mismo» lo vincula sin crear otro en la tarjeta", r == [1, True], r)

        print("7g. Agregar gasto desde la Wallet abre Inicio")
        await pg.evaluate("() => { S.tx = null; location.hash = '#wallet'; card('k1').tipo = 'TDC'; S.yr = 'todo'; S.sel = 'k1'; S.sheet = true; S.openP = S.periods.find(p=>p.card==='k1')?.id; renderDetail(); }")
        ok = await esperar(pg, "() => !!document.querySelector('[data-act=addini]') && !document.querySelector('[data-act=addrow]')")
        check("La Wallet ya no agrega gastos aparte: botón «Agregar gasto en Inicio»", ok)
        await pg.click("[data-act=addini]")
        r = await esperar(pg, "() => location.hash==='#inicio' && S.tx && S.tx.nuevo && S.tx.tdc==='k1'")
        check("…abre el formulario de Inicio con la tarjeta elegida", r)
        await pg.evaluate("() => closeTx()")

        print("7h. Indicador «Inicio ✓ / Solo Wallet» y pasar a Inicio")
        await pg.evaluate("""() => { const p = S.periods.find(q=>q.card==='k1' && q.id==='p1') || S.periods.find(q=>q.card==='k1');
          return db.doc('periods/'+p.id).update({items:[...(p.items||[]).map(i=>({...i})), {fecha:'2026-12-12', concepto:'Solo en wallet DiDi', monto:33.3}]}); }""")
        await esperar(pg, "() => S.periods.some(p=>(p.items||[]).some(i=>i.concepto==='Solo en wallet DiDi'))")
        pid = await pg.evaluate("() => S.periods.find(p=>(p.items||[]).some(i=>i.concepto==='Solo en wallet DiDi')).id")
        await pg.evaluate("(pid) => { card('k1').tipo = 'TDC'; S.yr = 'todo'; S.sel = 'k1'; S.sheet = true; S.openP = pid; renderDetail(); }", pid)
        r = await pg.evaluate("() => [...document.querySelectorAll('#detail tr.r')].map(t=>[t.innerText.includes('Solo en wallet DiDi'), t.querySelector('.ini-tag')?.textContent||''])")
        lk = await pg.evaluate("() => { const it = S.periods.flatMap(p=>p.items||[]).find(i=>i.concepto==='Doble'); return it ? enInicio(it) : null; }")
        check("Cada gasto muestra si está en Inicio", any(a and b=="Solo Wallet" for a,b in r) and lk is True, [r, lk])
        await pg.evaluate("() => document.querySelector('#detail [data-act=iniopen]').click()")
        await esperar(pg, "() => !!document.querySelector('#detail [data-act=inigo]')")
        await pg.evaluate("""(pid) => { const p = S.periods.find(q=>q.id===pid); S.iniSt = S.iniSt||{}; S.iniSt[pid] = {}; iniIdxAll(p).forEach(i=>S.iniSt[pid][i] = {on:true, cat:'X'}); }""", pid)
        await pg.evaluate("() => document.querySelector('#detail [data-act=inigo]').click()")
        ok = await esperar(pg, "() => allMonths().flatMap(ym=>monthItems(ym)).some(y=>y.n==='Solo en wallet DiDi' && y.tdc==='k1')", 6000)
        check("«Pasar a Inicio» lo registra en Inicio", ok)
        r = await esperar(pg, "() => { const p = S.periods.find(q=>q.id==='%s'); return iniIdxAll(p).length===0 && p.items.filter(i=>i.concepto==='Solo en wallet DiDi').length===1; }" % pid)
        check("…queda vinculado (Inicio ✓) y sin duplicar en la tarjeta", r)
        await pg.evaluate("() => { S.sheet = false; renderDetail(); }")

        print("7i. Gastos históricos y vincular con uno ya capturado")
        await pg.evaluate("""async () => { const p = S.periods.find(q=>q.id==='p1');
          await writeMonth('2026-12', [...monthItems('2026-12'), {id:'mya1', t:'g', f:'2026-12-13', cat:'X', m:61.5, n:'Ya en inicio', tdc:'k1', cta:'TDC', pago:'contado'}]);
          await db.doc('periods/p1').update({items:[...(p.items||[]).map(i=>({...i})), {fecha:'2026-10-01', concepto:'Viejo', monto:20}, {fecha:'2026-12-14', concepto:'Igual a uno de Inicio', monto:61.5}]}); }""")
        await esperar(pg, "() => S.periods.find(q=>q.id==='p1').items.some(i=>i.concepto==='Viejo')")
        await pg.evaluate("() => { card('k1').tipo = 'TDC'; S.yr = 'todo'; S.sel = 'k1'; S.sheet = true; S.openP = 'p1'; renderDetail(); }")
        tags = await pg.evaluate("() => Object.fromEntries([...document.querySelectorAll('#detail tr.r')].map(t=>[t.cells[1].firstChild.textContent.trim(), t.querySelector('.ini-tag')?.textContent||'']))")
        check("Gasto anterior a la app: «Histórico», no se pide pasarlo", tags.get("Viejo") == "Histórico" and await pg.evaluate("() => !iniIdxAll(S.periods.find(q=>q.id==='p1')).some(i=>S.periods.find(q=>q.id==='p1').items[i].concepto==='Viejo')"), tags)
        check("Gasto igual ya capturado en Inicio: «En Inicio ≈»", tags.get("Igual a uno de Inicio") == "En Inicio ≈", tags)
        n0 = await pg.evaluate("() => allMonths().flatMap(ym=>monthItems(ym)).length")
        await pg.evaluate("() => { const p = S.periods.find(q=>q.id==='p1'); S.iniSt = {p1:{}}; iniIdxAll(p).forEach(i=>S.iniSt.p1[i] = {on: p.items[i].concepto==='Igual a uno de Inicio', cat:''}); S.iniFor = 'p1'; renderDetail(); document.querySelector('#detail [data-act=inigo]').click(); }")
        ok = await esperar(pg, "() => S.periods.find(q=>q.id==='p1').items.find(i=>i.concepto==='Igual a uno de Inicio')?.movId === 'mya1'")
        n1 = await pg.evaluate("() => allMonths().flatMap(ym=>monthItems(ym)).length")
        check("Al pasarlo se vincula con el existente, sin crear otro", ok and n1 == n0, [ok, n0, n1])
        await pg.evaluate("() => { S.sheet = false; renderDetail(); }")

        print("7j. Un gasto pagado con débito + crédito")
        card_ok = await pg.evaluate("() => { card('k1').tipo = 'TDC'; return !!card('k1'); }")
        a0 = (await saldos(pg))["A nueva"]
        await pg.evaluate("() => { openTx(null); Object.assign(S.tx, {t:'g', cat:'X', expr:'1320.94', f:'2026-12-10', n:'Chedraui mixto'}); renderTx(); }")
        await pg.evaluate("() => document.querySelector('[data-act=spon][data-sp=tx]').click()")
        await esperar(pg, "() => !!document.querySelector('[data-sp=tx][data-k=tipo]')")
        await pg.evaluate("""() => { const sel = (q,v)=>{ const e = document.querySelector(q); e.value = v; e.dispatchEvent(new Event('change', {bubbles:true})); };
          sel('[data-sp=tx][data-i="0"][data-k=cta]', 'A nueva'); sel('[data-sp=tx][data-i="0"][data-k=m]', '1033'); sel('[data-sp=tx][data-i="1"][data-k=tipo]', 'tdc'); }""")
        await esperar(pg, "() => !!document.querySelector('[data-sp=tx][data-i=\"1\"][data-k=tdc]')")
        await pg.evaluate("""() => { const sel = (q,v)=>{ const e = document.querySelector(q); e.value = v; e.dispatchEvent(new Event('change', {bubbles:true})); };
          sel('[data-sp=tx][data-i="1"][data-k=tdc]', 'k1'); sel('[data-sp=tx][data-i="1"][data-k=m]', '287.94'); document.querySelector('.tx-save').click(); }""")
        dup = await esperar(pg, "() => !!document.querySelector('[data-act=txdupok]')", 1500)
        if dup: await pg.evaluate("() => document.querySelector('[data-act=txdupok]').click()")
        await esperar(pg, "() => !S.tx", 6000); await pg.wait_for_timeout(800)
        r = await pg.evaluate("() => { const ms = allMonths().flatMap(ym=>monthItems(ym)).filter(y=>y.n==='Chedraui mixto'); return [ms.length, JSON.stringify(ms[0]?.ctas), ms[0]?.tdc||null]; }")
        check("Se guarda como un solo gasto con partes de débito y crédito", r[0]==1 and '"tdc":"k1"' in (r[1] or "") and r[2] is None, r)
        s1 = await saldos(pg)
        check("La cuenta de débito solo baja su parte (1,033.00)", abs(s1["A nueva"] - (a0 - 1033)) < 0.005, f"{a0} → {s1['A nueva']}")
        r = await pg.evaluate("() => S.periods.filter(p=>p.card==='k1').flatMap(p=>p.items||[]).filter(i=>i.concepto?.startsWith('Chedraui mixto')).map(i=>[i.monto, !!i.movId, i.parte])")
        check("La parte de crédito (287.94) va al periodo de la tarjeta, vinculada", r == [[287.94, True, 2]], r)
        mid = await pg.evaluate("() => allMonths().flatMap(ym=>monthItems(ym)).find(y=>y.n==='Chedraui mixto').id")
        await pg.evaluate("(id) => delMovById(id)", mid)
        ok = await esperar(pg, "() => !S.periods.flatMap(p=>p.items||[]).some(i=>i.concepto?.startsWith('Chedraui mixto')) && !allMonths().flatMap(ym=>monthItems(ym)).some(y=>y.n==='Chedraui mixto')")
        s2 = await saldos(pg)
        check("Al borrarlo se quita de Inicio, de la tarjeta y la cuenta regresa", ok and abs(s2["A nueva"] - a0) < 0.005, [ok, s2["A nueva"], a0])

        print("8. Aviso de guardado")
        await pg.evaluate("() => save(()=>Promise.reject(new Error('falla simulada')))")
        await esperar(pg, "() => !!document.getElementById('save-err')", 4000)
        t = await pg.evaluate("() => document.getElementById('save-err')?.innerText || ''")
        check("Si un guardado falla, aparece un aviso visible", "No se pudo guardar" in t, t)

        check("Sin errores de JavaScript en la página", not errs, errs[:3])
        await b.close()
    srv.shutdown()
    print(f"\n{sum(RES)}/{len(RES)} pruebas correctas")
    sys.exit(0 if all(RES) else 1)

asyncio.run(main())
