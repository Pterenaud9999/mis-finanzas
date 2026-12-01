# Genera el <script> de src/wallet/index.html a partir de parts/*.js (sin parches por reemplazo de texto).
app = open('parts/app.js', encoding='utf-8').read()
partes = ['icons_ti.js', 'ext.js', 'app2.js', 'app3.js', 'backup.js', 'excel.js', 'ola.js', 'security.js', 'revision.js']
ext = open('parts/icons_ti.js', encoding='utf-8').read() + open('parts/ext.js', encoding='utf-8').read()
for p in partes[2:]:
    ext += "\n" + open('parts/' + p, encoding='utf-8').read()
ext += "\nfunction updAb(){ const b=$(\"ab-total\"); if (!b) return; const t=cuentasTotals(); b.innerHTML = `Total <b class=\"num\">${fmt(t.total)}</b>`; }\n"
marker = "/* ---------- Datos ---------- */"
assert app.count(marker) == 1, "falta el marcador en app.js"
app = app.replace(marker, ext + "\n" + marker)
s = open('index.html', encoding='utf-8').read()
a = s.index("<script>") + len("<script>"); b = s.index("</script>", a)
s = s[:a] + "\n" + app + s[b:]
open('index.html', 'w', encoding='utf-8').write(s)
print("index.html generado")
