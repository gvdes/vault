// Interruptor del módulo de Compras Indirectas (DGA_MODULO_COMPRAS; Fase 1 «solo inventario»). Cubre:
//   - GET /api/salud publica {ok, modulos:{compras}} (solo eso);
//   - con compras = false: las RPC cmp_* (también las públicas) y las ESCRITURAS (POST/PATCH) a las tablas del proceso de compras responden 503
//     `modulo_inactivo` con el mensaje del contrato, sin tocar la base; las lecturas y el DELETE (405) no cambian;
//   - con compras = false NO se bloquean: Directorio (cmp_participantes), cmp_config, cmp_notificaciones y el emisor, las alertas de borrado a Dirección,
//     inv_* (ubicaciones, equipos, baja de personal con cargos y su aviso), auth y storage;
//   - con compras = true (por omisión) todo funciona igual que antes;
//   - dga:diagnostico informa el estado; la variable de entorno DGA_MODULO_COMPRAS se respeta.
// Datos 100 % ficticios (@ejemplo.mx).
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const MENSAJE = 'El módulo de Compras Indirectas no está activo en esta instalación.'
const msg = (r) => (r && r.json && typeof r.json.message === 'string' ? r.json.message : '')
const RPC_CMP = ['cmp_crear_requisicion', 'cmp_formulario_publico', 'cmp_directorio_publico', 'cmp_consultar_requisicion', 'cmp_ver_para_aprobar',
  'cmp_aprobar_por_token', 'cmp_confirmar_recibido', 'cmp_cambiar_estado', 'cmp_solicitar_autorizacion']
const TABLAS = ['cmp_requisiciones', 'cmp_partidas', 'cmp_cotizaciones', 'cmp_cotizacion_items', 'cmp_aprobaciones', 'cmp_dinero', 'cmp_compras', 'cmp_recepciones', 'cmp_tokens', 'cmp_proveedores']

