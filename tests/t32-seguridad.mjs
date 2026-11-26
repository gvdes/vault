// Seguridad general (ver SEGURIDAD.md): cabeceras en TODA respuesta, HSTS solo en HTTPS, CORS restrictivo/configurable, errores sin detalles
// internos en producción, registro sin contraseñas ni tokens, secreto JWT de ejemplo rechazado, ganchos de prueba apagados por omisión,
// IP real detrás de un proxy (no spoofeable), subidas sin ejecución, revisión estática de los .htaccess y de .env.example y despliegue dividido
// de Hostinger (public_html/api + root.local.php) simulado.
import fs from 'node:fs'
import path from 'node:path'
import { crearEntorno, firmarJwt, clave, RAIZ } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const CAB_OBLIGATORIAS = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }

export async function correr() {
  const t = new Pruebas('seguridad')

  // ============================================================================================ producción simulada con proxy de confianza
  const env = await crearEntorno('seg', {
    configExtra: {
      app: { entorno: 'produccion', confiar_proxy: true },
      limites: { tasa: { activo: true, por_defecto: [3, 60] } },
      cors: { origenes: ['http://localhost:9000'] },
    },
  })
  try {
    const conCab = (r) => Object.entries(CAB_OBLIGATORIAS).every(([k, v]) => r.cab(k) === v) && /default-src 'none'/.test(r.cab('content-security-policy') || '')
    const ipLibre = (n) => ({ 'X-Forwarded-For': `198.18.${n >> 8}.${n & 255}` })

    t.grupo('cabeceras de seguridad en TODA respuesta')
    const admin = env.api('admin')
    const casos = [
      ['200 REST', await admin.get('inv_ubicaciones', 'limit=1')],
      ['200 /salud', await env.raw('GET', '/api/salud')],
      ['200 RPC pública', await env.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: ipLibre(1) })],
      ['401 sin sesión', await env.anon.get('inv_equipos')],
      ['401 login malo', await env.raw('POST', '/api/auth/login', { json: { username: 'admin', password: 'mala' } })],
      ['403 sin permiso', await env.api('solicitante').post('inv_equipos', {})],
      ['404 ruta', await env.raw('GET', '/api/no-existe')],
      ['404 tabla', await admin.get('tabla_que_no_existe')],
      ['405 DELETE', await admin.delete('inv_proveedores', 'id=eq.x')],
      ['400 JSON roto', await admin.raw('POST', '/api/rest/inv_proveedores', { body: '{"a":', headers: { 'Content-Type': 'application/json' } })],
      ['413 cuerpo grande', await admin.raw('POST', '/api/rest/inv_proveedores', { body: JSON.stringify({ id: 'x', nombre: 'y'.repeat(3 * 1048576) }), headers: { 'Content-Type': 'application/json' } })],
      ['204 preflight', await env.raw('OPTIONS', '/api/rest/inv_ubicaciones', { headers: { Origin: 'http://localhost:9000' } })],
    ]
    for (let i = 0; i < 4; i++) casos.push([`429 límite de tasa (${i + 1})`, await env.raw('POST', '/api/rpc/cmp_directorio_publico', { json: {}, headers: ipLibre(2) })])
    for (const [nombre, r] of casos) {
      if (nombre.startsWith('429') && r.status !== 429) continue
      t.ok(conCab(r), `${nombre} (HTTP ${r.status}): nosniff, X-Frame-Options DENY, Referrer-Policy y CSP`)
      // (el preflight 204 se cachea a propósito con Access-Control-Max-Age; el resto de respuestas de la API nunca)
      if (!nombre.startsWith('204')) t.ok(r.cab('cache-control') === 'no-store', `${nombre}: Cache-Control no-store`)
      t.ok(!r.cab('x-powered-by'), `${nombre}: sin X-Powered-By`)
    }
    t.ok(casos.some(([n, r]) => n.startsWith('429') && r.status === 429), 'se alcanzó el 429 para comprobar también esa respuesta')
    // los archivos llevan sus propias cabeceras (cache inmutable) pero siguen con nosniff y CSP sandbox
    await env.api('admin').upload('inventario-fotos', 'seg/a.png', PNG, 'a.png', 'image/png')
    const arch = await env.anon.raw('GET', '/api/storage/inventario-fotos/seg/a.png', { headers: ipLibre(3) })
    t.ok(arch.status === 200 && arch.cab('x-content-type-options') === 'nosniff' && /sandbox/.test(arch.cab('content-security-policy') || ''), 'archivo servido: nosniff y CSP sandbox')

    t.grupo('HSTS solo cuando la petición llegó por HTTPS')
    const http1 = await env.raw('GET', '/api/salud')
    t.ok(!http1.cab('strict-transport-security'), 'petición HTTP: sin Strict-Transport-Security')
    const https1 = await env.raw('GET', '/api/salud', { headers: { 'X-Forwarded-Proto': 'https' } })
    t.ok(/max-age=31536000/.test(https1.cab('strict-transport-security') || ''), 'detrás del proxy de confianza con X-Forwarded-Proto: https -> HSTS de 1 año')
    t.ok(!(await env.raw('GET', '/api/salud', { headers: { 'X-Forwarded-Proto': 'http' } })).cab('strict-transport-security'), 'X-Forwarded-Proto: http -> sin HSTS')

    t.grupo('CORS: lista exacta de orígenes, sin credenciales')
    const cors = async (origen, metodo = 'GET') => env.raw(metodo, '/api/rest/inv_ubicaciones?limit=1', { headers: { Origin: origen, ...ipLibre(10) } })
    const ok1 = await cors('http://localhost:9000')
    t.ok(ok1.cab('access-control-allow-origin') === 'http://localhost:9000' && /Origin/.test(ok1.cab('vary') || ''), 'origen de la lista: se refleja ese origen exacto (+ Vary: Origin)')
    for (const malo of ['http://localhost:9000.evil.com', 'http://evil.com', 'http://localhost:9001', 'HTTP://LOCALHOST:9000', 'http://localhost:9000/', 'null', 'https://localhost:9000', 'http://sub.localhost:9000']) {
      const r = await cors(malo)
      t.ok(!r.cab('access-control-allow-origin'), `origen no listado «${malo}»: sin Access-Control-Allow-Origin`)
    }
    const pre = await env.raw('OPTIONS', '/api/rest/inv_equipos', { headers: { Origin: 'http://evil.com', 'Access-Control-Request-Method': 'PATCH' } })
    t.ok(pre.status === 204 && !pre.cab('access-control-allow-origin') && !pre.cab('access-control-allow-methods'), 'preflight de un origen no listado: 204 sin cabeceras CORS (el navegador lo bloquea)')
    t.ok(!ok1.cab('access-control-allow-credentials') && !pre.cab('access-control-allow-credentials'), 'nunca se envía Access-Control-Allow-Credentials (el token va en Authorization, no en cookies: sin CSRF)')
    t.ok(!/DELETE|PUT/.test((await env.raw('OPTIONS', '/api/rest/inv_ubicaciones', { headers: { Origin: 'http://localhost:9000' } })).cab('access-control-allow-methods') || ''), 'los métodos permitidos por CORS no incluyen DELETE ni PUT')

    t.grupo('IP real detrás de un proxy: no se puede falsear con X-Forwarded-For (límite de tasa de 3 por minuto en esta prueba)')
    // el proxy de confianza AÑADE la IP real al final; lo que escribe el cliente va antes. Se usa la ÚLTIMA dirección.
    const reales = []
    for (let i = 1; i <= 5; i++) reales.push((await env.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-Forwarded-For': `10.99.0.${i}, 203.0.113.77` } })).status)
    t.igual(reales, [200, 200, 200, 429, 429], 'cambiar la PRIMERA dirección en cada llamada no evade el límite: manda la última (la que añadió el proxy)')
    const otroReal = (await env.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-Forwarded-For': '10.99.0.1, 203.0.113.78' } })).status
    t.estado({ status: otroReal }, 200, 'otra IP real (la última) sí tiene su propio cupo')
    const basura = (await env.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-Forwarded-For': 'no-es-una-ip' } })).status
    t.ok(basura === 200 || basura === 429, 'un X-Forwarded-For inválido no rompe la petición (se usa la IP de la conexión)')

    t.grupo('registro (log): sin contraseñas ni tokens')
    const jwt = (await env.raw('POST', '/api/auth/login', { json: { username: 'capturista', password: clave('capturista') } })).json.access_token
    await env.raw('POST', '/api/auth/login', { json: { username: 'capturista', password: 'Contraseña-Equivocada-98765' } })
    for (let i = 0; i < 6; i++) await env.raw('POST', '/api/auth/login', { json: { username: 'talento', password: 'Otra-Mala-Clave-' + i } })   // provoca el bloqueo (queda un aviso en el log)
    await env.raw('GET', '/api/auth/session', { headers: { Authorization: 'Bearer ' + jwt.slice(0, -4) + 'XXXX' } })
    await env.raw('POST', '/api/rpc/cmp_consultar_requisicion', { json: { p_folio: 'REQ-20260101-000001', p_token: 'a'.repeat(64) }, headers: ipLibre(20) })
    // fuerza un error interno de verdad: sin la tabla del límite de tasa, cada RPC pública falla con un error de base de datos
    env.sql('DROP TABLE auth_limite_tasa')
    const err500 = await env.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: ipLibre(30) })
    const registro = env.log()
    t.ok(registro.length > 0 && /Login bloqueado/.test(registro), 'el log existe y registra eventos (login bloqueado)')
    t.ok(!registro.includes('Prueba-') && !registro.includes('Contraseña-Equivocada') && !registro.includes('Otra-Mala-Clave'), 'el log NO contiene contraseñas (ni las correctas ni las equivocadas)')
    t.ok(!registro.includes(jwt) && !/eyJ[A-Za-z0-9_-]{10,}/.test(registro) && !/Bearer\s+\S{8,}/.test(registro), 'ni tokens JWT ni cabeceras Authorization')
    t.ok(!registro.includes('a'.repeat(64)) && !/\b[0-9a-f]{64}\b/.test(registro), 'ni tokens de liga (64 hex)')
    t.ok(!/password_hash|\$2y\$/.test(registro), 'ni hashes de contraseña')

    t.grupo('errores internos: sin stack traces ni rutas, nombres de tablas o SQL (entorno de producción)')
    t.estado(err500, 500, 'un fallo real de base de datos -> 500')
    t.igual(Object.keys(err500.json).sort(), ['code', 'details', 'hint', 'message'], 'mismo formato {message, code, details, hint}')
    t.ok(err500.json.message === 'Error interno del servidor.' && err500.json.details === null, 'mensaje genérico y details = null en producción')
    t.ok(!/Stack trace|#\d+ |\.php|PDO|SQLSTATE|auth_limite_tasa|dga_t_|mysql|Exception/i.test(err500.texto), 'el cuerpo no contiene stack traces, archivos .php, PDO, SQLSTATE ni nombres de tablas/BD')
    t.ok(conCab(err500), 'y la respuesta de error también lleva las cabeceras de seguridad')
    t.ok(/Error de base de datos/.test(env.log()), 'el detalle técnico queda solo en el log del servidor')
    t.ok(!/Warning|Notice|Fatal error|Parse error/i.test(err500.texto), 'sin mensajes de PHP (display_errors apagado)')
    const err404 = await admin.get('inv_ubicaciones', 'select=columna_inventada')
    t.ok(err404.status === 400 && !/\.php|PDO|SQLSTATE/.test(err404.texto), 'una consulta inválida da 400 con mensaje propio, sin detalles de MySQL')
  } finally {
    await env.detener()
  }

  // ============================================================================================ sin CORS configurado + ganchos de prueba apagados
  const env2 = await crearEntorno('seg2', {
    bootstrapExtra: null,
    configExtra: { cors: { origenes: [] }, test: { permitir_reloj: false }, rpc: { ejemplos: false }, app: { entorno: 'produccion' } },
  })
  try {
    t.grupo('valores por omisión seguros: sin CORS ni ganchos de prueba')
    const r = await env2.raw('GET', '/api/salud', { headers: { Origin: 'http://localhost:9000' } })
    t.ok(r.status === 200 && !r.cab('access-control-allow-origin'), 'con cors.origenes vacío ningún origen recibe Access-Control-Allow-Origin (restrictivo por defecto)')
    const l = await env2.raw('POST', '/api/auth/login', { json: { username: 'admin', password: clave('admin') } })
    const tok = l.json.access_token
    const en9h = new Date(Date.now() + 9 * 3600 * 1000).toISOString()
    t.estado(await env2.raw('GET', '/api/auth/session', { headers: { Authorization: `Bearer ${tok}`, 'X-DGA-Now': en9h } }), 200, 'X-DGA-Now se IGNORA sin test.permitir_reloj (no se puede adelantar el reloj para saltarse reglas ni expirar sesiones)')
    t.estado(await env2.raw('POST', '/api/rpc/ejemplo_eco', { json: { p_texto: 'x' }, headers: { Authorization: `Bearer ${tok}` } }), 404, 'las RPC de ejemplo no existen sin rpc.ejemplos')
    t.estado(await env2.raw('POST', '/api/rpc/t2_writer', { json: {} }), 404, 'ni las de prueba (t2_writer): bootstrap_extra apagado')
    t.estado(await env2.raw('POST', '/api/rpc/t2_interna', { json: {} }), 404, 'ni t2_interna')
  } finally {
    await env2.detener()
  }

  // ============================================================================================ secreto JWT de ejemplo / corto
  for (const [nombre, secreto] of [['de ejemplo (CAMBIAR…)', 'CAMBIAR-por-una-cadena-aleatoria-de-64-caracteres-o-mas-................'], ['corto', 'secreto-corto']]) {
    const e = await crearEntorno('segj', { configExtra: { jwt: { secret: secreto }, app: { entorno: 'produccion' } } })
    try {
      t.grupo(`secreto JWT ${nombre}: el servicio falla cerrado`)
      const l = await e.raw('POST', '/api/auth/login', { json: { username: 'admin', password: clave('admin') } })
      t.ok(l.status === 500 && !l.json?.access_token && l.json?.message === 'Error interno del servidor.', `login -> 500 genérico y sin token [HTTP ${l.status}]`)
      t.ok(!/jwt\.secret|CAMBIAR/.test(l.texto), 'sin revelar el motivo al cliente')
      const forjado = firmarJwt({ sub: 'x', role: 'admin', jti: 'j'.repeat(32), iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 }, secreto)
      const s = await e.raw('GET', '/api/rest/inv_equipos', { headers: { Authorization: `Bearer ${forjado}` } })
      t.ok(s.status === 500, `un token forjado con ese secreto conocido NO se acepta [HTTP ${s.status}]`)
      t.ok(/jwt\.secret/.test(e.log()), 'el motivo queda en el log del servidor')
    } finally {
      await e.detener()
    }
  }

  // ============================================================================================ subidas: nada ejecutable
  const env3 = await crearEntorno('seg3', { configExtra: { app: { entorno: 'produccion' } } })
  try {
    t.grupo('subidas: nunca se ejecutan ni se interpretan')
    const adm = env3.api('admin')
    const polyglot = Buffer.concat([PNG, Buffer.from('\n<?php echo "ejecutado"; ?>\n')])
    t.estado(await adm.upload('inventario-fotos', 'poly/pwn.png', polyglot, 'pwn.png', 'image/png'), 201, 'un PNG válido con código PHP al final se guarda como lo que es (imagen), nunca con extensión ejecutable')
    const g = await env3.anon.raw('GET', '/api/storage/inventario-fotos/poly/pwn.png')
    t.ok(g.status === 200 && g.cab('content-type') === 'image/png' && g.cab('x-content-type-options') === 'nosniff' && /sandbox/.test(g.cab('content-security-policy') || ''), 'se sirve como image/png con nosniff y CSP sandbox (el navegador no lo trata como HTML)')
    t.ok(!g.texto.startsWith('ejecutado') && g.buf.includes(Buffer.from('<?php')), 'y el PHP no se ejecuta: llegan los bytes tal cual')
    for (const [ruta, mime] of [['x/shell.php', 'application/x-php'], ['x/shell.phtml', 'text/plain'], ['x/shell.phar', 'application/octet-stream'], ['x/.htaccess', 'text/plain'], ['x/web.config', 'text/xml'], ['x/s.php.', 'text/plain'], ['x/s.php%00.png', 'image/png'], ['x/s.PHP', 'text/plain'], ['x/s.png.php', 'image/png'], ['x/a.html', 'text/html'], ['x/a.svg', 'image/svg+xml'], ['x/a.js', 'text/javascript']]) {
      const r = await adm.upload('inventario-fotos', ruta, PNG, path.basename(ruta), mime)
      t.ok(r.status === 415 || r.status === 400, `«${ruta}» se rechaza (HTTP ${r.status})`)
    }
    const raiz = env3.cfg.storage.ruta
    t.ok(!path.resolve(raiz).startsWith(path.resolve(RAIZ, 'public')), 'storage.ruta está fuera de public/')
    const ht = fs.readFileSync(path.join(raiz, '.htaccess'), 'utf8')
    t.ok(/Require all denied/.test(ht) && /ExecCGI/.test(ht) && /engine off/.test(ht) && /RemoveHandler \.php/.test(ht), 'la carpeta de archivos lleva .htaccess: acceso directo denegado, sin CGI, motor PHP apagado y sin handler .php')
    const guardados = []
    const recorre = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) recorre(p); else guardados.push(p) } }
    recorre(raiz)
    t.ok(guardados.filter((p) => !p.endsWith('.htaccess')).every((p) => /\.(png|jpe?g|webp|gif|heic|heif|pdf)$/i.test(p)), 'en disco solo hay archivos con extensión de imagen/PDF (ningún .php, .phtml, .html ni .htaccess subido)')
  } finally {
    await env3.detener()
  }

  // ============================================================================================ revisión estática de despliegue
  t.grupo('despliegue: .htaccess y configuración de ejemplo (revisión estática; Apache real NO verificado aquí)')
  const leer = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8')
  const niega = (s) => /Require all denied/.test(s) && /Deny from all/.test(s)
  t.ok(niega(leer('.htaccess')), '.htaccess de la raíz del backend: niega todo (si se sube entero a public_html nada es accesible)')
  for (const d of ['app', 'bootstrap', 'config', 'database', 'routes', 'storage', 'tests', 'vendor']) t.ok(niega(leer(`${d}/.htaccess`)) && /-Indexes/.test(leer(`${d}/.htaccess`)), `${d}/.htaccess niega el acceso web (Apache 2.4 y 2.2)`)
  const pub = leer('public/.htaccess')
  t.ok(/Options -Indexes/.test(pub) && /\^config\.\*\\\.php\$/.test(pub) && /root\\\.local\\\.php/.test(pub) && /\\\.\(php\|phtml\|phar\|php\[0-9\]\)\$/.test(pub), 'public/.htaccess: sin listado de directorios, niega config*.php, root.local.php y cualquier .php que no sea index.php')
  t.ok(/\(env\|ini\|log\|sql\|md\|json\|bak/.test(pub), 'y niega .env, .ini (incluye .user.ini), .log, .sql, .md, .json, .bak…')
  t.ok(/\bindex\\\.php/.test(pub) && /Require all granted/.test(pub), 'solo index.php queda accesible')
  t.ok(/X-Content-Type-Options/.test(pub) && /X-Frame-Options/.test(pub), 'cabeceras de seguridad también desde Apache (archivos estáticos)')
  t.ok(/<IfModule mod_deflate\.c>[\s\S]*DEFLATE application\/json/.test(pub), 'public/.htaccess comprime las respuestas JSON (mod_deflate; la carga inicial del front baja ~1.5 MB)')
  t.ok(/HTTP:Authorization[\s\S]*E=HTTP_AUTHORIZATION/.test(pub) && /RewriteRule \^ index\.php \[L\]/.test(pub) && /# {5}RewriteCond %\{HTTPS\} off|#     RewriteCond %\{HTTPS\} off/.test(pub), 'public/.htaccess: pasa Authorization a PHP, manda todo al front controller y trae la redirección a HTTPS comentada')
  const gi = leer('.gitignore')
  t.ok(/^\.env$/m.test(gi) && /^\/vendor$/m.test(gi) && /root\.local\.php/.test(gi), '.gitignore excluye .env, vendor y root.local.php')
  t.ok(!fs.existsSync(path.join(RAIZ, 'public', 'config.php')) && !fs.existsSync(path.join(RAIZ, 'public', 'root.local.php')), 'public/config.php y public/root.local.php no existen en el paquete')
  const ej = leer('.env.example')
  t.ok(/^DGA_ENTORNO=produccion$/m.test(ej) && /^DGA_CONFIAR_PROXY=false$/m.test(ej) && /^DGA_TEST_PERMITIR_RELOJ=false$/m.test(ej) && /^DGA_RPC_EJEMPLOS=false$/m.test(ej) && /^DGA_BOOTSTRAP_EXTRA=$/m.test(ej) && /^APP_DEBUG=false$/m.test(ej), '.env.example: producción, sin confiar en proxy, reloj de prueba, RPC de ejemplo y bootstrap_extra apagados, APP_DEBUG=false')
  t.ok(/^DGA_JWT_SECRET=CAMBIAR/m.test(ej) && /random_bytes\(48\)/.test(ej), 'el secreto JWT de ejemplo es un marcador CAMBIAR… (el servicio lo rechaza) con la instrucción para generar uno')
  t.ok(!/^DGA_SMTP_CLAVE=.+/m.test(ej) && !/^DB_PASSWORD=.+/m.test(ej) && !/^APP_KEY=.+/m.test(ej), '.env.example no trae contraseñas ni llaves reales (DB_PASSWORD, DGA_SMTP_CLAVE y APP_KEY vacías)')
  t.ok(/^SESSION_DRIVER=array$/m.test(ej) && /^CACHE_STORE=file$/m.test(ej) && /^QUEUE_CONNECTION=sync$/m.test(ej), '.env.example: sin sesiones, sin caché en BD y sin colas (API sin estado)')
  t.ok(/\.user\.ini|display_errors/.test(leer('public/.user.ini')), 'public/.user.ini apaga display_errors y display_startup_errors')
  const idx = leer('public/index.php')
  t.ok(/ini_set\('display_errors', '0'\)/.test(idx), 'index.php apaga display_errors')
  t.ok(/root\.local\.php/.test(idx) && /no se encuentra el backend/.test(idx), 'index.php soporta root.local.php (despliegue dividido de Hostinger) y contesta 500 JSON claro si no encuentra el backend')

  // ============================================================================================ despliegue dividido (Hostinger): public_html/api/ + app fuera
  // Se simula con un servidor que hace el rewrite de /api/... al index.php copiado en public_html/api/ (como lo hace el .htaccess de Apache,
  // dejando SCRIPT_NAME=/api/index.php). Apache/LiteSpeed reales NO se verifican aquí.
  const env5 = await crearEntorno('seg5', { configExtra: { app: { entorno: 'produccion' } } })
  const lanzar = async (docroot) => {
    const router = path.join(docroot, 'router.php')
    fs.writeFileSync(router, `<?php
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (is_string($p) && str_starts_with($p, '/api/')) {
  $_SERVER['SCRIPT_NAME'] = '/api/index.php'; $_SERVER['SCRIPT_FILENAME'] = __DIR__ . '/api/index.php'; $_SERVER['PHP_SELF'] = '/api/index.php';
  chdir(__DIR__ . '/api');
  require __DIR__ . '/api/index.php';
  return true;
}
http_response_code(404); echo 'fuera de /api';
`)
    const net = await import('node:net')
    const puerto = await new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }); s.on('error', rej) })
    const { spawn } = await import('node:child_process')
    const proc = spawn(process.env.PHP_BIN || 'C:/dgatest/php/php.exe', ['-c', process.env.PHP_INI || 'C:/dgatest/php/php.ini', '-d', 'display_errors=0', '-S', `127.0.0.1:${puerto}`, '-t', docroot, router], { cwd: docroot, env: { ...process.env, ...env5.vars }, stdio: 'ignore' })
    const base = `http://127.0.0.1:${puerto}`
    for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/salud'); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
    return { base, parar: () => proc.kill() }
  }
  try {
    t.grupo('despliegue dividido (Hostinger): public_html/api/ con index.php + root.local.php y la aplicación fuera')
    const raizWeb = path.join(env5.tmp, 'public_html')
    fs.mkdirSync(path.join(raizWeb, 'api'), { recursive: true })
    for (const f of ['index.php', '.htaccess', '.user.ini']) fs.copyFileSync(path.join(RAIZ, 'public', f), path.join(raizWeb, 'api', f))
    const consulta = async (base, ruta, op = {}) => { const r = await fetch(base + ruta, op); const texto = await r.text(); let json = null; try { json = JSON.parse(texto) } catch { /* no JSON */ } return { status: r.status, texto, json, h: r.headers } }

    // a) ruta ABSOLUTA en root.local.php
    fs.writeFileSync(path.join(raizWeb, 'api', 'root.local.php'), `<?php\nreturn ${JSON.stringify(RAIZ.replace(/\\/g, '/'))};\n`)
    let s = await lanzar(raizWeb)
    try {
      const sal = await consulta(s.base, '/api/salud')
      t.ok(sal.status === 200 && sal.json?.ok === true, 'root.local.php con ruta absoluta: GET /api/salud -> 200 {ok:true}')
      const lg = await consulta(s.base, '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: clave('admin') }) })
      t.ok(lg.status === 200 && typeof lg.json?.access_token === 'string', 'POST /api/auth/login funciona con el prefijo /api')
      const rest = await consulta(s.base, '/api/rest/inv_ubicaciones?limit=1', { headers: { Authorization: 'Bearer ' + lg.json.access_token } })
      t.ok(rest.status === 200 && Array.isArray(rest.json) && rest.json.length === 1 && rest.h.get('content-range') === '0-0/*', 'GET /api/rest/{tabla} (con query string cruda y Authorization) responde igual')
      const nf = await consulta(s.base, '/api/ruta-inexistente')
      t.ok(nf.status === 404 && nf.json?.code === 'PGRST404' && nf.h.get('x-content-type-options') === 'nosniff', 'una ruta desconocida da el 404 JSON del contrato (no una página HTML)')
    } finally { s.parar() }
    // b) ruta RELATIVA (a la carpeta de api/): public_html/api -> ../../<carpeta de la app>
    fs.writeFileSync(path.join(raizWeb, 'api', 'root.local.php'), `<?php\nreturn ${JSON.stringify(path.relative(path.join(raizWeb, 'api'), RAIZ).replace(/\\/g, '/'))};\n`)
    s = await lanzar(raizWeb)
    try {
      const sal = await consulta(s.base, '/api/salud')
      t.ok(sal.status === 200 && sal.json?.ok === true, 'root.local.php con ruta relativa: /api/salud -> 200')
    } finally { s.parar() }
    // c) root.local.php con ruta equivocada, y d) sin root.local.php dentro de public_html/api (no hay app al lado)
    fs.writeFileSync(path.join(raizWeb, 'api', 'root.local.php'), '<?php\nreturn \'/ruta/que/no/existe\';\n')
    s = await lanzar(raizWeb)
    try {
      const mal = await consulta(s.base, '/api/salud')
      t.ok(mal.status === 500 && /no se encuentra el backend/.test(mal.json?.message || '') && mal.json?.code === 'XX000', 'root.local.php con ruta equivocada: 500 JSON «no se encuentra el backend» (sin HTML)')
      t.ok(!/ruta|que\/no\/existe|\.php/.test(String(mal.json?.details ?? '')), 'y sin revelar rutas')
    } finally { s.parar() }
    fs.rmSync(path.join(raizWeb, 'api', 'root.local.php'))
    s = await lanzar(raizWeb)
    try {
      const sin = await consulta(s.base, '/api/salud')
      t.ok(sin.status === 500 && /no se encuentra el backend/.test(sin.json?.message || ''), 'sin root.local.php (y sin la aplicación al lado de public/): 500 JSON claro')
    } finally { s.parar() }
  } finally {
    await env5.detener()
  }
  return t.resumen()
}
