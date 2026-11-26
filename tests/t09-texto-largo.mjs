// Columnas de URL/archivo en MEDIUMTEXT (m102): auditoría del esquema, ida y vuelta de 600,000 caracteres, prueba negativa
// (con TEXT falla) y tamaños de cuerpo (max_cuerpo general de 2 MB vs el propio de cmp_crear_requisicion).
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, sq } from './fixtures/compras-lib.mjs'

const COLUMNAS_URL = [
  ['cmp_partidas', 'imagen_url'], ['cmp_compras', 'ticket_url'], ['cmp_cotizaciones', 'archivo_url'], ['cmp_dinero', 'archivo_url'],
  ['inv_equipos', 'foto_url'], ['inv_equipos', 'factura_url'], ['inv_equipos', 'responsiva_url'], ['inv_auditoria_items', 'foto_url'],
  ['inv_materiales_entradas', 'factura_url'], ['inv_materiales_salidas', 'evidencia_url'], ['inv_responsivas', 'foto_url'], ['inv_responsivas', 'documento_url'],
]

/** Data URL de imagen con EXACTAMENTE `n` caracteres. */
const dataUrl = (n, c = 'A') => 'data:image/jpeg;base64,' + c.repeat(n - 'data:image/jpeg;base64,'.length)

export async function correr() {
  const t = new Pruebas('texto-largo')
  const env = await entorno('t09')
  try {
    const admin = env.api('admin')
    const fam = env.sql('SELECT id FROM inv_familias ORDER BY id LIMIT 1')[0].id

    t.grupo('auditoría del esquema: toda columna de URL/archivo es MEDIUMTEXT')
    const cols = env.sql("SELECT table_name t, column_name c, data_type dt, character_maximum_length l FROM information_schema.columns WHERE table_schema = DATABASE() AND (column_name LIKE '%\\_url' OR column_name REGEXP 'foto|imagen|archivo|ticket|documento|evidencia|comprobante|adjunto') ORDER BY 1, 2")
    t.ok(cols.length >= COLUMNAS_URL.length, `se encontraron ${cols.length} columnas candidatas`)
    const noMedium = cols.filter((c) => c.dt !== 'mediumtext')
    t.ok(noMedium.length === 0, 'ninguna columna de URL/archivo es TEXT/VARCHAR: ' + noMedium.map((c) => `${c.t}.${c.c}(${c.dt})`).join(', '))
    for (const [tabla, col] of COLUMNAS_URL) {
      const f = cols.find((c) => c.t === tabla && c.c === col)
      t.ok(f?.dt === 'mediumtext' && Number(f.l) === 16777215, `${tabla}.${col} es MEDIUMTEXT (16 MB)`)
    }
    // todas las TEXT que quedan son notas/comentarios/descripciones de texto libre (ninguna guarda archivos)
    const texts = env.sql("SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = DATABASE() AND data_type = 'text'").map((r) => `${r.t}.${r.c}`)
    t.ok(texts.every((n) => /(notas|comentario|descripcion|motivo|detalle|alcance|resolucion|nota_reconteo|condiciones|justificacion|direccion|error|excepcion_cotizaciones|justificacion_diferencia|motivo_baja)$/.test(n)), 'las columnas TEXT restantes son texto libre corto: ' + texts.filter((n) => !/(notas|comentario|descripcion|motivo|detalle|alcance|resolucion|nota_reconteo|condiciones|justificacion|direccion|error|excepcion_cotizaciones|justificacion_diferencia|motivo_baja)$/.test(n)).join(','))

    t.grupo('ida y vuelta de 600,000 caracteres por la API REST')
    const grande = (c) => dataUrl(600000, c)
    const eq = await admin.post('inv_equipos', { id: 'eq-big', familia_id: fam, foto_url: grande('F'), factura_url: grande('G'), responsiva_url: grande('R') })
    t.estado(eq, 201, 'alta de equipo con 3 columnas de 600,000 caracteres (1.8 MB de cuerpo)')
    const eqL = await admin.get('inv_equipos', 'id=eq.eq-big&select=foto_url,factura_url,responsiva_url')
    t.ok(eqL.json?.[0]?.foto_url === grande('F') && eqL.json[0].factura_url === grande('G') && eqL.json[0].responsiva_url === grande('R'), 'GET devuelve las 3 cadenas idénticas (sin truncar)')
    t.igual(env.sql("SELECT CHAR_LENGTH(foto_url) a, CHAR_LENGTH(factura_url) b, CHAR_LENGTH(responsiva_url) c FROM inv_equipos WHERE id = 'eq-big'")[0], { a: '600000', b: '600000', c: '600000' }, 'en la BD quedaron completas (600,000)')
    t.estado(await admin.patch('inv_equipos', 'id=eq.eq-big', { foto_url: grande('H') }), 200, 'PATCH con 600,000 caracteres')
    t.ok((await admin.get('inv_equipos', 'id=eq.eq-big&select=foto_url')).json[0].foto_url === grande('H'), 'y se lee igual')
    const rs = await admin.post('inv_responsivas', { id: 'rs-big', equipo_id: 'eq-big', folio: 'RESP-BIG', foto_url: grande('P'), documento_url: grande('D') })
    t.estado(rs, 201, 'responsiva con foto y documento de 600,000 caracteres')
    const rsL = await admin.get('inv_responsivas', 'id=eq.rs-big&select=foto_url,documento_url')
    t.ok(rsL.json?.[0]?.foto_url === grande('P') && rsL.json[0].documento_url === grande('D'), 'responsiva: ida y vuelta idéntica')
    const bit = env.sql("SELECT accion, LENGTH(antes) la, LENGTH(despues) ld, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.foto_url')) f FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id = 'eq-big' ORDER BY id")
    t.ok(bit.length >= 2, 'la bitácora registró el alta y el cambio del equipo con imágenes grandes')
    t.ok(bit.every((b) => Number(b.ld) < 5000 && (b.la === null || Number(b.la) < 5000)), 'pero NO copió las imágenes a la bitácora (cada fila de bitácora < 5 KB, no ~1.8 MB)')
    t.igual(bit[0].f, '[archivo en línea omitido de la bitácora: image/jpeg, 600000 caracteres]', 'y deja constancia del tipo y tamaño')

    t.grupo('ida y vuelta por la RPC pública del formulario de compras (cmp_partidas.imagen_url)')
    participantes(env, [{ id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', roles: ['solicitante'] }, { id: 'p-mau', nombre: 'Mauricio', correo: 'mau@ejemplo.mx', roles: ['comprador'] }])
    const partida = (i, foto) => ({ categoriaId: 'cat-limpieza', producto: `Producto ${i}`, cantidad: 1, imagenUrl: foto })
    const f395 = dataUrl(395000, 'Q')
    const cr = await env.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], partidas: [partida(1, f395)] } })
    t.estado(cr, 200, 'requisición con una foto de 395,000 caracteres')
    const img = env.sql(`SELECT imagen_url FROM cmp_partidas WHERE folio = ${sq(cr.json?.folio)}`)[0]?.imagen_url
    t.ok(img === f395, 'cmp_partidas.imagen_url guardó los 395,000 caracteres completos (con TEXT se perdía o fallaba)')
    // 3 fotos de 395,000 caracteres: ~1.2 MB de cuerpo, dentro del límite de la regla de negocio (1.5 MB, igual que en Postgres)
    const tres = await env.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], partidas: [1, 2, 3].map((i) => partida(i, dataUrl(395000, String.fromCharCode(64 + i)))) } })
    t.estado(tres, 200, '3 partidas con foto de 395,000 caracteres (~1.2 MB de cuerpo) se aceptan')
    t.igual(env.sql(`SELECT COUNT(*) c, MIN(CHAR_LENGTH(imagen_url)) mn FROM cmp_partidas WHERE folio = ${sq(tres.json?.folio)}`)[0], { c: '3', mn: '395000' }, 'las 3 imágenes quedaron completas')

    t.grupo('tamaños de cuerpo: max_cuerpo (2 MB) vs la regla de negocio de cmp_crear_requisicion (1.5 MB)')
    const grandeTxt = (mb) => 'x'.repeat(Math.round(mb * 1048576))
    // el límite HTTP (2 MB) es MAYOR que el de negocio (1.5 MB): una requisición de ~2 MB llega a la regla y recibe SU mensaje en español, no un 413 genérico
    const cinco = await env.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], partidas: [1, 2, 3, 4, 5].map((i) => partida(i, dataUrl(395000, 'Q'))) } })
    t.ok(cinco.status === 400 && cinco.json?.message === 'La solicitud es demasiado grande.', 'cuerpo de ~2 MB (5 fotos): regla de negocio «La solicitud es demasiado grande.» (400), igual que Postgres [HTTP ' + cinco.status + ']')
    t.estado(await env.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], notas: grandeTxt(3), partidas: [partida(1, '')] } }), 413, 'más de 2 MB en cmp_crear_requisicion -> 413 (límite HTTP)')
    t.estado(await env.anon.rpc('cmp_formulario_publico', { relleno: grandeTxt(3) }), 413, 'otra RPC pública con 3 MB -> 413')
    t.estado(await admin.rpc('cmp_cambiar_estado', { p_folio: 'x', p_a: 'y', p_comentario: grandeTxt(3) }), 413, 'una RPC con sesión con 3 MB -> 413')
    t.estado(await admin.post('inv_proveedores', { id: 'pv-big', nombre: 'X', notas: grandeTxt(3) }), 413, 'REST con 3 MB -> 413')
    const r413 = await admin.post('inv_proveedores', { id: 'pv-big', nombre: 'X', notas: grandeTxt(3) })
    t.ok(r413.json?.code === 'PGRST413' && /demasiado grande/.test(r413.json?.message || ''), 'mensaje claro en español')
    t.estado(await admin.post('inv_proveedores', { id: 'pv-ok', nombre: 'X', notas: 'y'.repeat(60000) }), 201, 'REST con 60,000 caracteres de notas (cabe en TEXT) sigue bien')
    // el cuerpo más grande que envía hoy el front a la API (fuera de las fotos de requisición): conteo público ≤ 600,000 caracteres de foto
    t.ok(2097152 > 600000 * 1.2 && 2097152 > 1500000, 'el límite de 2 MB cubre la foto del conteo público (600,000) y la regla de 1.5 MB de requisiciones')

    t.grupo('prueba negativa: con la columna en TEXT el viaje de ida y vuelta FALLA (la prueba detecta el problema)')
    env.sql('UPDATE inv_equipos SET foto_url = NULL')   // (con datos de 600,000 caracteres MySQL no deja reducir la columna)
    env.sql('UPDATE cmp_partidas SET imagen_url = NULL')
    env.sql('ALTER TABLE inv_equipos MODIFY foto_url TEXT NULL DEFAULT NULL')
    env.sql('ALTER TABLE cmp_partidas MODIFY imagen_url TEXT NULL DEFAULT NULL')
    const mal = await admin.patch('inv_equipos', 'id=eq.eq-big', { foto_url: grande('Z') })
    t.ok(mal.status >= 400, `con foto_url TEXT, guardar 600,000 caracteres falla (HTTP ${mal.status})`)
    const mal2 = await env.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], partidas: [partida(1, f395)] } })
    t.ok(mal2.status >= 400, `con imagen_url TEXT, la requisición con foto de 395,000 caracteres falla (HTTP ${mal2.status})`)

    t.grupo('m102 es idempotente y repara el esquema (se corre de nuevo sobre datos existentes)')
    const m102 = fs.readFileSync(path.join(RAIZ, 'database', 'sql', 'm102_texto_largo.sql'), 'utf8')
    const r1 = env.sql(m102, { ignorarError: true })
    t.ok(r1.status === 0, 'm102 a mano sobre un esquema a medias (dos columnas en TEXT): sin error')
    t.igual(env.sql("SELECT data_type d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'inv_equipos' AND column_name = 'foto_url'")[0].d, 'mediumtext', 'inv_equipos.foto_url vuelve a MEDIUMTEXT')
    const r2 = env.sql(m102, { ignorarError: true })
    t.ok(r2.status === 0, 'y una segunda vez (ya aplicada) tampoco falla')
    t.ok((await admin.get('inv_equipos', 'id=eq.eq-big&select=factura_url')).json[0].factura_url === grande('G'), 'los datos que había (factura_url) siguen intactos tras re-aplicar')
    t.estado(await admin.patch('inv_equipos', 'id=eq.eq-big', { foto_url: grande('Z') }), 200, 'con el esquema reparado, el viaje de 600,000 caracteres vuelve a funcionar')
  } finally {
    await env.detener()
  }

  return t.resumen()
}
