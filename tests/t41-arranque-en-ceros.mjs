// Arranque en ceros (dga:copiar-directorio): una base nueva recibe de la anterior las personas, las cuentas, las sucursales (con su árbol, puntos y bajas)
// y los ajustes, SIN el inventario ni su historial. La base anterior no cambia. Se niega a escribir sobre una base que ya tiene datos.
// Datos 100 % ficticios (@ejemplo.mx).
import fs from 'node:fs'
import path from 'node:path'
import { crearEntorno, mysql } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

export async function correr() {
  const t = new Pruebas('t41-arranque-en-ceros')
  const env = await crearEntorno('t41', { bootstrapExtra: null })
  const nueva = `${env.db}_nueva`
  try {
    const adm = env.api('admin')
    const enNueva = (sql) => mysql(sql, { db: nueva })
    const cuenta = (ejecutar, tabla) => Number(ejecutar(`SELECT COUNT(*) c FROM ${tabla}`)[0].c)
    // el entorno de pruebas fija la base con un archivo de configuración propio: la base nueva necesita el suyo (como en t01)
    const cfgNueva = path.join(env.tmp, 'cfg-nueva.php')
    fs.writeFileSync(cfgNueva, `<?php\nreturn ['db' => ['host' => ${JSON.stringify(env.cfg.db.host)}, 'port' => ${env.cfg.db.port}, 'name' => '${nueva}', 'user' => ${JSON.stringify(env.cfg.db.user)}, 'pass' => ${JSON.stringify(env.cfg.db.pass)}]];\n`)
    const correr1 = (args) => env.artisan(args, { env: { DB_DATABASE: nueva, DGA_CONFIG_OVERRIDE: cfgNueva } })

    // ---- la base «anterior», con directorio y con inventario de prueba
    env.sql("INSERT INTO cmp_participantes (id, nombre, correo, puesto, roles, activo) VALUES ('p-ana', 'Ana Prueba', 'ana@ejemplo.mx', 'Analista', '[\"solicitante\"]', 1), ('p-off', 'Baja Prueba', 'baja@ejemplo.mx', 'Auxiliar', '[]', 0)")
    env.sql("UPDATE profiles SET participante_id = 'p-ana' WHERE role = 'solicitante'")
    env.sql("UPDATE cmp_config SET valor = '[\"ejemplo.mx\"]' WHERE clave = 'correo_dominios_permitidos'")
    await adm.post('inv_ubicaciones', { id: 'suc-gdl', nombre: 'Sucursal Ejemplo Occidente', tipo: 'sucursal', activo: true, orden: 0, lat: 20.67, lng: -103.35 })
    await adm.post('inv_ubicaciones', { id: 'bod-gdl', nombre: 'Bodega', tipo: 'bodega', padre_id: 'suc-gdl', activo: true, orden: 0 })
    const semilla = env.sql("SELECT id FROM inv_ubicaciones WHERE padre_id IS NULL AND id NOT LIKE 'suc-%' ORDER BY id LIMIT 1")[0].id
    env.sql(`UPDATE inv_ubicaciones SET activo = 0, motivo_baja = 'Cierre de ejemplo' WHERE id = '${semilla}'`)
    t.estado(await adm.post('inv_equipos', [{ id: 'eq-demo', familia_id: 'fam-herramienta', modelo: 'Taladro de ejemplo', numero_serie: 'DEMO-1', estado: 'disponible', ubicacion_id: 'bod-gdl' }]), 201, 'la base anterior tiene inventario de ejemplo')
    const antes = { equipos: cuenta(env.sql, 'inv_equipos'), personas: cuenta(env.sql, 'cmp_participantes'), cuentas: cuenta(env.sql, 'profiles'), sitios: cuenta(env.sql, 'inv_ubicaciones'), bitacora: cuenta(env.sql, 'inv_bitacora') }

    t.grupo('base nueva: migrar y copiar el directorio')
    mysql(`DROP DATABASE IF EXISTS \`${nueva}\`; CREATE DATABASE \`${nueva}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    const m = correr1(['migrate', '--force'])
    t.ok(m.status === 0, 'la base nueva se migra')
    t.ok(correr1(['dga:copiar-directorio', nueva]).status !== 0, 'se niega a usar como «anterior» la misma base')
    t.ok(correr1(['dga:copiar-directorio', 'base_que_no_existe']).status !== 0, 'una base que no existe se rechaza con error')
    const r = correr1(['dga:copiar-directorio', env.db])
    t.ok(r.status === 0, 'el comando termina bien' + (r.status === 0 ? '' : ': ' + r.out.slice(-400)))

    t.grupo('queda el directorio; el inventario en ceros')
    t.igual([cuenta(enNueva, 'cmp_participantes'), cuenta(enNueva, 'profiles'), cuenta(enNueva, 'inv_ubicaciones')], [antes.personas, antes.cuentas, antes.sitios], 'mismas personas, cuentas y ubicaciones')
    for (const tabla of ['inv_equipos', 'inv_materiales', 'inv_equipos_movimientos', 'inv_materiales_entradas', 'inv_auditorias', 'inv_responsivas', 'inv_solicitudes', 'inv_bitacora']) {
      t.igual(cuenta(enNueva, tabla), 0, `${tabla} en ceros`)
    }
    const suc = enNueva("SELECT lat, lng, activo FROM inv_ubicaciones WHERE id = 'suc-gdl'")[0]
    t.ok(Number(suc.lat) === 20.67 && Number(suc.lng) === -103.35, 'la sucursal nueva conserva su punto', suc)
    t.igual(enNueva("SELECT padre_id p FROM inv_ubicaciones WHERE id = 'bod-gdl'")[0].p, 'suc-gdl', 'y su bodega sigue dentro')
    t.igual(enNueva(`SELECT motivo_baja m FROM inv_ubicaciones WHERE id = '${semilla}'`)[0].m, 'Cierre de ejemplo', 'un sitio inicial dado de baja sigue de baja')
    t.igual(enNueva("SELECT participante_id p FROM profiles WHERE role = 'solicitante'")[0].p, 'p-ana', 'la cuenta sigue ligada a su persona')
    t.ok(enNueva("SELECT password_hash h FROM profiles WHERE role = 'admin'")[0].h === env.sql("SELECT password_hash h FROM profiles WHERE role = 'admin'")[0].h, 'las contraseñas siguen funcionando (mismo hash)')
    t.igual(enNueva("SELECT valor v FROM cmp_config WHERE clave = 'correo_dominios_permitidos'")[0].v, '["ejemplo.mx"]', 'conserva los dominios de correo')

    t.grupo('no se puede repetir sobre datos y la base anterior queda intacta')
    t.ok(correr1(['dga:copiar-directorio', env.db]).status !== 0, 'una segunda corrida se rechaza')
    t.igual({ equipos: cuenta(env.sql, 'inv_equipos'), personas: cuenta(env.sql, 'cmp_participantes'), cuentas: cuenta(env.sql, 'profiles'), sitios: cuenta(env.sql, 'inv_ubicaciones'), bitacora: cuenta(env.sql, 'inv_bitacora') }, antes, 'la base anterior no cambió')
  } finally {
    try { mysql(`DROP DATABASE IF EXISTS \`${nueva}\``) } catch { /* ya no está */ }
    await env.detener()
  }
  return t.resumen()
}
