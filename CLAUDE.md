# Mis finanzas — notas para Claude

App personal (PWA) de Pedro. Producción: https://pterenaud9999.github.io/mis-finanzas/ (GitHub Pages, rama `main`, raíz).
Datos en Supabase (proyecto `fsmnkedjwmwbtrqtlrbq`): tabla `public.docs` (owner, path, data jsonb, deleted, updated_at) con RLS por usuario; bucket privado `fotos` (`<uid>/<id>`). Nunca subir datos personales al repo (es público).

## Estructura
- `src/wallet/parts/*.js` — código de la app (app.js base + ext.js, app2.js, app3.js, backup.js). `build.py` concatena las partes y genera el `<script>` dentro de `src/wallet/index.html` (que también contiene el CSS). Editar directamente los `.js`; no usar parches por reemplazo de texto.
- `src/pwa/` — capa fuera de Claude: `shim.js` (emula `claude.use("db"|"assets")` sobre Supabase con caché IndexedDB y cola sin conexión), `sw.js`, manifest, íconos, `head.html`, `vendor/supabase.js`.
- Raíz del repo = salida publicada (no editar a mano).

## Compilar
```
cd src/wallet && python3 parts/build.py && cd ../pwa && python3 build_pwa.py
```
Verificar sintaxis del script de index.html con `node -e "new Function(...)"` antes de publicar.

## Pruebas (obligatorias antes de publicar)
```
python3 tests/test_saldos.py
```
Carga la app compilada en Chrome con datos ficticios y sin Supabase; comprueba saldos, transferencias, pagos (parcial y dividido), renombrar/borrar cuentas, guardado de movimientos, Revisar datos y aviso de guardado fallido. Debe terminar en `N/N pruebas correctas`. Toda función nueva que mueva dinero debe agregar su prueba aquí.

## Versión dentro de Claude (artefacto "Mis finanzas")
`src/wallet/index.html` compilado también es la página del artefacto (slug 495cab13-25e1-4c85-9357-8172526dd0e7). Si se publica allí, usa la plantilla con el nombre del usuario sólo en el artefacto, no en el repo.

## Datos personales
`.gitignore` bloquea respaldos (`*respaldo*.json`), Excel/CSV y fotos. No forzar (`git add -f`) esos archivos.
