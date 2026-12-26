// Migraciones (php artisan migrate): orden, registro en `migrations`, idempotencia, --pretend, triggers opcionales (DGA_TRIGGERS_INSTALAR /
// falta de permiso simulada), dga:triggers, migración nueva/mala y el instalador SQL de phpMyAdmin (dga:generar-instalador).
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { crearEntorno, RAIZ, mysql, MYSQL, MY } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const MIGRACIONES = ['m001_esquema', 'm002_auth_y_soporte', 'm003_semillas', 'm004_triggers', 'm005_limite_tasa', 'm101_inventario_auditoria_foto', 'm102_texto_largo', 'm201_compras_triggers', 'm202_compras_proveedores', 'm203_compras_proveedores_triggers', 'm204_compras_compra_menor', 'm205_compras_tres_cotizaciones',
  // Fase 1 «solo inventario»: árbol de ubicaciones, responsable ligado al Directorio y cargos por pérdida con estado de cobro (los archivos se ordenan por fecha: van después de m205)
  'm103_inv_ubicaciones_arbol', 'm104_inv_responsable_directorio', 'm105_inv_cargos_perdida_cobro', 'm106_inv_tipo_articulo']
const NOMBRES_LARAVEL = MIGRACIONES.map((m, i) => `2026_10_01_${String(i + 1).padStart(6, '0')}_${m}`)
/** Nombres de las migraciones que `migrate` reporta como hechas, en orden. */
const aplicadasEnSalida = (out) => [...out.matchAll(/(\d{4}_\d{2}_\d{2}_\d{6}_m\d{3}_[a-z0-9_]+)\s+\.+\s+\S+\s+DONE/g)].map((m) => m[1])

/** Repite la lectura hasta que dos seguidas den lo mismo (tope 6): protege de las salidas truncadas del cliente mysql en Windows. */
function estable(leer) {
  let previo = JSON.stringify(leer())
  for (let i = 0; i < 6; i++) {
    const actual = JSON.stringify(leer())
    if (actual === previo) return JSON.parse(actual)
    previo = actual
  }
  return JSON.parse(previo)
}

