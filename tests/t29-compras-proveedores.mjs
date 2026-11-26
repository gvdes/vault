// Catálogo de proveedores y ruteo del pago (Compras): permisos por rol, validaciones (RFC, CLABE con dígito verificador, CP), RFC único,
// baja con motivo, «nada se borra», compuerta de «en_autorizacion», inmutabilidad del proveedor y la forma de pago desde la autorización,
// ruteo Tesorería (efectivo) / Cuentas por pagar (transferencia y tarjeta), RPC pública de aprobación con el proveedor (nunca CLABE ni
// dirección) y bitácora de cambios de CLABE y RFC. Datos 100 % ficticios (RFC, CLABE con dígito verificador válido, @ejemplo.mx).
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq, clabeDe, CLABE_OK, asegurarExcepcion } from './fixtures/compras-lib.mjs'

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')

export async function correr() {
  const t = new Pruebas('t29-compras-proveedores')
  const env = await entorno('t29')
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    const cxp = A('cuentas_por_pagar')
    const fin = A('finanzas')
    const tes = A('tesoreria')
    const admin = A('admin')
    participantes(env, [
      ...[0, 1, 2].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `sol${n}@ejemplo.mx`, area: 'Mantenimiento', roles: ['solicitante'] })),
      { id: 'p-com', nombre: 'Comprador Demo', correo: 'comprador@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
      { id: 'p-fin', nombre: 'Aprobador Finanzas', correo: 'finanzas@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-tes', nombre: 'Tesorería Demo', correo: 'tesoreria@ejemplo.mx', area: 'Tesorería', roles: ['tesoreria'] },
      { id: 'p-cxp', nombre: 'Cuentas por pagar Demo', correo: 'cuentas@ejemplo.mx', area: 'Cuentas por pagar', roles: ['cuentas_por_pagar'] },
      { id: 'p-dir', nombre: 'Dirección Demo', correo: 'direccion@ejemplo.mx', roles: ['direccion'] },
    ])
    ligar(env, 'finanzas', 'p-fin')
    const interna = async (fn, ...args) => (await anon.rpc('t2_interna', { p_fn: fn, p_args: args })).json

    // ------------------------------------------------------------------------------------------------------------------ apoyo
    const PROV = (id, extra = {}) => ({
      id, nombre_comercial: 'Papelera del Centro (ejemplo)', tipo: 'factura', forma_pago: 'transferencia', razon_social: 'Papelera del Centro SA de CV',
      rfc: 'PCE010101AB1', direccion_fiscal: 'Calle Ejemplo 123, Col. Centro', cp: '06000', clabe: CLABE_OK, ...extra,
    })
    const fila = (id) => env.sql(`SELECT * FROM cmp_proveedores WHERE id = ${sq(id)}`)[0]
    const patchProv = (api, id, body) => api.patch('cmp_proveedores', `id=eq.${id}`, body)
    const patchReq = (api, folio, body) => api.patch('cmp_requisiciones', `folio=eq.${folio}`, body)
    const estado = (folio) => env.sql(`SELECT estado FROM cmp_requisiciones WHERE folio = ${sq(folio)}`)[0].estado
    const reqFila = (folio) => env.sql(`SELECT * FROM cmp_requisiciones WHERE folio = ${sq(folio)}`)[0]
    const ir = (u, folio, a, com = null) => A(u).rpc('cmp_cambiar_estado', { p_folio: folio, p_a: a, p_comentario: com })   // sin el apoyo por SQL de x.cambiar
    let seq = 0
    /** Requisición en cotización con cotización elegida (monto 1,500 + IVA) y, si se pide, su proveedor del catálogo ya ligado. */
    async function nueva({ prov = null, forma = null, hasta = 'en_cotizacion' } = {}) {
      seq++
      const folio = (await x.crear({ solicitanteId: `p-s${seq % 3}`, ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })).folio
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(folio)}`)[0].id
      const paso = (r, que) => { if (r.status >= 300) throw new Error(`${que}: ${r.status} ${r.texto}`); return r }
      paso(await ir('adquisiciones', folio, 'en_cotizacion'), 'a cotización')
      paso(await adq.post('cmp_cotizaciones', { id: `k${seq}`, folio, proveedor: 'Cotizado SA', elegida: true }), 'cotización')
      paso(await adq.post('cmp_cotizacion_items', { cotizacion_id: `k${seq}`, partida_id: part, precio_unitario: 1500 }), 'precio')
      asegurarExcepcion(env, folio)   // la cotización de 1,500 + IVA pide la excepción de cotizaciones (regla de t34); aquí se prueba el catálogo, no esa regla
      if (prov) paso(await patchReq(adq, folio, { proveedor_id: prov.id, forma_pago: forma ?? prov.forma_pago }), 'proveedor de la requisición')
      if (hasta !== 'en_cotizacion') {
        paso(await ir('adquisiciones', folio, 'en_autorizacion'), 'a autorización')
        paso(await adq.rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}} {{LIGA_APROBAR}}</p>' }), 'solicitar autorización')
      }
      if (hasta === 'autorizada') paso(await aprobar(folio), 'aprobar')
      return { folio, part }
    }
    const token = (folio) => env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(folio)} AND usado_at IS NULL LIMIT 1`)[0].token
    const aprobar = (folio) => anon.rpc('cmp_aprobar_por_token', { p_token: token(folio), p_decision: 'aprobada', p_comentario: null })
    const avisos = (folio, tipo) => env.sql(`SELECT para_correo FROM cmp_notificaciones WHERE requisicion_id = ${sq(folio)} AND tipo = ${sq(tipo)} ORDER BY para_correo`).map((r) => r.para_correo)

    // El proveedor «bueno» (factura + transferencia, completo), dado de alta por Adquisiciones como en la operación real
    t.grupo('alta de un proveedor y datos que guarda')
    const rAlta = await adq.post('cmp_proveedores', PROV('prv-1', { rfc: 'pce010101ab1' }))
    t.estado(rAlta, 201, 'Adquisiciones da de alta un proveedor con factura (RFC en minúsculas)')
    const p1 = fila('prv-1')
    t.ok(p1.rfc === 'PCE010101AB1' && p1.clabe === CLABE_OK && p1.cp === '06000' && p1.activo === '1' && p1.motivo_baja === null, 'se normaliza el RFC a mayúsculas; nace activo')
    t.ok(p1.creado_por === 'Usuario adquisiciones' && p1.actualizado_por === 'Usuario adquisiciones' && p1.created_at && p1.updated_at, 'queda quién lo registró y cuándo (creado_por y actualizado_por son el nombre del actor)')

    // ------------------------------------------------------------------------------------------------------------------ permisos
    t.grupo('permisos por rol sobre cmp_proveedores (leer / crear / modificar)')
    for (const rol of ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar']) t.estado(await A(rol).get('cmp_proveedores', 'id=eq.prv-1'), 200, `${rol} LEE el catálogo`)
    for (const rol of ['capturista', 'mantenimiento', 'talento', 'solicitante']) t.estado(await A(rol).get('cmp_proveedores'), 403, `${rol} NO lee el catálogo (403)`)
    t.estado(await anon.get('cmp_proveedores'), 401, 'anónimo NO lee el catálogo (401)')
    t.estado(await admin.post('cmp_proveedores', { id: 'prv-admin', nombre_comercial: 'Alta de Dirección', tipo: 'remision', forma_pago: 'efectivo' }), 201, 'admin CREA proveedores')
    t.estado(await cxp.post('cmp_proveedores', { id: 'prv-cxp', nombre_comercial: 'Alta de Cuentas por pagar', tipo: 'remision', forma_pago: 'efectivo' }), 201, 'cuentas por pagar CREA proveedores')
    for (const rol of ['finanzas', 'tesoreria', 'capturista', 'mantenimiento', 'talento', 'solicitante']) t.estado(await A(rol).post('cmp_proveedores', { id: `prv-no-${rol}`, nombre_comercial: 'X', tipo: 'remision', forma_pago: 'efectivo' }), 403, `${rol} NO crea proveedores (403)`)
    t.estado(await anon.post('cmp_proveedores', { id: 'prv-anon', nombre_comercial: 'X', tipo: 'remision', forma_pago: 'efectivo' }), 401, 'anónimo NO crea (401)')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_proveedores WHERE id LIKE 'prv-no-%' OR id = 'prv-anon'")[0].c, '0', 'los alta denegados no dejaron fila')
    for (const rol of ['tesoreria', 'capturista', 'mantenimiento', 'talento', 'solicitante']) t.estado(await patchProv(A(rol), 'prv-1', { notas: 'x' }), 403, `${rol} NO modifica proveedores (403)`)
    t.estado(await patchProv(anon, 'prv-1', { notas: 'x' }), 401, 'anónimo NO modifica (401)')
    // datos fiscales y bancarios de un proveedor EXISTENTE: solo Cuentas por pagar, Finanzas y Dirección
    const clabe2 = clabeDe('01218000000000001')
    t.estado(await patchProv(cxp, 'prv-1', { razon_social: 'Papelera del Centro SA de CV (corregida)' }), 200, 'cuentas por pagar corrige la razón social')
    t.estado(await patchProv(fin, 'prv-1', { clabe: clabe2 }), 200, 'finanzas corrige la CLABE')
    t.estado(await patchProv(admin, 'prv-1', { clabe: CLABE_OK }), 200, 'admin corrige la CLABE (la deja como estaba)')
    // separación de funciones: quien compra no cambia a quién se le paga
    const MSG_ADQ = 'Adquisiciones no cambia'
    await esperaError(t, patchProv(adq, 'prv-1', { clabe: clabe2 }), 'Adquisiciones NO cambia la CLABE de un proveedor existente', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { rfc: 'PCX010101AB9' }), 'ni el RFC', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { razon_social: 'Otra razón SA' }), 'ni la razón social', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { tipo: 'remision', forma_pago: 'efectivo' }), 'ni el tipo (ni la forma de pago)', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { forma_pago: 'tarjeta' }), 'ni la forma de pago habitual', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { activo: false, motivo_baja: 'ya no lo uso' }), 'ni da de baja al proveedor', MSG_ADQ, 400)
    await esperaError(t, patchProv(adq, 'prv-1', { clabe: null }), 'ni borra la CLABE', MSG_ADQ, 400)
    t.ok(fila('prv-1').clabe === CLABE_OK && fila('prv-1').rfc === 'PCE010101AB1', 'y nada cambió (la transacción se revierte)')
    // sí puede lo comercial
    t.estado(await patchProv(adq, 'prv-1', { nombre_comercial: 'Papelera del Centro', direccion_fiscal: 'Av. Ejemplo 45, Col. Centro', cp: '06010', notas: 'Entrega en 3 días' }), 200, 'Adquisiciones SÍ edita nombre comercial, dirección fiscal, CP y notas')
    t.ok(fila('prv-1').cp === '06010' && fila('prv-1').actualizado_por === 'Usuario adquisiciones', 'y queda actualizado_por')
    t.estado(await patchProv(adq, 'prv-1', { creado_por: 'Otro' }), 400, 'quien lo registró no se reescribe')

    // ------------------------------------------------------------------------------------------------------------------ validaciones
    t.grupo('validaciones: RFC, CLABE (dígito verificador), CP y datos obligatorios por tipo y forma de pago')
    const alta = (id, extra) => cxp.post('cmp_proveedores', PROV(id, { rfc: null, ...extra }))
    await esperaError(t, alta('v1', { rfc: 'ABC123' }), 'RFC demasiado corto', 'El RFC no es válido', 400)
    await esperaError(t, alta('v2', { rfc: 'PCE0101AB1' }), 'RFC sin los 6 dígitos de fecha', 'El RFC no es válido', 400)
    await esperaError(t, alta('v3', { rfc: 'PCE010101AB1X' }), 'RFC de 13 con el formato de 12', 'El RFC no es válido', 400)
    t.estado(await alta('v4', { rfc: 'XAXX010101000', nombre_comercial: 'Público en general (ejemplo)', tipo: 'remision', forma_pago: 'efectivo', razon_social: null, direccion_fiscal: null, cp: null, clabe: null }), 201, 'el RFC genérico XAXX010101000 se acepta')
    t.estado(await alta('v5', { rfc: 'XEXX010101000', nombre_comercial: 'Extranjero (ejemplo)', tipo: 'remision', forma_pago: 'efectivo', razon_social: null, direccion_fiscal: null, cp: null, clabe: null }), 201, 'y el XEXX010101000')
    t.estado(await alta('v6', { rfc: 'ÑAB010101AB1', nombre_comercial: 'Con Ñ (ejemplo)' }), 201, 'una persona moral con Ñ o & en las letras del RFC es válida')
    t.estado(await alta('v7', { rfc: 'A&B010101AB2', nombre_comercial: 'Con ampersand (ejemplo)' }), 201, 'también con &')
    const malDigito = CLABE_OK.slice(0, 17) + String((Number(CLABE_OK[17]) + 1) % 10)
    await esperaError(t, alta('c1', { clabe: malDigito }), 'CLABE con dígito verificador incorrecto', 'La CLABE no es válida', 400)
    await esperaError(t, alta('c2', { clabe: CLABE_OK.slice(0, 17) }), 'CLABE de 17 dígitos', 'La CLABE no es válida', 400)
    await esperaError(t, alta('c3', { clabe: CLABE_OK + '0' }), 'CLABE de 19 dígitos (la rechaza el límite de la columna, antes del guard)', 'demasiado largo', 400)
    await esperaError(t, alta('c4', { clabe: 'ABCDEFGHIJKLMNOPQR' }), 'CLABE con letras', 'La CLABE no es válida', 400)
    t.ok(clabeDe('01218000000000001').length === 18 && clabeDe('01218000000000001') !== CLABE_OK, 'apoyo: dos CLABE de prueba válidas distintas')
    t.estado(await alta('c5', { clabe: clabeDe('01218000000000001'), nombre_comercial: 'Con otra CLABE (ejemplo)', rfc: 'CCL010101AB6' }), 201, 'una CLABE con dígito verificador válido se acepta')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_proveedores WHERE id IN ('v1','v2','v3','c1','c2','c3','c4')")[0].c, '0', 'los rechazos no dejaron fila')
    await esperaError(t, alta('p1x', { cp: '0600' }), 'CP de 4 dígitos', 'código postal debe tener 5 dígitos', 400)
    await esperaError(t, alta('p2x', { cp: '06A00' }), 'CP con una letra', 'código postal debe tener 5 dígitos', 400)
    // obligatoriedad por tipo y forma de pago
    await esperaError(t, alta('o1', { clabe: null }), 'factura por transferencia sin CLABE', 'CLABE', 400)
    await esperaError(t, alta('o2', { razon_social: null }), 'factura sin razón social', 'razón social', 400)
    await esperaError(t, alta('o3', { direccion_fiscal: null }), 'factura sin dirección fiscal', 'dirección fiscal', 400)
    await esperaError(t, alta('o4', { cp: null }), 'factura sin CP', 'CP', 400)
    await esperaError(t, alta('o5', { rfc: null }), 'factura sin RFC', 'RFC', 400)
    t.estado(await alta('o6', { forma_pago: 'tarjeta', clabe: null, rfc: 'TAR010101AB3', nombre_comercial: 'Pago con tarjeta (ejemplo)' }), 201, 'factura pagada con TARJETA no necesita CLABE')
    t.estado(await alta('o7', { tipo: 'remision', forma_pago: 'efectivo', razon_social: null, direccion_fiscal: null, cp: null, clabe: null, nombre_comercial: 'Solo nombre (ejemplo)' }), 201, 'una remisión (efectivo) solo necesita el nombre comercial')
    await esperaError(t, alta('o8', { tipo: 'remision', forma_pago: 'efectivo', nombre_comercial: 'Remisión con RFC malo (ejemplo)', rfc: 'MALO', razon_social: null, direccion_fiscal: null, cp: null, clabe: null }), 'en una remisión, lo opcional que se captura sí se valida', 'El RFC no es válido', 400)
    await esperaError(t, alta('o9', { tipo: 'remision', forma_pago: 'transferencia', razon_social: null, direccion_fiscal: null, cp: null, clabe: null, nombre_comercial: 'Remisión por transferencia' }), 'una remisión siempre es en efectivo', 'por remisión se paga siempre en efectivo', 400)
    await esperaError(t, alta('o10', { tipo: 'factura', forma_pago: 'efectivo', nombre_comercial: 'Factura en efectivo' }), 'una factura nunca es en efectivo', 'transferencia o con tarjeta', 400)
    await esperaError(t, alta('o11', { tipo: 'otro', nombre_comercial: 'Tipo raro' }), 'tipo inválido', 'Elige el tipo de proveedor', 400)
    await esperaError(t, alta('o12', { tipo: undefined, nombre_comercial: 'Sin tipo' }), 'sin tipo', 'Elige el tipo de proveedor', 400)
    await esperaError(t, alta('o13', { nombre_comercial: '   ' }), 'sin nombre comercial', 'nombre comercial', 400)
    const rSin = await cxp.post('cmp_proveedores', { id: 'o14', nombre_comercial: 'Remisión sin forma de pago (ejemplo)', tipo: 'remision' })
    t.ok(rSin.status === 201 && fila('o14').forma_pago === 'efectivo', 'una remisión sin forma de pago queda en efectivo')
    // la base repite el formato como defensa (CHECK) aunque se escriba directo
    const dir = (sql) => env.sql(sql, { ignorarError: true }).error
    t.ok(/check|CHECK/.test(dir("INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago, rfc) VALUES ('d1', 'x', 'remision', 'efectivo', 'abc')")), 'BD: un RFC mal formado se rechaza aunque se escriba directo')
    t.ok(/check|CHECK/.test(dir("INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago, clabe) VALUES ('d2', 'x', 'remision', 'efectivo', '123')")), 'BD: una CLABE que no es de 18 dígitos se rechaza')
    t.ok(/check|CHECK/.test(dir("INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago, cp) VALUES ('d3', 'x', 'remision', 'efectivo', '1')")), 'BD: un CP que no es de 5 dígitos se rechaza')
    t.ok(/check|CHECK/.test(dir("INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago) VALUES ('d4', 'x', 'remision', 'transferencia')")), 'BD: remisión con transferencia se rechaza (coherencia tipo / forma de pago)')
    t.ok(/check|CHECK/.test(dir("INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago, activo) VALUES ('d5', 'x', 'remision', 'efectivo', 0)")), 'BD: una baja sin motivo se rechaza')
    // la puerta trasera (t2_writer: sin permisos pero CON guards) tampoco salta las reglas
    await esperaError(t, admin.rpc('t2_writer', { p_tabla: 'cmp_proveedores', p_op: 'insertar', p_fila: PROV('w1', { rfc: 'ZZ' }) }), 'ni por la puerta trasera de las RPC', 'El RFC no es válido', 400)

    // ------------------------------------------------------------------------------------------------------------------ RFC único
    t.grupo('RFC único: se reutiliza el proveedor, no se duplica')
    const dup = await adq.post('cmp_proveedores', PROV('dup-1', { nombre_comercial: 'Otra papelería' }))
    t.ok(dup.status === 409 && /Ya existe un proveedor con el RFC PCE010101AB1: «Papelera del Centro»/.test(msg(dup)) && /reutilízalo/.test(msg(dup)), 'mismo RFC (aunque con otro nombre) -> 409 con el nombre del proveedor ya registrado [' + msg(dup).slice(0, 120) + ']')
    t.estado(await adq.post('cmp_proveedores', PROV('dup-2', { rfc: 'pce010101ab1', nombre_comercial: 'Otra más' })), 409, 'también en minúsculas (se normaliza antes de comparar)')
    const dup3 = await patchProv(cxp, 'o6', { rfc: 'PCE010101AB1' })
    t.ok(dup3.status === 409 && /Ya existe un proveedor con el RFC/.test(msg(dup3)), 'cambiar el RFC de otro proveedor a uno ya registrado -> 409')
    t.estado(await patchProv(cxp, 'o6', { rfc: 'TAR010101AB3', notas: 'sin cambio de RFC' }), 200, 'conservar el propio RFC no es un duplicado')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_proveedores WHERE id IN ('dup-1', 'dup-2')")[0].c, '0', 'los duplicados no dejaron fila')
    t.estado(await alta('sin-rfc-1', { tipo: 'remision', forma_pago: 'efectivo', nombre_comercial: 'Sin RFC uno', razon_social: null, direccion_fiscal: null, cp: null, clabe: null }), 201, 'sin RFC no hay conflicto')
    t.estado(await alta('sin-rfc-2', { tipo: 'remision', forma_pago: 'efectivo', nombre_comercial: 'Sin RFC dos', razon_social: null, direccion_fiscal: null, cp: null, clabe: null }), 201, 'varios proveedores sin RFC conviven (el índice único ignora los NULL)')
    const dupG = await alta('gen-2', { rfc: 'XAXX010101000', nombre_comercial: 'Otro público en general', tipo: 'remision', forma_pago: 'efectivo', razon_social: null, direccion_fiscal: null, cp: null, clabe: null })
    t.ok(dupG.status === 409, 'ojo: el RFC genérico también es único (solo un proveedor puede usarlo): HTTP ' + dupG.status)

    // ------------------------------------------------------------------------------------------------------------------ baja
    t.grupo('baja con motivo (nada se borra) y reactivación')
    await esperaError(t, patchProv(cxp, 'o7', { activo: false }), 'baja SIN motivo', 'motivo de la baja', 400)
    await esperaError(t, patchProv(cxp, 'o7', { activo: false, motivo_baja: '   ' }), 'baja con motivo en blanco', 'motivo de la baja', 400)
    t.ok(fila('o7').activo === '1', 'sigue activo tras los rechazos')
    t.estado(await patchProv(cxp, 'o7', { activo: false, motivo_baja: 'Dejó de operar' }), 200, 'baja CON motivo')
    t.ok(fila('o7').activo === '0' && fila('o7').motivo_baja === 'Dejó de operar', 'queda inactivo con su motivo')
    t.estado(await patchProv(fin, 'o7', { activo: true }), 200, 'finanzas lo reactiva')
    t.ok(fila('o7').activo === '1' && fila('o7').motivo_baja === null, 'reactivado: el motivo se limpia (queda en la bitácora)')
    t.estado(await alta('o7b', { tipo: 'remision', forma_pago: 'efectivo', razon_social: null, direccion_fiscal: null, cp: null, clabe: null, nombre_comercial: 'Nace dado de baja', activo: false, motivo_baja: 'Duplicado de otro registro' }), 201, 'se puede registrar ya dado de baja si trae motivo')

    // ------------------------------------------------------------------------------------------------------------------ nada se borra
    t.grupo('nada se borra: DELETE -> 405, bitácora y aviso a Dirección')
    const n0 = env.sql('SELECT COUNT(*) c FROM cmp_proveedores')[0].c
    const del = await cxp.delete('cmp_proveedores', 'id=eq.prv-1')
    t.estado(del, 405, 'DELETE como cuentas por pagar -> 405')
    t.ok(/nada se borra/.test(msg(del)), 'mensaje en español')
    t.estado(await admin.delete('cmp_proveedores', 'id=eq.prv-1'), 405, 'ni admin (Dirección)')
    t.estado(await adq.delete('cmp_proveedores'), 405, 'ni un DELETE sin filtro')
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_proveedores')[0].c, n0, 'el catálogo está completo')
    const bit = env.sql("SELECT usuario_nombre, tabla, registro_id FROM inv_bitacora WHERE accion = 'intento_borrado' AND tabla = 'cmp_proveedores' ORDER BY id")
    t.ok(bit.length >= 3 && bit[0].registro_id === 'prv-1' && bit[0].usuario_nombre === 'Usuario cuentas_por_pagar', 'cada intento queda en la bitácora con quién, tabla y registro')
    const alertas = env.sql("SELECT para_correo, cuerpo_html FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")
    t.ok(alertas.length >= 1 && alertas.every((a) => a.para_correo === 'direccion@ejemplo.mx') && alertas.some((a) => /cmp_proveedores/.test(a.cuerpo_html)), 'y se avisa a Dirección (alerta_seguridad)')
    t.ok(!alertas.some((a) => new RegExp(CLABE_OK).test(a.cuerpo_html)), 'sin CLABE en la alerta')
    // trigger de BD
    const delSql = env.sql("SET @actor_nombre = 'Prueba SQL'; DELETE FROM cmp_proveedores WHERE id = 'prv-1'", { ignorarError: true })
    t.ok(delSql.status !== 0 && /nada se borra/.test(delSql.error), 'BD: el trigger trg_bd_cmp_proveedores impide borrar directo')
    const logTrg = env.sql("SELECT antes_json FROM inv_intentos_borrado_log WHERE tabla = 'cmp_proveedores' ORDER BY id DESC LIMIT 1")[0]
    t.ok(logTrg && /prv-1/.test(logTrg.antes_json) && !new RegExp(CLABE_OK).test(logTrg.antes_json) && !/"clabe"/.test(logTrg.antes_json), 'el intento queda en el log con el registro, SIN la CLABE')
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_proveedores')[0].c, n0, 'y el proveedor sigue ahí')

    // ------------------------------------------------------------------------------------------------------------------ bitácora
    t.grupo('bitácora: cambios de CLABE y RFC con actor y valores antes / después')
    const rfcViejo = fila('prv-1').rfc
    const nuevaClabe = clabeDe('01218000000000002')
    t.estado(await patchProv(cxp, 'prv-1', { clabe: nuevaClabe, rfc: 'PCE010101AB5' }), 200, 'cuentas por pagar cambia CLABE y RFC')
    const cambios = env.sql("SELECT usuario_nombre u, accion a, JSON_UNQUOTE(JSON_EXTRACT(antes, '$.clabe')) ac, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.clabe')) dc, JSON_UNQUOTE(JSON_EXTRACT(antes, '$.rfc')) ar, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.rfc')) dr FROM inv_bitacora WHERE tabla = 'cmp_proveedores' AND registro_id = 'prv-1' AND accion = 'UPDATE' ORDER BY id DESC LIMIT 1")[0]
    t.ok(cambios && cambios.u === 'Usuario cuentas_por_pagar' && cambios.ac === CLABE_OK && cambios.dc === nuevaClabe && cambios.ar === rfcViejo && cambios.dr === 'PCE010101AB5', 'la bitácora guarda el actor y la CLABE y el RFC de antes y de después')
    t.estado(await patchProv(cxp, 'prv-1', { rfc: rfcViejo, clabe: CLABE_OK }), 200, 'se restablecen los datos del proveedor de apoyo')
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'cmp_proveedores' AND accion = 'INSERT'")[0].c) >= 10, 'las altas también quedan en la bitácora')
    const verBit = await admin.get('inv_bitacora', "tabla=eq.cmp_proveedores&accion=eq.UPDATE&registro_id=eq.prv-1&limit=5")
    t.ok(verBit.status === 200 && verBit.json.length >= 2, 'Dirección la lee por la API')

    // ------------------------------------------------------------------------------------------------------------------ compuerta
    t.grupo('compuerta: no se pide la autorización sin el proveedor elegido, activo, completo y coherente')
    const MSG_REG = 'Registra al proveedor elegido en el catálogo (razón social, RFC, dirección fiscal, CP y CLABE si es transferencia) antes de pedir la autorización.'
    const sinProv = await nueva()
    const g1 = await ir('adquisiciones', sinProv.folio, 'en_autorizacion')
    t.ok(g1.status === 400 && msg(g1) === MSG_REG, 'sin proveedor: 400 con el mensaje del catálogo [' + msg(g1).slice(0, 80) + ']')
    t.igual(estado(sinProv.folio), 'en_cotizacion', 'y la requisición no se movió')
    t.igual((await interna('requisitos_estado', sinProv.folio, 'en_autorizacion')), MSG_REG, 'Reglas::requisitosEstado devuelve el mismo texto')
    // incompleto (CLABE) según la forma de pago de la COMPRA
    t.estado(await cxp.post('cmp_proveedores', PROV('prv-tarj', { nombre_comercial: 'Solo tarjeta (ejemplo)', rfc: 'STA010101AB4', forma_pago: 'tarjeta', clabe: null })), 201, 'apoyo: proveedor con factura, pago con tarjeta, sin CLABE')
    const inc = await nueva({ prov: { id: 'prv-tarj', forma_pago: 'tarjeta' }, forma: 'transferencia' })
    const g2 = await ir('adquisiciones', inc.folio, 'en_autorizacion')
    t.ok(g2.status === 400 && msg(g2).startsWith(MSG_REG) && /Falta en «Solo tarjeta \(ejemplo\)»: CLABE\./.test(msg(g2)), 'incompleto (compra por transferencia y el proveedor no tiene CLABE): dice qué falta [' + msg(g2).slice(MSG_REG.length, MSG_REG.length + 70) + ']')
    t.estado(await patchReq(adq, inc.folio, { forma_pago: 'tarjeta' }), 200, 'Adquisiciones cambia la forma de pago de la compra a tarjeta (sigue en cotización)')
    t.estado(await ir('adquisiciones', inc.folio, 'en_autorizacion'), 200, 'con tarjeta el mismo proveedor ya está completo: pasa a autorización')
    // incoherente tipo / forma de pago
    const incoh1 = await nueva({ prov: { id: 'o7', forma_pago: 'efectivo' }, forma: 'transferencia' })
    const g3 = await ir('adquisiciones', incoh1.folio, 'en_autorizacion')
    t.ok(g3.status === 400 && /no corresponde al proveedor «Solo nombre \(ejemplo\)»/.test(msg(g3)) && /una remisión se paga en efectivo/.test(msg(g3)), 'remisión con forma de pago transferencia: incoherente [' + msg(g3).slice(0, 110) + ']')
    const incoh2 = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, forma: 'efectivo' })
    const g4 = await ir('adquisiciones', incoh2.folio, 'en_autorizacion')
    t.ok(g4.status === 400 && /no corresponde al proveedor/.test(msg(g4)), 'factura con forma de pago efectivo: incoherente')
    t.estado(await patchReq(adq, incoh2.folio, { forma_pago: 'transferencia' }), 200, 'se corrige la forma de pago')
    t.estado(await ir('adquisiciones', incoh2.folio, 'en_autorizacion'), 200, 'y entonces pasa (factura + transferencia, proveedor completo)')
    // inactivo
    t.estado(await cxp.post('cmp_proveedores', { id: 'prv-baja', nombre_comercial: 'Proveedor de baja (ejemplo)', tipo: 'remision', forma_pago: 'efectivo' }), 201, 'apoyo: proveedor por remisión')
    const rBaja = await nueva({ prov: { id: 'prv-baja', forma_pago: 'efectivo' } })
    t.estado(await patchProv(cxp, 'prv-baja', { activo: false, motivo_baja: 'Ya no se le compra' }), 200, 'Cuentas por pagar lo da de baja (después de ligarlo a la requisición)')
    const g5 = await ir('adquisiciones', rBaja.folio, 'en_autorizacion')
    t.ok(g5.status === 400 && /«Proveedor de baja \(ejemplo\)» está dado de baja/.test(msg(g5)), 'proveedor dado de baja: no pasa a autorización [' + msg(g5).slice(0, 90) + ']')
    const rNuevoInactivo = await nueva()
    const g6 = await patchReq(adq, rNuevoInactivo.folio, { proveedor_id: 'prv-baja', forma_pago: 'efectivo' })
    t.ok(g6.status === 400 && /está dado de baja en el catálogo/.test(msg(g6)), 'un proveedor inactivo no se puede ELEGIR para una compra nueva')
    t.estado(await patchProv(cxp, 'prv-baja', { activo: true }), 200, 'apoyo: se reactiva')
    t.estado(await ir('adquisiciones', rBaja.folio, 'en_autorizacion'), 200, 'reactivado, la requisición ya puede pasar')
    // proveedor_elegido se sincroniza con el nombre comercial
    t.ok(reqFila(rBaja.folio).proveedor_elegido === 'Proveedor de baja (ejemplo)' && reqFila(rBaja.folio).proveedor_id === 'prv-baja', 'proveedor_elegido (texto) se sincroniza con el nombre comercial del proveedor')
    t.estado(await patchProv(adq, 'prv-1', { nombre_comercial: 'Papelera Centro (nuevo nombre)' }), 200, 'Adquisiciones cambia el nombre comercial')
    t.estado(await ir('adquisiciones', incoh2.folio, 'en_cotizacion', 'ajuste'), 200, 'apoyo: regresa a cotización')
    t.estado(await patchReq(adq, incoh2.folio, { notas: 'fuerza la sincronía' }), 200, 'y al volver a escribir la requisición...')
    t.ok(reqFila(incoh2.folio).proveedor_elegido === 'Papelera Centro (nuevo nombre)', '...el texto toma el nombre comercial vigente')
    await esperaError(t, A('tesoreria').rpc('cmp_cambiar_estado', { p_folio: sinProv.folio, p_a: 'en_autorizacion', p_comentario: null }), 'la compuerta no depende del rol (Tesorería ni siquiera puede pasar a autorización)', 'no puede llevar', 400)
    // permisos de columna de la requisición para el proveedor
    await esperaError(t, patchReq(fin, sinProv.folio, { proveedor_id: 'prv-1' }), 'Finanzas no elige proveedor', 'Tu rol solo puede modificar los campos de su etapa', 400)
    await esperaError(t, patchReq(cxp, sinProv.folio, { proveedor_id: 'prv-1' }), 'Cuentas por pagar tampoco', 'Tu rol solo puede modificar los campos de su etapa', 400)
    await esperaError(t, patchReq(tes, sinProv.folio, { proveedor_id: 'prv-1' }), 'ni Tesorería', 'Tu rol solo puede modificar los campos de su etapa', 400)
    t.estado(await patchReq(admin, sinProv.folio, { proveedor_id: 'prv-1', forma_pago: 'transferencia' }), 200, 'admin sí (mientras se cotiza)')
    t.ok(!(await patchReq(adq, sinProv.folio, { proveedor_id: 'no-existe' })).status.toString().startsWith('2'), 'un proveedor que no existe en el catálogo se rechaza (llave foránea)')

    // ------------------------------------------------------------------------------------------------------------------ inmutabilidad
    t.grupo('inmutabilidad: proveedor y forma de pago ya no cambian desde que se pide la autorización')
    const MSG_INM = 'ya no se pueden cambiar desde que se pide la autorización'
    const inm = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, hasta: 'en_autorizacion' })
    t.estado(await patchReq(adq, inm.folio, { proveedor_id: 'prv-tarj' }), 400, 'en autorización: Adquisiciones no cambia el proveedor')
    await esperaError(t, patchReq(adq, inm.folio, { forma_pago: 'tarjeta' }), 'ni la forma de pago', MSG_INM, 400)
    await esperaError(t, patchReq(admin, inm.folio, { proveedor_id: 'prv-tarj' }), 'ni admin', MSG_INM, 400)
    t.estado(await patchReq(adq, inm.folio, { proveedor_id: 'prv-1', forma_pago: 'transferencia', notas: 'mismos valores' }), 200, 'escribir los mismos valores no es un cambio')
    t.estado(await aprobar(inm.folio), 200, 'Finanzas autoriza por la liga')
    t.igual(estado(inm.folio), 'autorizada', 'queda autorizada')
    await esperaError(t, patchReq(adq, inm.folio, { proveedor_id: 'prv-tarj' }), 'autorizada: el proveedor ya no cambia', MSG_INM, 400)
    await esperaError(t, patchReq(adq, inm.folio, { forma_pago: 'tarjeta' }), 'ni la forma de pago', MSG_INM, 400)
    await esperaError(t, patchReq(admin, inm.folio, { forma_pago: 'efectivo' }), 'ni siquiera admin', MSG_INM, 400)
    await esperaError(t, A('admin').rpc('t2_writer', { p_tabla: 'cmp_requisiciones', p_op: 'actualizar', p_donde: { folio: inm.folio }, p_fila: { proveedor_id: 'prv-tarj' } }), 'ni por la puerta trasera (guard)', MSG_INM, 400)
    await esperaError(t, patchReq(adq, inm.folio, { proveedor_id: null }), 'ni quitarlo', MSG_INM, 400)
    t.ok(reqFila(inm.folio).proveedor_id === 'prv-1' && reqFila(inm.folio).forma_pago === 'transferencia', 'quedó el proveedor y la forma de pago aprobados')
    // en espera -> regresa a cotización: se vuelve a permitir
    const reg = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, hasta: 'en_autorizacion' })
    t.estado(await ir('adquisiciones', reg.folio, 'en_cotizacion', 'Ajuste de proveedor'), 200, 'regresa a cotización (ajuste)')
    t.estado(await patchReq(adq, reg.folio, { proveedor_id: 'prv-tarj', forma_pago: 'tarjeta' }), 200, 'y en cotización otra vez se puede cambiar el proveedor y la forma de pago')
    t.estado(await ir('adquisiciones', reg.folio, 'en_autorizacion'), 200, 'y vuelve a pasar la compuerta con el proveedor nuevo')
    // del lado de la API de requisiciones: la forma de pago acepta «tarjeta»
    t.ok(reqFila(reg.folio).forma_pago === 'tarjeta', 'cmp_requisiciones.forma_pago admite «tarjeta»')
    t.ok(/check|CHECK/.test(dir(`UPDATE cmp_requisiciones SET forma_pago = 'cheque' WHERE folio = ${sq(reg.folio)}`)), 'pero no valores fuera de efectivo / transferencia / tarjeta')

    // ------------------------------------------------------------------------------------------------------------------ ruteo
    t.grupo('ruteo EFECTIVO -> Tesorería (flujo de caja chica sin cambios)')
    t.estado(await cxp.post('cmp_proveedores', { id: 'prv-rem', nombre_comercial: 'Tlapalería por remisión (ejemplo)', tipo: 'remision', forma_pago: 'efectivo' }), 201, 'apoyo: proveedor por remisión')
    const ef = await nueva({ prov: { id: 'prv-rem', forma_pago: 'efectivo' }, hasta: 'en_autorizacion' })
    const rAut = await aprobar(ef.folio)
    t.ok(rAut.status === 200 && rAut.json.estado === 'autorizada' && rAut.json.mensaje === 'Autorizada. Se solicitó el dinero a Tesorería.', 'autorizada por la liga: el mensaje habla de Tesorería')
    t.igual(avisos(ef.folio, 'tesoreria_fondos'), ['tesoreria@ejemplo.mx'], 'aviso tesoreria_fondos a Tesorería')
    t.igual(avisos(ef.folio, 'pago_pendiente'), [], 'y NINGÚN pago_pendiente a Cuentas por pagar')
    t.ok(/Solicitud automática de fondos/.test(env.sql(`SELECT notas FROM cmp_dinero WHERE folio = ${sq(ef.folio)} AND tipo = 'solicitud'`)[0].notas), 'la solicitud de dinero dice «fondos»')
    await esperaError(t, ir('cuentas_por_pagar', ef.folio, 'fondeada'), 'Cuentas por pagar NO fondea una compra de efectivo', 'Esta compra se paga en efectivo: la entrega la registra Tesorería', 400)
    t.estado(await cxp.post('cmp_dinero', { id: 'di-ef-cxp', folio: ef.folio, tipo: 'entrega_efectivo', monto: 1500 }), 403, 'Cuentas por pagar NO registra entrega de efectivo (política: 403)')
    t.estado(await cxp.post('cmp_dinero', { id: 'di-ef-cxp2', folio: ef.folio, tipo: 'transferencia', monto: 1500, archivo_url: 'comprobante.pdf', referencia: 'R-1' }), 400, 'ni una transferencia sobre una compra de efectivo (guard: 400 por la forma de pago)')
    await esperaError(t, tes.post('cmp_dinero', { id: 'di-ef-t1', folio: ef.folio, tipo: 'transferencia', monto: 1500, archivo_url: 'comprobante.pdf', referencia: 'R-2' }), 'Tesorería no registra una transferencia de una compra de efectivo (guard: la forma de pago manda)', 'Esta compra se paga en efectivo', 400)
    await esperaError(t, ir('tesoreria', ef.folio, 'fondeada'), 'Tesorería no fondea sin haber registrado la entrega', 'Tesorería aún no registra la entrega del dinero', 400)
    t.estado(await tes.post('cmp_dinero', { id: 'di-ef-1', folio: ef.folio, tipo: 'entrega_efectivo', monto: 1500, folio_caja_chica: 'CC-001', familia_gasto: 'Limpieza', receptor: 'Solicitante 0' }), 201, 'Tesorería registra la entrega de efectivo')
    t.estado(await patchReq(tes, ef.folio, { folio_caja_chica: 'CC-001', familia_gasto: 'Limpieza', receptor_efectivo: 'Solicitante 0', forma_pago: 'efectivo' }), 200, 'y sus datos de caja (la forma de pago, sin cambio, no estorba)')
    t.estado(await ir('tesoreria', ef.folio, 'fondeada', 'Efectivo entregado'), 200, 'Tesorería lleva la requisición a fondeada')
    t.igual(estado(ef.folio), 'fondeada', 'fondeada')

    t.grupo('ruteo TRANSFERENCIA -> Cuentas por pagar')
    const tr = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, hasta: 'en_autorizacion' })
    const rTr = await aprobar(tr.folio)
    t.ok(rTr.status === 200 && rTr.json.estado === 'autorizada' && rTr.json.mensaje === 'Autorizada. Se envió el pago a Cuentas por pagar.', 'autorizada por la liga: el mensaje habla de Cuentas por pagar')
    t.igual(avisos(tr.folio, 'pago_pendiente'), ['cuentas@ejemplo.mx'], 'aviso pago_pendiente SOLO a Cuentas por pagar')
    t.igual(avisos(tr.folio, 'tesoreria_fondos'), [], 'y NINGÚN tesoreria_fondos a Tesorería')
    const np = env.sql(`SELECT para_nombre, asunto, cuerpo_html, tipo, estado FROM cmp_notificaciones WHERE requisicion_id = ${sq(tr.folio)} AND tipo = 'pago_pendiente'`)[0]
    t.ok(np.estado === 'pendiente' && np.para_nombre === 'Cuentas por pagar Demo' && np.asunto === `Pago pendiente · ${tr.folio}` && /Transferencia/.test(np.cuerpo_html) && /Papelera/.test(np.cuerpo_html) && /PCE010101AB1/.test(np.cuerpo_html), 'el correo trae folio, monto, forma de pago y proveedor (nombre y RFC)')
    t.ok(!new RegExp(CLABE_OK).test(np.cuerpo_html) && !/Av\. Ejemplo|Calle Ejemplo/.test(np.cuerpo_html), 'pero NUNCA la CLABE ni la dirección fiscal')
    t.ok(/Solicitud automática de pago/.test(env.sql(`SELECT notas FROM cmp_dinero WHERE folio = ${sq(tr.folio)} AND tipo = 'solicitud'`)[0].notas), 'la solicitud automática dice «pago»')
    t.ok(avisos(tr.folio, 'estado_comprador').length === 1 && /Cuentas por pagar recibió la solicitud de pago/.test(env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(tr.folio)} AND tipo = 'estado_comprador'`)[0].cuerpo_html), 'y a Adquisiciones se le dice que el pago está en Cuentas por pagar')
    await esperaError(t, ir('tesoreria', tr.folio, 'fondeada'), 'Tesorería NO fondea una compra por transferencia', 'el pago lo registra Cuentas por pagar, no Tesorería', 400)
    await esperaError(t, tes.post('cmp_dinero', { id: 'di-tr-t1', folio: tr.folio, tipo: 'transferencia', monto: 1500, archivo_url: 'comprobante.pdf', referencia: 'R-1' }), 'Tesorería NO registra la transferencia', 'permiso', 403)
    await esperaError(t, tes.post('cmp_dinero', { id: 'di-tr-t2', folio: tr.folio, tipo: 'entrega_efectivo', monto: 1500 }), 'ni entrega efectivo de una compra por transferencia', 'Esta compra se paga por transferencia', 400)
    await esperaError(t, ir('cuentas_por_pagar', tr.folio, 'fondeada'), 'sin pago registrado no se puede fondear', 'Cuentas por pagar aún no registra la transferencia', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-tr-x1', folio: tr.folio, tipo: 'transferencia', monto: 1500 }), 'la transferencia exige su referencia', 'referencia de la transferencia', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-tr-x2', folio: tr.folio, tipo: 'pago_tarjeta', monto: 1500, archivo_url: 'comprobante.pdf', referencia: '1234' }), 'un pago con tarjeta no es de una compra por transferencia', 'se paga por transferencia', 400)
    t.igual(env.sql(`SELECT COUNT(*) c FROM cmp_dinero WHERE folio = ${sq(tr.folio)} AND tipo <> 'solicitud'`)[0].c, '0', 'ningún rechazo dejó movimientos')
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-tr-x3', folio: tr.folio, tipo: 'transferencia', monto: 1500, referencia: 'SPEI-1' }), 'la transferencia exige su comprobante', 'comprobante del pago', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-tr-x4', folio: tr.folio, tipo: 'transferencia', monto: 1500, folio_caja_chica: 'SPEI-1', archivo_url: 'x' }), 'folio_caja_chica NO sustituye a la referencia', 'referencia de la transferencia', 400)
    const sub = await cxp.upload('inventario-facturas', `pagos/${tr.folio}/comprobante.pdf`, PDF, 'comprobante.pdf', 'application/pdf')
    t.estado(sub, 201, 'Cuentas por pagar sube el comprobante del pago al bucket inventario-facturas')
    t.estado(await tes.upload('inventario-facturas', `pagos/${tr.folio}/otro.pdf`, PDF, 'otro.pdf', 'application/pdf'), 201, 'Tesorería sube su comprobación del gasto en efectivo al mismo bucket')
    t.estado(await A('solicitante').upload('inventario-facturas', 'pagos/x/c.pdf', PDF, 'c.pdf', 'application/pdf'), 403, 'ni un solicitante')
    const pago = await cxp.post('cmp_dinero', { id: 'di-tr-1', folio: tr.folio, tipo: 'transferencia', monto: 1500, referencia: 'SPEI-000123', archivo_url: sub.json.url ?? sub.json.path ?? 'x', notas: 'Pago a proveedor', fecha: '2026-11-03T15:00:00.000Z' })
    t.estado(pago, 201, 'Cuentas por pagar registra la transferencia (referencia, fecha y comprobante)')
    const mov = env.sql("SELECT tipo, monto, referencia, registrado_por, archivo_url, fecha FROM cmp_dinero WHERE id = 'di-tr-1'")[0]
    t.ok(mov.tipo === 'transferencia' && Number(mov.monto) === 1500 && mov.referencia === 'SPEI-000123' && mov.registrado_por === 'Usuario cuentas_por_pagar' && /pagos/.test(mov.archivo_url) && /^2026-11-03 15:00:00/.test(mov.fecha), 'queda tipo, monto, referencia (columna referencia, no folio_caja_chica), fecha, comprobante (archivo_url) y quién lo registró')
    t.estado(await patchReq(cxp, tr.folio, { estado: 'fondeada' }), 200, 'Cuentas por pagar lleva la requisición a fondeada (también por la API de requisiciones: solo estado)')
    t.igual(estado(tr.folio), 'fondeada', 'fondeada')
    await esperaError(t, ir('cuentas_por_pagar', tr.folio, 'comprada'), 'Cuentas por pagar no registra la compra (es de Adquisiciones)', 'no puede llevar', 400)
    t.estado(await ir('adquisiciones', tr.folio, 'comprada'), 400, 'y sin compra registrada Adquisiciones tampoco (el resto del ciclo no cambió)')

    t.grupo('ruteo TARJETA -> Cuentas por pagar (últimos 4 dígitos, nunca el número completo)')
    const ta = await nueva({ prov: { id: 'prv-tarj', forma_pago: 'tarjeta' }, hasta: 'autorizada' })
    t.igual(avisos(ta.folio, 'pago_pendiente'), ['cuentas@ejemplo.mx'], 'autorizada: pago_pendiente a Cuentas por pagar')
    t.igual(avisos(ta.folio, 'tesoreria_fondos'), [], 'sin aviso a Tesorería')
    await esperaError(t, ir('tesoreria', ta.folio, 'fondeada'), 'Tesorería no fondea una compra con tarjeta', 'Cuentas por pagar', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-ta-1', folio: ta.folio, tipo: 'pago_tarjeta', monto: 1500 }), 'sin los 4 dígitos no se registra', 'últimos 4 dígitos de la tarjeta', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-ta-2', folio: ta.folio, tipo: 'pago_tarjeta', monto: 1500, archivo_url: 'comprobante.pdf', referencia: '4111111111111111' }), 'el número completo de la tarjeta se rechaza', 'solo los últimos 4 dígitos', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-ta-3', folio: ta.folio, tipo: 'pago_tarjeta', monto: 1500, archivo_url: 'comprobante.pdf', referencia: '42a2' }), 'ni algo que no sean 4 números', 'registra solo los últimos 4 dígitos', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-ta-4', folio: ta.folio, tipo: 'pago_tarjeta', monto: 1500, archivo_url: 'comprobante.pdf', referencia: '4242', notas: 'Tarjeta 4111 1111 1111 1111 vence 12/29' }), 'ni escondido en las notas (número con espacios que pasa Luhn)', 'número de tarjeta completo', 400)
    await esperaError(t, cxp.post('cmp_dinero', { id: 'di-ta-5', folio: ta.folio, tipo: 'transferencia', monto: 1500, archivo_url: 'comprobante.pdf', referencia: 'R-9' }), 'una transferencia no es de una compra con tarjeta', 'se paga con tarjeta', 400)
    t.estado(await cxp.post('cmp_dinero', { id: 'di-ta-6', folio: ta.folio, tipo: 'pago_tarjeta', monto: 1500, archivo_url: 'comprobante.pdf', referencia: '4242', notas: 'Folio de operación 20261103123456 (no es una tarjeta)' }), 201, 'con 4 dígitos (y un número largo que NO es una tarjeta: no pasa Luhn) se registra')
    t.ok(env.sql("SELECT tipo FROM cmp_dinero WHERE id = 'di-ta-6'")[0].tipo === 'pago_tarjeta', 'el CHECK de cmp_dinero.tipo acepta «pago_tarjeta»')
    t.estado(await ir('cuentas_por_pagar', ta.folio, 'fondeada'), 200, 'Cuentas por pagar fondea la compra con tarjeta')
    t.estado(await ir('admin', tr.folio, 'cancelada', 'Prueba de cancelación'), 200, 'apoyo: admin puede cancelar')
    // el pago de un tipo no sirve para fondear otra forma de pago (Reglas::requisitosEstado)
    const cruz = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, hasta: 'autorizada' })
    env.sql(`INSERT INTO cmp_dinero (id, folio, tipo, monto, folio_caja_chica) VALUES ('di-cruz', ${sq(cruz.folio)}, 'entrega_efectivo', 10, 'CC')`)
    await esperaError(t, ir('admin', cruz.folio, 'fondeada'), 'una entrega de efectivo NO fondea una compra por transferencia (ni siquiera para admin)', 'Cuentas por pagar aún no registra la transferencia', 400)
    t.estado(await ir('admin', cruz.folio, 'cancelada', 'Prueba'), 200, 'apoyo: cancelada')

    // ------------------------------------------------------------------------------------------------------------------ RPC pública
    t.grupo('RPC pública cmp_ver_para_aprobar: proveedor (sin CLABE ni dirección) y seguimiento sin proveedor')
    const v1 = await nueva({ prov: { id: 'prv-1', forma_pago: 'transferencia' }, hasta: 'en_autorizacion' })
    const ver = await anon.rpc('cmp_ver_para_aprobar', { p_token: token(v1.folio) })
    t.estado(ver, 200, 'la liga se abre sin sesión')
    t.igual(ver.json.proveedor, { nombreComercial: 'Papelera Centro (nuevo nombre)', razonSocial: 'Papelera del Centro SA de CV (corregida)', rfc: 'PCE010101AB1', tipo: 'factura', formaPago: 'transferencia', destino: 'cuentas_por_pagar' }, 'proveedor {nombreComercial, razonSocial, rfc, tipo, formaPago, destino}: factura por transferencia -> Cuentas por pagar')
    t.igual(Object.keys(ver.json.proveedor).sort(), ['destino', 'formaPago', 'nombreComercial', 'razonSocial', 'rfc', 'tipo'], 'exactamente esas claves')
    t.ok(!ver.texto.includes(CLABE_OK) && !/clabe/i.test(ver.texto) && !/Calle Ejemplo|Av\. Ejemplo|direccion_fiscal|direccionFiscal/.test(ver.texto), 'la respuesta pública NO contiene la CLABE ni la dirección fiscal')
    const v2 = await nueva({ prov: { id: 'prv-tarj', forma_pago: 'tarjeta' }, hasta: 'en_autorizacion' })
    const ver2 = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(v2.folio) })).json
    t.ok(ver2.proveedor.formaPago === 'tarjeta' && ver2.proveedor.destino === 'cuentas_por_pagar' && ver2.proveedor.tipo === 'factura', 'con tarjeta: destino Cuentas por pagar')
    const v3 = await nueva({ prov: { id: 'prv-rem', forma_pago: 'efectivo' }, hasta: 'en_autorizacion' })
    const ver3 = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(v3.folio) })).json
    t.igual(ver3.proveedor, { nombreComercial: 'Tlapalería por remisión (ejemplo)', razonSocial: null, rfc: null, tipo: 'remision', formaPago: 'efectivo', destino: 'tesoreria' }, 'remisión en efectivo -> destino Tesorería (los datos opcionales que no se capturaron, null)')
    env.sql(`UPDATE cmp_requisiciones SET proveedor_id = NULL WHERE folio = ${sq(v3.folio)}`)
    const ver4 = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(v3.folio) })).json
    t.ok('proveedor' in ver4 && ver4.proveedor === null && ver4.proveedorElegido === 'Tlapalería por remisión (ejemplo)', 'una requisición sin proveedor del catálogo (anterior a esta función): proveedor = null, y sigue el texto proveedorElegido')
    t.ok(ver4.monto === 1500 && Array.isArray(ver4.cotizaciones), 'el resto de la liga no cambió')
    // el seguimiento del solicitante no expone nada del proveedor
    const rq = reqFila(v1.folio)
    const seg = await anon.rpc('cmp_consultar_requisicion', { p_folio: v1.folio, p_token: rq.token })
    t.estado(seg, 200, 'seguimiento público por folio + token')
    t.igual(Object.keys(seg.json).sort(), ['area', 'creada', 'estado', 'folio', 'historial', 'partidas', 'sucursales', 'solicitante', 'urgencia'].sort(), 'solo las claves de siempre')
    t.ok(!/Papelera|PCE010101AB1|clabe|proveedor/i.test(seg.texto), 'nada del proveedor (ni nombre, ni RFC, ni CLABE)')

    // ------------------------------------------------------------------------------------------------------------------ rol nuevo
    t.grupo('rol cuentas_por_pagar: cuentas, directorio y lo que NO puede')
    const nu = env.usuario(['crear', 'cxp2', '--nombre=Cuentas Dos', '--rol=cuentas_por_pagar'], 'Clave-Cuentas-123456')
    t.ok(nu.status === 0 && /rol cuentas_por_pagar/.test(nu.out), 'dga:usuario crear acepta el rol cuentas_por_pagar')
    t.ok(env.usuario(['rol', 'cxp2', 'tesoreria']).status === 0 && env.usuario(['rol', 'cxp2', 'cuentas_por_pagar']).status === 0, 'y dga:usuario rol cambia hacia y desde ese rol')
    t.ok(env.usuario(['crear', 'cxp3', '--nombre=X', '--rol=cuentas'], 'Clave-Cuentas-123456').status === 1, 'un rol inventado se sigue rechazando')
    t.ok(/cuentas_por_pagar/.test(env.usuario(['listar']).out), 'dga:usuario listar lo muestra')
    const dg = env.artisan(['dga:diagnostico'])
    t.ok(/Cuentas por pagar: 2 cuenta\(s\) y 1 participante\(s\) con el rol cuentas_por_pagar/.test(dg.out), 'dga:diagnostico cuenta cuentas y participantes de Cuentas por pagar')
    env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-cxp'")
    t.ok(/Cuentas por pagar incompleto/.test(env.artisan(['dga:diagnostico']).out), '...y avisa si no queda ningún participante activo con ese rol')
    env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-cxp'")
    const login = await anon.raw('POST', '/api/auth/login', { json: { username: 'cuentas_por_pagar', password: 'Prueba-cuentas_por_pagar-123456' } })
    t.ok(login.status === 200 && login.json.user.role === 'cuentas_por_pagar', 'el login devuelve role = cuentas_por_pagar')
    // el rol de proceso del directorio lo administra Dirección
    t.ok((await A('talento').post('cmp_participantes', { id: 'p-x1', nombre: 'X', correo: 'x1@ejemplo.mx', roles: ['cuentas_por_pagar'] })).status === 400, 'Talento NO asigna el rol cuentas_por_pagar (lo administra Dirección)')
    t.estado(await admin.post('cmp_participantes', { id: 'p-x2', nombre: 'X2', correo: 'x2@ejemplo.mx', roles: ['cuentas_por_pagar'] }), 201, 'admin sí')
    // lo que Cuentas por pagar no hace
    for (const [tabla, cuerpo] of [['cmp_cotizaciones', { id: 'zz', folio: sinProv.folio, proveedor: 'x' }], ['cmp_partidas', { id: 'zz', folio: sinProv.folio, num: 9, categoria_id: 'cat-limpieza', producto: 'x', cantidad: 1 }], ['cmp_compras', { id: 'zz', folio: sinProv.folio }], ['cmp_config', { clave: 'zz', valor: 1 }]]) {
      t.estado(await cxp.post(tabla, cuerpo), 403, `cuentas por pagar NO escribe en ${tabla}`)
    }
    t.estado(await cxp.get('cmp_cotizaciones'), 403, 'ni lee las cotizaciones (precios de los demás proveedores)')
    t.estado(await cxp.get('inv_bitacora', 'limit=1'), 403, 'ni la bitácora')
    t.estado(await cxp.get('cmp_tokens'), 403, 'ni las ligas')
    for (const tabla of ['cmp_requisiciones', 'cmp_partidas', 'cmp_dinero', 'cmp_aprobaciones', 'cmp_historial', 'cmp_compras', 'cmp_participantes']) t.estado(await cxp.get(tabla, 'limit=1'), 200, `cuentas por pagar lee ${tabla} (su cola de pagos)`)
    t.estado(await cxp.post('cmp_aprobaciones', { id: 'ap-cxp', folio: v1.folio, nivel: 'finanzas', decision: 'aprobada', via: 'app' }), 403, 'y no aprueba compras')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