export async function correr() {
  const t = new Pruebas('t38-modulo-compras-apagado')
  const off = await crearEntorno('t38a', { bootstrapExtra: null, configExtra: { modulos: { compras: { activo: false } } } })
  const on = await crearEntorno('t38b', { bootstrapExtra: null })
  try {
    const cuenta = (e, tabla) => Number(e.sql(`SELECT COUNT(*) c FROM ${tabla}`)[0].c)
    const sinCompras = (r, desc) => t.ok(r.status === 503 && r.json?.code === 'modulo_inactivo' && msg(r) === MENSAJE, `${desc} -> 503 modulo_inactivo con el mensaje del contrato [HTTP ${r.status} ${r.json?.code} «${msg(r).slice(0, 80)}»]`)
    off.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles) VALUES ('p-dir', 'Dirección Prueba', 'direccion@ejemplo.mx', '["direccion"]'), ('p-tal', 'Talento Prueba', 'talento@ejemplo.mx', '["talento"]')`)

    // ============================================================================================================== /api/salud
    t.grupo('GET /api/salud publica qué módulos están activos (y solo eso)')
    const s1 = await on.anon.raw('GET', '/api/salud')
    t.ok(s1.status === 200 && JSON.stringify(s1.json) === '{"ok":true,"modulos":{"compras":true}}', `por omisión (DGA_MODULO_COMPRAS true): ${s1.texto}`)
    const s0 = await off.anon.raw('GET', '/api/salud')
    t.ok(s0.status === 200 && JSON.stringify(s0.json) === '{"ok":true,"modulos":{"compras":false}}', `con el módulo apagado: ${s0.texto}`)
    t.ok(s0.cab('cache-control') === 'no-store', 'sigue sin caché')

    // ============================================================================================================== apagado: RPC
    t.grupo('compras = false: las RPC cmp_* responden 503 modulo_inactivo (públicas y con sesión)')
    for (const nombre of RPC_CMP) {
      sinCompras(await off.anon.rpc(nombre, {}), `${nombre} sin sesión`)
    }
    for (const nombre of RPC_CMP) {
      sinCompras(await off.api('admin').rpc(nombre, {}), `${nombre} como admin`)
    }
    sinCompras(await off.anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'x', partidas: [] } }), 'cmp_crear_requisicion con cuerpo válido o no, no llega a la base')
    t.estado(await off.anon.rpc('cmp_funcion_que_no_existe', {}), 404, 'una cmp_* que no existe sigue siendo 404 (no se enmascara)')
    t.estado(await off.anon.raw('GET', '/api/rpc/cmp_formulario_publico'), 405, 'el verbo equivocado sigue siendo 405')
    t.igual(cuenta(off, 'cmp_requisiciones'), 0, 'nada se creó')
    // las RPC de inventario NO se bloquean
    const v = await off.anon.rpc('verificar_equipo', { p_id: 'no-existe' })
    t.ok(v.status === 200 && Array.isArray(v.json), 'verificar_equipo (inventario) sigue respondiendo')
    t.estado(await off.anon.rpc('auditoria_publica_obtener', { p_token: 'x'.repeat(20) }), 200, 'auditoria_publica_obtener sigue respondiendo (200)')
    t.estado(await off.api('admin').rpc('trasladar_material', { p_material_id: 'no-existe', p_destino_id: 'x', p_cantidad: 1 }), 400, 'trasladar_material sigue en pie (rechaza por su propia regla, no por el módulo)')

    // ============================================================================================================== apagado: escrituras
    t.grupo('compras = false: las ESCRITURAS a las tablas del proceso de compras responden 503; lecturas y DELETE no cambian')
    for (const tabla of TABLAS) {
      sinCompras(await off.api('admin').post(tabla, { id: 'x-' + tabla }), `POST ${tabla} (admin)`)
      sinCompras(await off.api('admin').patch(tabla, 'id=eq.x', { notas: 'x' }), `PATCH ${tabla} (admin)`)
    }
    sinCompras(await off.anon.post('cmp_requisiciones', { folio: 'x' }), 'POST cmp_requisiciones sin sesión (503 antes que 401)')
    sinCompras(await off.api('adquisiciones').post('cmp_proveedores', { id: 'pv-x', nombre_comercial: 'X', tipo: 'remision' }), 'POST cmp_proveedores (adquisiciones)')
    sinCompras(await off.api('finanzas').post('cmp_aprobaciones', { id: 'a-x', folio: 'x', nivel: 'finanzas', decision: 'aprobada', via: 'app' }), 'POST cmp_aprobaciones (finanzas)')
    sinCompras(await off.api('capturista').post('cmp_requisiciones', { folio: 'x', solicitante_id: 'x' }), 'POST cmp_requisiciones (capturista: ni siquiera llega al permiso)')
    sinCompras(await off.api('admin').raw('POST', '/api/rest/cmp_proveedores?on_conflict=id', { json: [{ id: 'pv-1', nombre_comercial: 'X' }], headers: { Prefer: 'resolution=merge-duplicates' } }), 'upsert en cmp_proveedores')
    for (const tabla of TABLAS) {
      const r = await off.api('admin').get(tabla, 'limit=1')
      t.ok(r.status === 200 || r.status === 403, `GET ${tabla} no se bloquea (HTTP ${r.status})`)
    }
    t.estado(await off.api('admin').get('cmp_requisiciones', 'limit=5'), 200, 'admin sigue leyendo requisiciones (lecturas permitidas)')
    const d = await off.api('admin').delete('cmp_proveedores', 'id=eq.x')
    t.ok(d.status === 405 && /nada se borra/.test(msg(d)), `DELETE sigue siendo 405 (no se convierte en 503): ${d.status}`)
    for (const tabla of TABLAS) t.igual(cuenta(off, tabla), 0, `${tabla}: sigue vacía (ninguna escritura llegó a la base)`)

    // ============================================================================================================== apagado: lo que NO se bloquea
    t.grupo('compras = false: Directorio, cmp_config, avisos, inventario, auth y storage siguen funcionando')
    const adm = off.api('admin')
    t.estado(await adm.post('cmp_participantes', { id: 'dir-1', nombre: 'Persona Directorio', correo: 'persona@ejemplo.mx', roles: ['solicitante'] }), 201, 'Directorio: alta de una persona (POST cmp_participantes)')
    t.estado(await adm.patch('cmp_participantes', 'id=eq.dir-1', { area: 'Almacén' }), 200, 'Directorio: edición (PATCH)')
    t.estado(await off.api('mantenimiento').post('cmp_participantes', { id: 'dir-2', nombre: 'Colaborador', correo: 'colab@ejemplo.mx', roles: [] }), 201, 'Directorio: mantenimiento da de alta a un colaborador')
    t.estado(await off.api('talento').get('cmp_participantes', 'limit=1'), 200, 'Directorio: lectura')
    t.estado(await adm.patch('cmp_config', 'clave=eq.inv_dias_adeudo_alerta', { valor: 20 }), 200, 'cmp_config: admin edita un parámetro (PATCH)')
    t.igual(JSON.parse(off.sql("SELECT valor FROM cmp_config WHERE clave = 'inv_dias_adeudo_alerta'")[0].valor), 20, 'y quedó guardado')
    t.estado(await off.api('capturista').post('cmp_notificaciones', { id: 'n-1', para_correo: 'x@ejemplo.mx', asunto: 'Aviso', cuerpo_html: '<p>x</p>', tipo: 'otro' }), 201, 'cmp_notificaciones: se encolan avisos (POST)')
    t.estado(await adm.post('cmp_categorias', { id: 'cat-x', nombre: 'Cat prueba' }), 201, 'cmp_categorias (catálogo) no pertenece al proceso de compras bloqueado')
    t.estado(await adm.post('inv_ubicaciones', { id: 'u-1', nombre: 'Sitio Uno', tipo: 'sucursal' }), 201, 'inventario: alta de una ubicación')
    t.estado(await adm.post('inv_ubicaciones', { id: 'u-2', nombre: 'Piso 1', tipo: 'piso', padre_id: 'u-1' }), 201, 'inventario: ubicación hija (árbol)')
    t.estado(await off.api('capturista').post('inv_equipos', { id: 'eq-1', familia_id: 'fam-laptops', modelo: 'Lat', numero_serie: 'S-1', estado: 'asignado', responsable_id: 'dir-1', ubicacion_id: 'u-2', costo_total: 15000 }), 201, 'inventario: alta de un equipo asignado a una persona del Directorio')
    t.estado(await off.api('capturista').post('inv_materiales', { id: 'mat-1', familia_id: 'fam-consumible', nombre: 'Cloro', cantidad_actual: 3 }), 403, 'inventario: capturista no escribe materiales (permiso normal, no el interruptor)')
    t.estado(await off.api('mantenimiento').post('inv_materiales', { id: 'mat-1', familia_id: 'fam-consumible', nombre: 'Cloro', cantidad_actual: 3 }), 201, 'inventario: mantenimiento da de alta material')
    t.estado(await off.api('mantenimiento').post('inv_materiales_entradas', { id: 'ent-1', material_id: 'mat-1', cantidad: 2, costo_unitario: 5, numero_factura: 'F-1' }), 201, 'inventario: entrada de material con factura')
    const sesion = await off.raw('POST', '/api/auth/login', { json: { username: 'admin', password: 'Prueba-admin-123456' } })
    t.ok(sesion.status === 200 && !!sesion.json?.access_token, 'auth: el login funciona')
    t.estado(await off.api('capturista').upload('inventario-fotos', 'foto-apagado.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'x.png', 'image/png').then((r) => ({ status: r.status === 201 || r.status === 415 ? 201 : r.status, texto: r.texto })), 201, 'storage: la subida de archivos no depende del módulo (201, o 415 por el contenido de prueba)')
    // alertas de borrado a Dirección
    const del = await off.api('capturista').delete('inv_equipos', 'id=eq.eq-1')
    t.ok(del.status === 405, 'inventario: DELETE -> 405')
    t.ok(cuenta(off, "cmp_notificaciones WHERE tipo = 'alerta_seguridad' AND para_correo = 'direccion@ejemplo.mx'") >= 1, 'la alerta de intento de borrado se encola para Dirección con Compras apagado')
    t.ok(off.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion = 'intento_borrado' AND registro_id = 'eq-1'")[0].c >= '1', 'y queda en la bitácora')
    // emisor de correos
    const em = off.artisan(['dga:enviar-correos', '--dry-run'])
    t.ok(em.status === 0, `dga:enviar-correos --dry-run funciona con Compras apagado (salida ${em.status})`)
    // baja de personal con cargo: el aviso a talento/dirección no depende de Compras
    t.estado(await off.api('capturista').patch('inv_equipos', 'id=eq.eq-1', { estado: 'baja', notas: 'No devuelto' }), 200, 'baja por pérdida del equipo')
    const antes = cuenta(off, "cmp_notificaciones WHERE tipo = 'aviso_baja_equipos_no_devueltos'")
    t.estado(await off.api('capturista').post('inv_cargos_perdida', { id: 'cg-1', equipo_id: 'eq-1', participante_id: 'dir-1', valor_calculado: 9000, valor_cobrado: 9000, motivo: 'No devuelto al causar baja el responsable' }), 201, 'cargo por pérdida ligado a la persona')
    const avisos = off.sql("SELECT para_correo c FROM cmp_notificaciones WHERE tipo = 'aviso_baja_equipos_no_devueltos' ORDER BY para_correo")
    t.igual(avisos.map((a) => a.c), ['direccion@ejemplo.mx', 'talento@ejemplo.mx'], 'el aviso de baja con equipos no devueltos se encola para talento y dirección con Compras apagado')
    t.igual(antes, 0, '(y antes no había ninguno)')
    t.estado(await off.api('talento').patch('inv_cargos_perdida', 'id=eq.cg-1', { estado_cobro: 'descontado_finiquito' }), 200, 'talento da seguimiento al cobro')
    t.estado(await off.api('mantenimiento').patch('cmp_participantes', 'id=eq.dir-1', { activo: false, motivo_baja: 'Renuncia' }), 200, 'baja de personal (con su equipo ya en baja con cargo)')
    // las columnas de compras de requisiciones siguen ahí pero ningún camino las escribe
    t.igual(cuenta(off, 'cmp_requisiciones'), 0, 'después de todo, ninguna requisición')

    // ============================================================================================================== diagnóstico y variable de entorno
    t.grupo('dga:diagnostico informa el estado del módulo; la variable DGA_MODULO_COMPRAS se respeta')
    const dOff = off.artisan(['dga:diagnostico'])
    t.ok(/Módulo de Compras Indirectas: APAGADO/.test(dOff.out) && /DGA_MODULO_COMPRAS=false/.test(dOff.out), 'apagado: lo dice')
    t.ok(/omitidas: el módulo de Compras está apagado/.test(dOff.out), 'y omite las revisiones de Finanzas y Cuentas por pagar')
    const dOn = on.artisan(['dga:diagnostico'])
    t.ok(/Módulo de Compras Indirectas: ACTIVO/.test(dOn.out) && !/APAGADO/.test(dOn.out), 'encendido: dice ACTIVO')
    // la variable de entorno (la que Hugo pone en .env) manda cuando la configuración de pruebas no la fija
    on.vars.DGA_MODULO_COMPRAS = 'false'
    const dEnv = on.artisan(['dga:diagnostico'])
    t.ok(/Módulo de Compras Indirectas: APAGADO/.test(dEnv.out), 'DGA_MODULO_COMPRAS=false en el entorno apaga el módulo')
    on.vars.DGA_MODULO_COMPRAS = 'true'
    t.ok(/Módulo de Compras Indirectas: ACTIVO/.test(on.artisan(['dga:diagnostico']).out), 'DGA_MODULO_COMPRAS=true lo enciende')
    delete on.vars.DGA_MODULO_COMPRAS
    t.ok(/Módulo de Compras Indirectas: ACTIVO/.test(on.artisan(['dga:diagnostico']).out), 'sin la variable: ACTIVO (valor por omisión)')
    // La plantilla trae false (instalación nueva = solo inventario); el valor por omisión del CÓDIGO sigue siendo true (comprobado arriba: sin la variable, ACTIVO).
    t.ok(/^DGA_MODULO_COMPRAS=false\s*$/m.test((await import('node:fs')).readFileSync(new URL('../.env.example', import.meta.url), 'utf8')), '.env.example trae DGA_MODULO_COMPRAS=false (una instalación nueva arranca en solo inventario)')

    // ============================================================================================================== encendido: igual que antes
    t.grupo('compras = true (por omisión): todo funciona igual que antes')
    const f = await on.anon.rpc('cmp_formulario_publico', {})
    t.ok(f.status === 200 && f.json && typeof f.json === 'object', 'cmp_formulario_publico responde')
    const dp = await on.anon.rpc('cmp_directorio_publico', {})
    t.ok(dp.status === 200, 'cmp_directorio_publico responde')
    t.estado(await on.anon.rpc('cmp_consultar_requisicion', { p_folio: 'REQ-NO-EXISTE', p_token: 'x'.repeat(40) }), 200, 'cmp_consultar_requisicion responde (sin resultado)')
    t.estado(await on.api('admin').rpc('cmp_cambiar_estado', { p_folio: 'REQ-NO-EXISTE', p_a: 'en_cotizacion' }), 400, 'cmp_cambiar_estado aplica SU regla de negocio (400), no el interruptor')
    for (const tabla of ['cmp_requisiciones', 'cmp_proveedores', 'cmp_cotizaciones']) {
      const r = await on.api('admin').post(tabla, { id: 'x-' + tabla })
      t.ok(r.status !== 503, `POST ${tabla} no responde 503 con el módulo activo (HTTP ${r.status})`)
    }
    t.estado(await on.api('adquisiciones').post('cmp_proveedores', { id: 'pv-1', nombre_comercial: 'Proveedor Uno', tipo: 'remision' }), 201, 'adquisiciones da de alta un proveedor (como siempre)')
  } finally {
    await off.detener()
    await on.detener()
  }
  return t.resumen()
}