export async function correr() {
  const t = new Pruebas('migraciones')

  // ---- 1) BD fresca: aplica todo en orden
  t.grupo('aplicación completa en BD fresca')
  const env = await crearEntorno('mig', { usuarios: false, servidor: false, migrar: false })
  try {
    const dry = env.migrar(['--dry-run'])
    t.ok(dry.status === 0 && /Running migrations/.test(dry.out), '--pretend (el dry-run de siempre) termina bien y lista lo pendiente')
    t.ok(NOMBRES_LARAVEL.every((m) => dry.out.includes(m)), '--pretend lista TODAS las migraciones pendientes (fase A y m1xx/m2xx)')
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> 'migrations'")[0].c, '0', '--pretend no crea tablas (salvo la de control `migrations`, que Laravel prepara)')

    const r1 = env.migrar()
    t.ok(r1.status === 0, 'artisan migrate termina con código 0')
    t.ok(/m001_esquema\s+\.+\s+\S+\s+DONE/.test(r1.out) && /m004_triggers\s+\.+\s+\S+\s+DONE/.test(r1.out), 'aplica m001..m004 en orden')
    t.igual(aplicadasEnSalida(r1.out), NOMBRES_LARAVEL, 'las 16 migraciones se aplican en orden (fase A, m1xx, m2xx y, al final, m103, m104, m105 y m106)')
    const reg = env.sql('SELECT migration, batch FROM migrations ORDER BY id')
    t.igual(reg.map((r) => r.migration), NOMBRES_LARAVEL, 'registro en `migrations` (tabla de control de Laravel): las 16 (fase A m001..m005 + m101, m102, m201, m202, m203, m204, m205 + m103, m104, m105, m106)')
    t.ok(reg.every((r) => r.batch === '1'), 'todas en el lote (batch) 1')

    const tablas = env.sql("SELECT table_name n, engine e, table_collation c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'")
    t.igual(tablas.length, 42, '42 tablas (37 de negocio [36 + cmp_proveedores, m202] + auth_intentos + auth_revocados + auth_limite_tasa + inv_intentos_borrado_log + migrations)')
    t.ok(tablas.filter((x) => x.e === 'InnoDB').length === 41 && tablas.find((x) => x.n === 'inv_intentos_borrado_log').e === 'MyISAM', 'todas InnoDB salvo el log de intentos (MyISAM a propósito)')
    t.ok(tablas.every((x) => /^utf8mb4_/.test(x.c)), 'todas utf8mb4')
    t.ok(!tablas.some((x) => x.n === 'users' || x.n === 'schema_migraciones'), 'no existe la tabla `users` (las cuentas son profiles) ni la antigua schema_migraciones')
    t.igual(env.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '50', '50 triggers (36 BEFORE DELETE + 4 BEFORE UPDATE de tablas append-only [m004] + 9 de reglas de Compras [m201] + 1 BEFORE DELETE de cmp_proveedores [m203])')
    t.igual(env.sql("SELECT trigger_name n FROM information_schema.triggers WHERE trigger_schema = DATABASE() AND trigger_name LIKE 'trg\\_cmp\\_%\\_b%' AND action_timing = 'BEFORE' AND event_manipulation IN ('INSERT', 'UPDATE') ORDER BY 1").map((r) => r.n).sort(), ['trg_cmp_aprobaciones_bi', 'trg_cmp_cotizacion_items_bi', 'trg_cmp_cotizacion_items_bu', 'trg_cmp_cotizaciones_bi', 'trg_cmp_cotizaciones_bu', 'trg_cmp_partidas_bi', 'trg_cmp_partidas_bu', 'trg_cmp_requisiciones_bu', 'trg_cmp_tokens_bu'], 'los 9 triggers de m201 por nombre')
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name LIKE '%\\_url' AND data_type <> 'mediumtext'")[0].c, '0', 'm102: todas las columnas *_url son MEDIUMTEXT')

    // m202: catálogo de proveedores y rol cuentas_por_pagar
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'cmp_proveedores' AND index_name = 'cmp_proveedores_rfc_uq' AND non_unique = 0")[0].c, '1', 'm202: cmp_proveedores tiene el índice único del RFC')
    t.igual(env.sql("SELECT referenced_table_name r FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND table_name = 'cmp_requisiciones' AND column_name = 'proveedor_id' AND referenced_table_name IS NOT NULL")[0]?.r, 'cmp_proveedores', 'm202: cmp_requisiciones.proveedor_id es llave foránea de cmp_proveedores')
    const checks = Object.fromEntries(env.sql('SELECT constraint_name n, check_clause cl FROM information_schema.check_constraints WHERE constraint_schema = DATABASE()').map((c) => [c.n, c.cl]))
    t.ok(/tarjeta/.test(checks.cmp_requisiciones_forma_pago_check) && /pago_tarjeta/.test(checks.cmp_dinero_tipo_check) && /cuentas_por_pagar/.test(checks.profiles_role_check) && /cuentas_por_pagar/.test(checks.cmp_participantes_roles_ck), 'm202: los CHECK aceptan tarjeta, pago_tarjeta y el rol cuentas_por_pagar (profiles y participantes)')

    t.igual(env.sql("SELECT column_type ty FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_dinero' AND column_name = 'referencia'")[0]?.ty, 'varchar(100)', 'm202: cmp_dinero.referencia VARCHAR(100) (folio de la transferencia / últimos 4 dígitos de la tarjeta)')

    // m204 / m205: compra menor (es_registro) y excepción de cotizaciones (tres cotizaciones)
    t.igual(env.sql("SELECT column_name n FROM information_schema.columns WHERE table_schema = DATABASE() AND ((table_name = 'cmp_cotizaciones' AND column_name = 'es_registro') OR (table_name = 'cmp_requisiciones' AND column_name IN ('excepcion_tipo', 'excepcion_instruida_por'))) ORDER BY 1").map((r) => r.n), ['es_registro', 'excepcion_instruida_por', 'excepcion_tipo'], 'm204/m205: existen es_registro, excepcion_tipo y excepcion_instruida_por')
    t.ok(['cmp_requisiciones_excepcion_tipo_check', 'cmp_requisiciones_excepcion_instruida_check', 'cmp_requisiciones_excepcion_coherencia_check'].every((c) => checks[c]), 'm205: los 3 CHECK de la excepción (tipo, quién instruye y coherencia entre ambos)')

    // Semillas portadas
    const n = (tabla) => env.sql(`SELECT COUNT(*) c FROM ${tabla}`)[0].c
    t.igual([n('inv_ubicaciones'), n('inv_familias'), n('cmp_categorias'), n('cmp_catalogo'), n('cmp_config'), n('cmp_emisor_control')], ['29', '18', '8', '118', '20', '1'], 'semillas: 29 ubicaciones, 18 familias, 8 categorías, 118 productos, 20 claves de config (17 + umbral_sin_cotizacion de m204 + inv_responsiva_clausula e inv_dias_adeudo_alerta de m105; m205 no agrega claves), 1 control de emisor')
    t.igual(n('inv_bitacora'), '0', 'la bitácora empieza vacía (sin filas de sembrado)')
    t.igual(env.sql("SELECT valor FROM cmp_config WHERE clave = 'umbral_cotizacion_simple'")[0].valor, '1000', 'cmp_config conserva el valor JSON numérico (1000 tras m205; la semilla de m003 era 2000)')

    // ---- 2) idempotencia
    t.grupo('idempotencia')
    const r2 = env.migrar()
    t.ok(r2.status === 0 && /Nothing to migrate/.test(r2.out), 'segunda corrida: «Nothing to migrate»')
    t.igual(env.sql('SELECT COUNT(*) c FROM migrations')[0].c, '16', 'el registro sigue en 16 filas (nada se duplica)')
    const dry2 = env.migrar(['--dry-run'])
    t.ok(dry2.status === 0 && /Nothing to migrate/.test(dry2.out) && !/CREATE TABLE/.test(dry2.out), '--pretend con todo aplicado no lista nada pendiente')
    t.igual(n('cmp_catalogo'), '118', 'las semillas no se duplican')
    const est = env.migrar(['--estado'])
    t.ok(/m004_triggers\s+\.+\s+\[1\] Ran/.test(est.out) && /m201_compras_triggers\s+\.+\s+\[1\] Ran/.test(est.out) && !/Pending/.test(est.out), 'migrate:status (el --estado de siempre) lista lo aplicado (incluida m201) y no hay pendientes')

    // Re-ejecutar el SQL de esquema a mano también es inocuo (CREATE TABLE IF NOT EXISTS)
    const sqlM1 = fs.readFileSync(path.join(RAIZ, 'database', 'sql', 'm001_esquema.sql'), 'utf8')
    const rr = env.sql(sqlM1, { ignorarError: true })
    t.ok(rr.status === 0, 'm001 es re-ejecutable (IF NOT EXISTS) sin error')
    // idempotencia de las migraciones de dominio/infraestructura re-ejecutables (m005, m101, m102, m201 y m203 con DELIMITER; m202 usa ALTER y la controla la tabla `migrations`) re-ejecutadas a mano sobre una BD ya migrada
    for (const m of ['m005_limite_tasa', 'm101_inventario_auditoria_foto', 'm102_texto_largo', 'm201_compras_triggers', 'm203_compras_proveedores_triggers']) {
      const res = env.sql(fs.readFileSync(path.join(RAIZ, 'database', 'sql', m + '.sql'), 'utf8'), { ignorarError: true })
      t.ok(res.status === 0, m + ' es re-ejecutable a mano sin error' + (res.status === 0 ? '' : ': ' + res.error))
    }
    t.igual(env.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '50', 'y siguen 50 triggers (DROP TRIGGER IF EXISTS + CREATE: sin duplicados)')

    // ---- 3) migraciones nuevas (PHP) y migraciones malas. Por diseño ya no hay checksum: la tabla de control es `migrations`.
    t.grupo('migración nueva y migración con error (carpeta aparte con --path)')
    const dirTmp = path.join(env.tmp, 'migs')
    fs.mkdirSync(dirTmp)
    const clase = (cuerpo) => `<?php\nuse Illuminate\\Database\\Migrations\\Migration;\nreturn new class extends Migration {\n  public function up(): void {\n    ${cuerpo}\n  }\n  public function down(): void {}\n};\n`
    fs.writeFileSync(path.join(dirTmp, '2026_11_01_000001_m900_prueba.php'), clase("\\Illuminate\\Support\\Facades\\DB::unprepared('CREATE TABLE IF NOT EXISTS `zz_prueba` (`id` INT NOT NULL PRIMARY KEY) ENGINE=InnoDB');"))
    const r3 = env.migrar(['--realpath', `--path=${dirTmp}`])
    t.ok(r3.status === 0 && /m900_prueba\s+\.+\s+\S+\s+DONE/.test(r3.out), 'una migración nueva (m900) se aplica')
    t.igual(env.sql('SELECT migration, batch FROM migrations WHERE migration LIKE \'%m900%\'').map((r) => r.batch), ['2'], 'y queda en un lote nuevo (batch 2)')
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'zz_prueba'")[0].c, '1', 'la tabla de la migración nueva existe')
    fs.writeFileSync(path.join(dirTmp, '2026_11_01_000002_m901_mala.php'), clase("\\Illuminate\\Support\\Facades\\DB::connection()->getPdo()->exec('CREATE TABLE zz_mala (id INT; ');"))
    const r5 = env.migrar(['--realpath', `--path=${dirTmp}`])
    t.ok(r5.status === 1 && /m901_mala/.test(r5.out), 'una migración con error SQL detiene el runner con código 1')
    t.igual(env.sql("SELECT COUNT(*) c FROM migrations WHERE migration LIKE '%m901_mala'")[0].c, '0', 'y no queda registrada como aplicada')
    // las migraciones del producto no se revierten (nada se borra)
    const rb = env.artisan(['migrate:rollback', '--force', '--batch=1'])
    t.ok(rb.status !== 0 && /prohibited|no se revierten/.test(rb.out), 'migrate:rollback está prohibido (y, si no lo estuviera, down() falla con un mensaje claro: las migraciones no tienen reversa)')
    const fr = env.artisan(['migrate:fresh', '--force'])
    t.ok(fr.status !== 0 && /prohibited/.test(fr.out), 'migrate:fresh está prohibido (nunca se borran datos)')
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'cmp_catalogo'")[0].c, '1', 'tras el intento la tabla cmp_catalogo sigue ahí (nada se borra)')
    t.igual(n('cmp_catalogo'), '118', 'y sus 118 productos también')
  } finally {
    await env.detener()
  }

  // ---- 4) triggers omitidos a propósito (DGA_TRIGGERS_INSTALAR=false) y dga:triggers
  t.grupo('triggers opcionales: omitidos a propósito + dga:triggers')
  const env2 = await crearEntorno('mig2', { usuarios: false, servidor: false, migrar: false })
  try {
    const r = env2.migrar(['--sin-triggers'])
    t.ok(r.status === 0 && /omitida\s+m004_triggers\.sql/.test(r.out) && /omitida\s+m201_compras_triggers\.sql/.test(r.out) && /omitida\s+m203_compras_proveedores_triggers\.sql/.test(r.out), 'con DGA_TRIGGERS_INSTALAR=false omite m004, m201 Y m203 y termina bien')
    t.ok(env2.sql('SELECT COUNT(*) c FROM migrations')[0].c === '16' && /m102_texto_largo\s+\.+\s+\S+\s+DONE/.test(r.out) && /m005_limite_tasa\s+\.+\s+\S+\s+DONE/.test(r.out) && /m105_inv_cargos_perdida_cobro\s+\.+\s+\S+\s+DONE/.test(r.out), 'las migraciones que no son de triggers (m005, m101, m102, m103..m106) sí se aplican; las 16 quedan registradas')
    t.igual(env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '0', 'no se crea ningún trigger')
    t.igual(env2.sql('SELECT COUNT(*) c FROM cmp_catalogo')[0].c, '118', 'el resto (esquema y semillas) sí se aplicó')
    const e0 = env2.artisan(['dga:triggers', '--estado'])
    t.ok(e0.status === 0 && /m004_triggers\.sql\s+0 de 40/.test(e0.out) && /m201_compras_triggers\.sql\s+0 de\s+9/.test(e0.out) && /m203_compras_proveedores_triggers\.sql\s+0 de\s+1/.test(e0.out) && /Triggers instalados: 0 de 50/.test(e0.out), 'dga:triggers --estado: 0 de 50 instalados y dice cuáles faltan')
    t.igual(env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '0', '--estado no instala nada')
    const r2 = env2.artisan(['dga:triggers'])
    t.ok(r2.status === 0 && /instalada m004_triggers\.sql/.test(r2.out) && /instalada m201_compras_triggers\.sql/.test(r2.out) && /instalada m203_compras_proveedores_triggers\.sql/.test(r2.out) && /Triggers instalados: 50 de 50/.test(r2.out), 'dga:triggers instala m004, m201 y m203 (50 triggers)')
    t.igual(env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '50', 'ahora hay 50 triggers')
    const r3 = env2.artisan(['dga:triggers'])
    t.ok(r3.status === 0 && /Triggers instalados: 50 de 50/.test(r3.out), 'dga:triggers es idempotente (una segunda corrida no falla)')
    t.igual(env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '50', 'y siguen 50 (sin duplicados)')
    // reinstala uno borrado a mano
    env2.sql('DROP TRIGGER trg_bd_cmp_catalogo')
    t.ok(/FALTAN: trg_bd_cmp_catalogo/.test(env2.artisan(['dga:triggers', '--estado']).out), '--estado detecta un trigger borrado a mano')
    t.ok(env2.artisan(['dga:triggers']).status === 0 && env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c === '50', 'y dga:triggers lo reinstala')
    const r4 = env2.migrar()
    t.ok(r4.status === 0 && /Nothing to migrate/.test(r4.out), 'una corrida más de migrate no aplica nada')
  } finally {
    await env2.detener()
  }

  // ---- 5) servidor que NO permite triggers. El servidor de pruebas tiene SUPER (no puede dar error 1419 real), así que se
  //         simula la falla de la prueba con DGA_TEST_SIN_TRIGGERS=1; el error 1419 real queda SIN verificar (ver ARQUITECTURA.md).
  t.grupo('detección de falta de permiso para triggers (simulada)')
  const env3 = await crearEntorno('lim', { usuarios: false, servidor: false, migrar: false })
  try {
    const r = env3.artisan(['migrate', '--force'], { env: { DGA_TEST_SIN_TRIGGERS: '1' } })
    t.ok(r.status === 0, 'sin permiso para triggers `migrate` NO falla (código 0)')
    t.ok(/NO permite crear triggers/.test(r.out) && /1419/.test(r.out), 'avisa claramente que el servidor no permite triggers y por qué')
    t.ok(/php artisan dga:triggers/.test(r.out) && /Para instalarlos después/.test(r.out), 'indica cómo instalarlos después')
    t.ok(env3.sql('SELECT COUNT(*) c FROM migrations')[0].c === '16' && /m102_texto_largo\s+\.+\s+\S+\s+DONE/.test(r.out), 'omite los triggers y sigue aplicando lo que no los necesita (m102)')
    t.igual(env3.sql('SELECT COUNT(*) c FROM cmp_catalogo')[0].c, '118', 'esquema y semillas quedan aplicados')
    t.igual(env3.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '0', 'no hay triggers (la API sigue siendo la barrera)')
    const rt = env3.artisan(['dga:triggers'], { env: { DGA_TEST_SIN_TRIGGERS: '1' } })
    t.ok(rt.status === 1 && /NO permite crear triggers/.test(rt.out), 'dga:triggers sin permiso termina con código 1 y el mismo aviso')
    const r2 = env3.artisan(['dga:triggers'])
    t.ok(r2.status === 0 && /Triggers instalados: 50 de 50/.test(r2.out), 'cuando el servidor sí lo permite, dga:triggers instala los omitidos (50)')
    t.igual(env3.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '50', 'y quedan los 50 triggers')
  } finally {
    await env3.detener()
  }

  // ---- 6) instalador SQL (phpMyAdmin): dga:generar-instalador + importación vs artisan migrate
  t.grupo('instalador SQL para phpMyAdmin (dga:generar-instalador)')
  const env4 = await crearEntorno('mig4', { usuarios: false, servidor: false, migrar: false })
  const dbB = 'dga_t_mig4b'
  try {
    const salidaA = path.join(env4.tmp, 'inst-a')
    const salidaB = path.join(env4.tmp, 'inst-b')
    const g1 = env4.artisan(['dga:generar-instalador', `--salida=${salidaA}`])
    t.ok(g1.status === 0 && /install_completo\.sql/.test(g1.out) && /13 migraciones en la PARTE A, 3 en la PARTE B/.test(g1.out), 'dga:generar-instalador genera los tres archivos (13 migraciones en la PARTE A, 3 en la PARTE B)')
    const g2 = env4.artisan(['dga:generar-instalador', `--salida=${salidaB}`])
    t.ok(g2.status === 0 && ['install_completo.sql', 'install_sin_triggers.sql', 'install_solo_triggers.sql'].every((f) => fs.readFileSync(path.join(salidaA, f), 'utf8') === fs.readFileSync(path.join(salidaB, f), 'utf8')), 'es determinista: dos corridas producen archivos idénticos byte a byte')
    const comp = fs.readFileSync(path.join(salidaA, 'install_completo.sql'), 'utf8')
    t.ok(NOMBRES_LARAVEL.every((m) => comp.includes(`'${m}'`)) && /INSERT INTO `migrations`/.test(comp) && !/schema_migraciones/.test(comp), 'el instalador registra cada migración en la tabla `migrations` de Laravel')
    t.ok(!/CREATE TRIGGER/.test(fs.readFileSync(path.join(salidaA, 'install_sin_triggers.sql'), 'utf8')) && !/CREATE TABLE IF NOT EXISTS `inv_ubicaciones`/.test(fs.readFileSync(path.join(salidaA, 'install_solo_triggers.sql'), 'utf8')), 'install_sin_triggers.sql no trae triggers e install_solo_triggers.sql no trae el esquema')
    t.ok(/Para generar|GENERADO por `php artisan dga:generar-instalador`/.test(comp), 'la cabecera dice cómo se regenera')
    // los que van en database/ están al día (se regeneran con cada migración nueva)
    const enDb = (f) => fs.readFileSync(path.join(RAIZ, 'database', f), 'utf8')
    t.ok(['install_completo.sql', 'install_sin_triggers.sql', 'install_solo_triggers.sql'].every((f) => enDb(f) === fs.readFileSync(path.join(salidaA, f), 'utf8')), 'database/install_*.sql están al día respecto a las migraciones (volver a generar si cambian)')

    // A) base migrada con artisan; B) base vacía con install_completo.sql importado con el cliente mysql (sin --force)
    t.ok(env4.migrar().status === 0, 'base A: artisan migrate')
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    const imp = mysql(comp, { db: dbB, ignorarError: true })
    t.ok(imp.status === 0, 'base B: install_completo.sql se importa sin errores' + (imp.status === 0 ? '' : ': ' + imp.error.slice(0, 300)))

    const huella = (db) => {
      // El cliente mysql de Windows a veces entrega la salida TRUNCADA con código 0 (ver harness): se repite hasta que dos lecturas seguidas coincidan.
      const q = (sql) => estable(() => mysql(sql, { db }))
      return {
        columnas: q("SELECT table_name t, column_name c, ordinal_position o, column_type ty, is_nullable n, column_default d, extra e, collation_name co, generation_expression g FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name <> 'migrations' ORDER BY 1, 3"),
        indices: q("SELECT table_name t, index_name i, seq_in_index s, column_name c, non_unique u, index_type ty, collation cl, sub_part sp FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name <> 'migrations' ORDER BY 1, 2, 3"),
        restricciones: q("SELECT table_name t, constraint_name n, constraint_type ty FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name <> 'migrations' ORDER BY 1, 2, 3"),
        fk: q('SELECT table_name t, constraint_name n, column_name c, referenced_table_name rt, referenced_column_name rc FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL ORDER BY 1, 2, 3'),
        checks: q('SELECT constraint_name n, check_clause cl FROM information_schema.check_constraints WHERE constraint_schema = DATABASE() ORDER BY 1'),
        tablas: q("SELECT table_name t, engine e, table_collation c, row_format r, create_options o FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> 'migrations' ORDER BY 1"),
        triggers: q('SELECT trigger_name n, event_manipulation ev, event_object_table t, action_timing tm, sql_mode sm, MD5(action_statement) a FROM information_schema.triggers WHERE trigger_schema = DATABASE() ORDER BY 1'),
      }
    }
    // mysqldump de solo esquema (tablas, índices, restricciones, triggers; sin AUTO_INCREMENT) y de los datos sembrados
    const volcar = (db, args) => {
      const r = spawnSync(MYSQL.replace(/mysql(\.exe)?$/, 'mysqldump$1'), ['--no-defaults', '-h', MY.host, '-P', MY.port, '-u', MY.user, `-p${MY.pass}`, '--skip-comments', '--skip-dump-date', '--no-tablespaces', '--default-character-set=utf8mb4', ...args, db], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      return r.status === 0 ? r.stdout.replace(/ AUTO_INCREMENT=\d+/g, '') : `ERROR ${r.stderr}`
    }
    const esquema = (db) => estable(() => esquemaUna(db))
    const esquemaUna = (db) => volcar(db, ['--no-data', '--triggers', `--ignore-table=${db}.migrations`])
    const datos = (db) => estable(() => datosUna(db))
    const datosUna = (db) => volcar(db, ['--no-create-info', '--skip-triggers', '--skip-extended-insert', '--order-by-primary', `--ignore-table=${db}.migrations`])
    const hA = huella(env4.db)
    const hB = huella(dbB)
    for (const k of Object.keys(hA)) {
      if (JSON.stringify(hA[k]) !== JSON.stringify(hB[k])) {   // diagnóstico: primera fila distinta
        const i = hA[k].findIndex((f, n) => JSON.stringify(f) !== JSON.stringify(hB[k][n]))
        console.log(`    ${k}: A=${hA[k].length} filas, B=${hB[k].length}; primera diferencia en ${i}:\n      A ${JSON.stringify(hA[k][i])}\n      B ${JSON.stringify(hB[k][i])}`)
      }
      t.ok(JSON.stringify(hA[k]) === JSON.stringify(hB[k]), `esquema idéntico (A=artisan migrate, B=install_completo.sql): ${k}` + (JSON.stringify(hA[k]) === JSON.stringify(hB[k]) ? '' : ' — DIFIEREN'))
    }
    const eA = esquema(env4.db)
    t.ok(!eA.startsWith('ERROR') && eA === esquema(dbB), 'mysqldump --no-data idéntico (tablas, índices, restricciones y triggers) entre A y B' + (eA.startsWith('ERROR') ? ': ' + eA.slice(0, 200) : ''))
    const dA = datos(env4.db)
    t.ok(!dA.startsWith('ERROR') && dA.length > 20000 && dA === datos(dbB), 'mysqldump de los datos (semillas) idéntico entre A y B (' + Math.round(dA.length / 1024) + ' KB)')
    t.igual(mysql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()', { db: dbB })[0].c, '50', 'la base B tiene los 50 triggers')
    // la tabla de control: misma definición y mismas migraciones registradas
    const ctl = (db) => JSON.stringify(mysql("SELECT column_name c, ordinal_position o, column_type ty, is_nullable n, column_default d, extra e, collation_name co FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'migrations' ORDER BY 2", { db }))
      + JSON.stringify(mysql("SELECT engine e, table_collation c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'migrations'", { db }))
    t.ok(ctl(env4.db) === ctl(dbB), 'la tabla `migrations` creada por el instalador es idéntica a la que crea Laravel (columnas, motor, collation)')
    t.igual(mysql('SELECT migration m, batch b FROM migrations ORDER BY migration', { db: dbB }).map((r) => `${r.m}:${r.b}`), NOMBRES_LARAVEL.map((m) => `${m}:1`), 'el instalador registra las 16 migraciones con batch 1')
    // y artisan migrate sobre la base B ya no encuentra nada pendiente
    const sobreB = (args) => env4.artisan(args, { env: { DB_DATABASE: dbB, DGA_CONFIG_OVERRIDE: path.join(env4.tmp, 'cfg-b.php') } })
    fs.writeFileSync(path.join(env4.tmp, 'cfg-b.php'), `<?php\nreturn ['db' => ['host' => ${JSON.stringify(env4.cfg.db.host)}, 'port' => ${env4.cfg.db.port}, 'name' => '${dbB}', 'user' => ${JSON.stringify(env4.cfg.db.user)}, 'pass' => ${JSON.stringify(env4.cfg.db.pass)}]];\n`)
    const mB = sobreB(['migrate', '--force'])
    t.ok(mB.status === 0 && /Nothing to migrate/.test(mB.out), 'artisan migrate sobre la base instalada por phpMyAdmin dice «Nothing to migrate»')
    t.igual(sobreB(['dga:triggers', '--estado']).out.match(/Triggers instalados: (\d+ de \d+)/)?.[1], '50 de 50', 'y dga:triggers --estado confirma los 50 triggers')

    // install_sin_triggers.sql + install_solo_triggers.sql = lo mismo; e install_sin_triggers deja a migrate con 2 pendientes (los triggers)
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    const impSin = mysql(fs.readFileSync(path.join(salidaA, 'install_sin_triggers.sql'), 'utf8'), { db: dbB, ignorarError: true })
    t.ok(impSin.status === 0 && mysql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()', { db: dbB })[0].c === '0', 'install_sin_triggers.sql se importa limpio y no crea triggers')
    const mS = sobreB(['migrate', '--force'])
    t.ok(mS.status === 0 && /m004_triggers\s+\.+\s+\S+\s+DONE/.test(mS.out) && /m201_compras_triggers\s+\.+\s+\S+\s+DONE/.test(mS.out) && aplicadasEnSalida(mS.out).length === 3 && /m203_compras_proveedores_triggers\s+\.+\s+\S+\s+DONE/.test(mS.out), 'tras install_sin_triggers.sql, artisan migrate solo encuentra pendientes los 3 archivos de triggers y los instala')
    t.igual(mysql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()', { db: dbB })[0].c, '50', 'y quedan los 50 triggers')
    // install_solo_triggers.sql sobre una base ya instalada sin triggers
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    mysql(fs.readFileSync(path.join(salidaA, 'install_sin_triggers.sql'), 'utf8'), { db: dbB })
    const impSolo = mysql(fs.readFileSync(path.join(salidaA, 'install_solo_triggers.sql'), 'utf8'), { db: dbB, ignorarError: true })
    t.ok(impSolo.status === 0 && mysql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()', { db: dbB })[0].c === '50', 'install_solo_triggers.sql instala los 50 triggers sobre una base sin triggers')
    const mSolo = sobreB(['migrate', '--force'])
    t.ok(mSolo.status === 0 && /Nothing to migrate/.test(mSolo.out), 'y después artisan migrate no encuentra nada pendiente')
    t.igual(mysql('SELECT COUNT(*) c FROM migrations', { db: dbB })[0].c, '16', 'sin filas duplicadas en `migrations` (16)')
    // importar dos veces el instalador completo no duplica el registro (INSERT ... WHERE NOT EXISTS)
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    mysql(comp, { db: dbB })
    const dos = mysql(comp, { db: dbB, ignorarError: true })
    t.igual(mysql('SELECT COUNT(*) c FROM migrations', { db: dbB })[0].c, '16', 'volver a importar install_completo.sql no duplica el registro de migraciones' + (dos.status === 0 ? '' : ' (la reimportación avisa de errores por semillas duplicadas, como siempre)'))
  } finally {
    try { mysql(`DROP DATABASE IF EXISTS \`${dbB}\``) } catch { /* ya no está */ }
    await env4.detener()
  }
  return t.resumen()
}
