// Storage: subir (por rol), leer público, no sobrescribir, rutas maliciosas, MIME no permitido, tamaño.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'), Buffer.from([0xff, 0xd9])])
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.from([0x0e, 0, 0, 0]), Buffer.from([0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x34, 0x25])])

export async function correr() {
  const t = new Pruebas('storage')
  const env = await crearEntorno('sto')
  try {
    const sub = (rol, bucket, ruta, bytes, nombre, mime) => env.api(rol).upload(bucket, ruta, bytes, nombre ?? path.basename(ruta), mime)
    const guardado = (bucket, ruta) => path.join(env.cfg.storage.ruta, bucket, ...ruta.split('/'))

    t.grupo('subir archivos válidos')
    const cuatro = ['admin', 'capturista', 'mantenimiento', 'adquisiciones']
    for (const rol of cuatro) {
      const r = await sub(rol, 'inventario-fotos', `eq-1/${rol}-foto.png`, PNG, 'foto.png', 'image/png')
      t.estado(r, 201, `${rol} sube una foto PNG`)
    }
    const r1 = await sub('admin', 'inventario-fotos', 'equipos/EQ-9/1730000000-foto_1.jpg', JPG, 'foto.jpg', 'image/jpeg')
    t.estado(r1, 201, 'JPEG en subcarpetas (equipos/EQ-9/...)')
    t.ok(r1.json.bucket === 'inventario-fotos' && r1.json.path === 'equipos/EQ-9/1730000000-foto_1.jpg' && r1.json.size === JPG.length && r1.json.mime === 'image/jpeg' && /\/inventario-fotos\/equipos\/EQ-9\/1730000000-foto_1\.jpg$/.test(r1.json.url), 'respuesta {bucket, path, size, mime, url}')
    t.estado(await sub('admin', 'inventario-facturas', 'compra-1/factura.pdf', PDF, 'factura.pdf', 'application/pdf'), 201, 'PDF en inventario-facturas')
    t.estado(await sub('mantenimiento', 'inventario-responsivas', 'r-1/resp.gif', GIF, 'resp.gif', 'image/gif'), 201, 'GIF en inventario-responsivas')
    t.estado(await sub('capturista', 'inventario-fotos', 'eq-2/foto.webp', WEBP, 'foto.webp', 'image/webp'), 201, 'WEBP')
    t.estado(await sub('admin', 'inventario-fotos', 'eq-3/FOTO.PNG', PNG, 'FOTO.PNG', 'image/png'), 201, 'extensión en mayúsculas')
    const disco = fs.readFileSync(guardado('inventario-fotos', 'equipos/EQ-9/1730000000-foto_1.jpg'))
    t.ok(Buffer.compare(disco, JPG) === 0, 'el archivo quedó en storage.ruta/<bucket>/<ruta> con los mismos bytes')
    t.ok(!guardado('x', 'y').startsWith(path.join(process.cwd(), 'public')), 'y fuera de la carpeta public/ (no se sirve directo)')
    t.ok(fs.readFileSync(path.join(env.cfg.storage.ruta, '.htaccess'), 'utf8').includes('Require all denied'), 'la carpeta de archivos lleva su propio .htaccess que niega el acceso directo')

    t.grupo('lectura pública')
    const g = await env.anon.raw('GET', '/api/storage/inventario-fotos/equipos/EQ-9/1730000000-foto_1.jpg')
    t.estado(g, 200, 'anon lee el archivo (bucket público)')
    t.ok(Buffer.compare(g.buf, JPG) === 0, 'mismos bytes')
    t.ok(g.cab('content-type') === 'image/jpeg' && g.cab('x-content-type-options') === 'nosniff', 'Content-Type correcto y nosniff')
    t.ok(/immutable/.test(g.cab('cache-control') || '') && /sandbox/.test(g.cab('content-security-policy') || ''), 'cache inmutable y CSP sandbox')
    t.ok(/^inline/.test(g.cab('content-disposition') || ''), 'Content-Disposition inline')
    const gp = await env.anon.raw('GET', '/api/storage/inventario-facturas/compra-1/factura.pdf')
    t.ok(gp.status === 200 && gp.cab('content-type') === 'application/pdf', 'PDF con application/pdf')
    t.estado(await env.anon.raw('GET', '/api/storage/inventario-fotos/no/existe.png'), 404, 'archivo inexistente -> 404')
    t.estado(await env.anon.raw('GET', '/api/storage/inventario-fotos/'), 404, 'sin ruta -> 404 (no hay listado)')
    t.estado(await env.anon.raw('GET', '/api/storage/inventario-fotos'), 404, 'bucket sin ruta -> 404')
    t.estado(await env.anon.raw('GET', '/api/storage/otro-bucket/x.png'), 404, 'bucket inexistente -> 404')
    for (const mala of ['..%2F..%2Fconfig.php', '%2e%2e%2fconfig.php', 'eq-1%2F..%2F..%2Fx.png', '..%5Cx.png']) {
      const r = await env.anon.raw('GET', `/api/storage/inventario-fotos/${mala}`)
      t.ok(r.status === 400 || r.status === 404, `lectura con ruta maliciosa ${mala} -> ${r.status}`)
    }
    t.estado(await env.anon.raw('GET', '/api/storage/inventario-fotos/eq-1/admin-foto.php'), 415, 'extensión no permitida al leer -> 415')

    t.grupo('NUNCA sobrescribe')
    const dup = await sub('admin', 'inventario-fotos', 'eq-1/admin-foto.png', Buffer.concat([PNG, Buffer.from('otro')]), 'foto.png', 'image/png')
    t.estado(dup, 409, 'subir a una ruta existente -> 409')
    t.ok(/no se sobrescribe/.test(dup.json.message), 'mensaje en español')
    t.ok(Buffer.compare(fs.readFileSync(guardado('inventario-fotos', 'eq-1/admin-foto.png')), PNG) === 0, 'el archivo original no cambió')
    const [a, b] = await Promise.all([sub('admin', 'inventario-fotos', 'carrera/x.png', PNG), sub('capturista', 'inventario-fotos', 'carrera/x.png', PNG)])
    t.ok([a.status, b.status].sort().join() === '201,409', 'dos subidas simultáneas a la misma ruta: una gana (201), la otra 409')
    t.estado(await env.api('admin').raw('PUT', '/api/storage/inventario-fotos/eq-1/admin-foto.png'), 405, 'PUT -> 405')
    t.estado(await env.api('admin').raw('DELETE', '/api/storage/inventario-fotos/eq-1/admin-foto.png'), 405, 'DELETE -> 405')
    t.ok(fs.existsSync(guardado('inventario-fotos', 'eq-1/admin-foto.png')), 'y el archivo sigue en disco')

    t.grupo('permisos de subida por rol')
    t.estado(await env.anon.upload('inventario-fotos', 'p/x.png', PNG, 'x.png', 'image/png'), 401, 'anon NO sube')
    for (const rol of ['solicitante', 'finanzas', 'tesoreria', 'talento']) t.estado(await sub(rol, 'inventario-fotos', `p/${rol}.png`, PNG), 403, `${rol} NO sube (403)`)
    t.ok(!fs.existsSync(guardado('inventario-fotos', 'p/solicitante.png')), 'no quedó nada en disco')
    t.estado(await sub('admin', 'bucket-inventado', 'x.png', PNG), 404, 'bucket inexistente -> 404')
    t.estado(await sub('admin', '..', 'x.png', PNG), 404, 'bucket «..» -> 404')

    t.grupo('rutas maliciosas al subir')
    const rutas = ['../x.png', 'a/../../x.png', '/abs.png', 'a\\b.png', '.oculto.png', 'a//b.png', 'a/./b.png', 'a/b/c/d/e/f/g/x.png', `${'x'.repeat(130)}.png`, 'con espacio.png', 'ñandú.png', 'a/b/', '', 'x.png/', '..', 'a/..', 'a/%2e%2e/x.png', 'con\u0000nulo.png', 'a:b.png', 'C:/x.png', 'a\nb.png']
    for (const ruta of rutas) {
      const r = await sub('admin', 'inventario-fotos', ruta, PNG, 'x.png', 'image/png')
      t.ok(r.status === 400, `ruta «${ruta.replace(/\u0000/g, '\\0').replace(/\n/g, '\\n').slice(0, 30)}» -> 400 (HTTP ${r.status})`)
    }
    t.estado(await env.api('admin').raw('POST', '/api/storage/inventario-fotos', { form: (() => { const f = new FormData(); f.append('file', new Blob([PNG]), 'x.png'); return f })() }), 400, 'sin campo path -> 400')
    t.estado(await env.api('admin').raw('POST', '/api/storage/inventario-fotos', { form: (() => { const f = new FormData(); f.append('path', 'x/y.png'); return f })() }), 400, 'sin campo file -> 400')
    t.estado(await env.api('admin').raw('POST', '/api/storage/inventario-fotos', { json: { path: 'x/y.png' } }), 400, 'cuerpo JSON en lugar de multipart -> 400')
    // nada raro quedó fuera de las carpetas de los buckets
    const raiz = env.cfg.storage.ruta
    const fuera = []
    const recorre = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) recorre(p); else fuera.push(path.relative(raiz, p)) } }
    recorre(raiz)
    t.ok(fuera.every((f) => f === '.htaccess' || /^inventario-(fotos|facturas|responsivas)[\\/]/.test(f)), 'ningún archivo se escribió fuera de las carpetas de los buckets: ' + fuera.filter((f) => !/^inventario-/.test(f)).join(','))

    t.grupo('tipos MIME y extensiones')
    t.estado(await sub('admin', 'inventario-fotos', 'm/script.php', Buffer.from('<?php echo 1;'), 'script.php', 'application/x-php'), 415, '.php -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/img.png.php', PNG, 'img.png.php', 'image/png'), 415, '.png.php (doble extensión) -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/img.php.png', Buffer.from('<?php system($_GET[0]); ?>'), 'img.php.png', 'image/png'), 415, 'código PHP con extensión .png -> 415 (se mira el contenido, no la extensión)')
    t.estado(await sub('admin', 'inventario-fotos', 'm/pagina.html', Buffer.from('<script>alert(1)</script>'), 'pagina.html', 'text/html'), 415, '.html -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/vector.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'vector.svg', 'image/svg+xml'), 415, '.svg (puede llevar scripts) -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/sin_extension', PNG, 'x', 'image/png'), 415, 'sin extensión -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/prog.exe', Buffer.from('MZ\x90\0'), 'prog.exe', 'application/octet-stream'), 415, '.exe -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/texto.png', Buffer.from('Hola, esto no es una imagen'), 'texto.png', 'image/png'), 415, 'texto plano con extensión .png -> 415')
    t.estado(await sub('admin', 'inventario-fotos', 'm/gif-como-png.png', GIF, 'x.png', 'image/png'), 415, 'GIF con extensión .png (no coincide) -> 415')
    t.estado(await sub('admin', 'inventario-facturas', 'm/png-como-pdf.pdf', PNG, 'x.pdf', 'application/pdf'), 415, 'PNG con extensión .pdf -> 415')
    t.estado(await sub('admin', 'inventario-facturas', 'm/falso.pdf', Buffer.from('MZ ejecutable'), 'x.pdf', 'application/pdf'), 415, 'binario con extensión .pdf -> 415')
    t.ok(!fs.existsSync(path.join(env.cfg.storage.ruta, 'inventario-fotos', 'm')), 'ninguno de los rechazados dejó archivos')
    // el tipo declarado por el cliente se ignora: se decide por el contenido
    t.estado(await sub('admin', 'inventario-fotos', 'tipo/ok.png', PNG, 'x.png', 'application/x-evil'), 201, 'el Content-Type que declara el cliente se ignora (PNG real con tipo falso se acepta por su contenido)')

    t.grupo('tamaño')
    const grande = Buffer.concat([PNG, crypto.randomBytes(1048576)])
    t.estado(await sub('admin', 'inventario-fotos', 'g/grande.png', grande, 'x.png', 'image/png'), 413, 'más de storage.max_bytes (1 MB en pruebas) -> 413')
    t.ok(!fs.existsSync(guardado('inventario-fotos', 'g/grande.png')), 'y no se guardó')
    const casi = Buffer.concat([PNG, crypto.randomBytes(1048576 - PNG.length - 10)])
    t.estado(await sub('admin', 'inventario-fotos', 'g/casi.png', casi, 'x.png', 'image/png'), 201, 'justo por debajo del límite se acepta')
    t.estado(await sub('admin', 'inventario-fotos', 'g/vacio.png', Buffer.alloc(0), 'x.png', 'image/png'), 400, 'archivo vacío -> 400')
    t.ok(Buffer.compare((await env.anon.raw('GET', '/api/storage/inventario-fotos/g/casi.png')).buf, casi) === 0, 'archivo de ~1 MB: ida y vuelta idéntica (hash)')
  } finally {
    await env.detener()
  }

  // ---- subida que excede los límites de PHP (post_max_size / upload_max_filesize): 413 claro, no un 400 confuso
  t.grupo('límites de PHP: 413 con mensaje claro')
  const env2 = await crearEntorno('sto2', { phpDirectivas: ['post_max_size=1M', 'upload_max_filesize=100K'] })
  try {
    const sub2 = (rol, ruta, bytes) => env2.api(rol).upload('inventario-fotos', ruta, bytes, path.basename(ruta), 'image/png')
    const pequena = Buffer.concat([PNG, crypto.randomBytes(50 * 1024)])
    t.estado(await sub2('admin', 'lim/ok.png', pequena), 201, 'archivo dentro de los límites de PHP: 201')
    const medio = Buffer.concat([PNG, crypto.randomBytes(200 * 1024)])
    const r1 = await sub2('admin', 'lim/medio.png', medio)
    t.estado(r1, 413, 'supera upload_max_filesize (100K) -> 413')
    t.ok(/demasiado grande/.test(r1.json?.message || '') && /KB|MB/.test(r1.json?.message || '') && /upload_max_filesize/.test(r1.json?.details || ''), 'mensaje en español con el límite y la directiva: ' + r1.json?.message)
    const enorme = Buffer.concat([PNG, crypto.randomBytes(1300 * 1024)])
    const r2 = await sub2('admin', 'lim/enorme.png', enorme)
    t.estado(r2, 413, 'supera post_max_size (1M): PHP descarta el cuerpo y aun así -> 413')
    t.ok(/demasiado grande/.test(r2.json?.message || '') && /1 MB/.test(r2.json?.message || '') && /post_max_size/.test(r2.json?.details || ''), 'mensaje en español con el límite: ' + r2.json?.message)
    t.ok(r2.json && 'code' in r2.json && 'hint' in r2.json, 'formato de error {message, code, details, hint}')
    t.ok(!fs.existsSync(path.join(env2.cfg.storage.ruta, 'inventario-fotos', 'lim', 'medio.png')) && !fs.existsSync(path.join(env2.cfg.storage.ruta, 'inventario-fotos', 'lim', 'enorme.png')), 'no se guardó ninguno de los dos')
    t.estado(await sub2('solicitante', 'lim/x.png', enorme), 403, 'el rol sin permiso recibe 403 (no 413) aunque el archivo sea enorme')
    t.estado(await env2.anon.upload('inventario-fotos', 'lim/y.png', enorme, 'y.png', 'image/png'), 401, 'anon recibe 401 (no 413)')
    t.estado(await env2.api('admin').raw('POST', '/api/storage/inventario-fotos', { json: { path: 'x/y.png' } }), 400, 'cuerpo que NO es multipart sigue dando 400')
    t.estado(await sub2('admin', 'lim/otra.png', pequena), 201, 'tras los rechazos el servidor sigue atendiendo normalmente')
  } finally {
    await env2.detener()
  }
  return t.resumen()
}
