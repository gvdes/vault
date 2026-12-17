// Guards de Compras por la API genérica (REST) y por la base: columnas permitidas por rol, campos inmutables, monto autorizado,
// estados por PATCH directo, historial al crear por REST, catálogos y configuración, triggers de defensa en profundidad (m201).
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t28-compras-guards-rest')
  const env = await entorno('t28', { usuariosExtra: [['finA', 'finanzas']] })
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', roles: ['solicitante'] },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', roles: ['finanzas'] },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', roles: ['tesoreria'] },
    ])
    ligar(env, 'finA', 'p-f1')
    let seq = 0
    async function nueva(hasta = 'recibida', monto = 1000) {
      seq++
      const f = (await x.crear({ solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 2 }] })).folio
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(f)}`)[0].id
      const orden = ['recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada']
      if (orden.indexOf(hasta) >= 1) {
        await x.cambiar('adquisiciones', f, 'en_cotizacion')
        await adq.post('cmp_cotizaciones', { id: 'k' + seq, folio: f, proveedor: 'Prov', elegida: true })
        await adq.post('cmp_cotizacion_items', { cotizacion_id: 'k' + seq, partida_id: part, precio_unitario: monto / 2 })
      }
      if (orden.indexOf(hasta) >= 2) {
        await x.cambiar('adquisiciones', f, 'en_autorizacion')
        await adq.rpc('cmp_solicitar_autorizacion', { p_folio: f, p_nivel: 'finanzas', p_asunto: 'a', p_html: '{{LIGA_APROBAR}}' })
      }
      if (orden.indexOf(hasta) >= 3) {
        const tk = env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(f)} LIMIT 1`)[0].token
        await anon.rpc('cmp_aprobar_por_token', { p_token: tk, p_decision: 'aprobada', p_comentario: null })
      }
      return { folio: f, part }
    }
    const patch = (u, folio, body) => A(u).patch('cmp_requisiciones', `folio=eq.${folio}`, body)

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Columnas que cada rol puede modificar en una requisición')
    {
      const r = await nueva('recibida')
      const MSG = 'Tu rol solo puede modificar los campos de su etapa en la requisición.'
      // admin y adquisiciones: cualquier columna de negocio
      t.estado(await patch('adquisiciones', r.folio, { notas: 'n1', proveedor_elegido: 'X', urgencia: 'urgente', excepcion_cotizaciones: 'Único proveedor', para_quien: 'Z' }), 200, 'adquisiciones edita notas, proveedor, urgencia, excepción')
      t.estado(await patch('admin', r.folio, { notas: 'n2', area: 'Otra' }), 200, 'admin también')
      // finanzas: solo estado, monto_autorizado, requiere_*
      await esperaError(t, patch('finanzas', r.folio, { notas: 'x' }), 'finanzas no edita notas', MSG, 400)
      await esperaError(t, patch('finanzas', r.folio, { proveedor_elegido: 'x' }), 'finanzas no edita el proveedor', MSG, 400)
      await esperaError(t, patch('finanzas', r.folio, { forma_pago: 'transferencia' }), 'finanzas no toca la forma de pago', MSG, 400)
      await esperaError(t, patch('finanzas', r.folio, { monto_autorizado: 1, notas: 'x' }), 'ni mezclando una columna permitida con una prohibida', MSG, 400)
      // tesorería: datos de caja. CAMBIO DE DISEÑO (catálogo de proveedores): la forma de pago ya no la cambia Tesorería (la fija Adquisiciones con el
      // proveedor y es inmutable desde la autorización); antes: 'tesorería edita forma de pago y datos de caja' -> 200.
      t.estado(await patch('tesoreria', r.folio, { familia_gasto: 'Limpieza', folio_caja_chica: 'CC', receptor_efectivo: 'Mau' }), 200, 'tesorería edita los datos de caja')
      await esperaError(t, patch('tesoreria', r.folio, { forma_pago: 'transferencia' }), 'tesorería ya no cambia la forma de pago', MSG, 400)
      await esperaError(t, patch('cuentas_por_pagar', r.folio, { forma_pago: 'tarjeta' }), 'cuentas por pagar tampoco', MSG, 400)
      await esperaError(t, patch('cuentas_por_pagar', r.folio, { familia_gasto: 'x' }), 'ni los datos de caja (solo lleva la requisición a fondeada)', MSG, 400)
      await esperaError(t, patch('tesoreria', r.folio, { notas: 'x' }), 'tesorería no edita notas', MSG, 400)
      await esperaError(t, patch('tesoreria', r.folio, { monto_autorizado: 1 }), 'ni el monto', MSG, 400)
      // operadores: solo estado
      for (const u of ['capturista', 'mantenimiento']) await esperaError(t, patch(u, r.folio, { notas: 'x' }), `${u} no edita notas`, MSG, 400)
      for (const u of ['solicitante', 'talento']) t.estado(await patch(u, r.folio, { notas: 'x' }), 403, `${u}: la API ni siquiera le deja modificar requisiciones`)
      t.estado(await anon.patch('cmp_requisiciones', `folio=eq.${r.folio}`, { notas: 'x' }), 401, 'anónimo: 401')
      // sin cambios reales: sigue pasando por los guards pero no falla
      t.estado(await patch('finanzas', r.folio, { urgencia: 'urgente' }), 200, 'un valor igual al actual no cuenta como cambio (finanzas)')
      t.ok(env.sql(`SELECT notas FROM cmp_requisiciones WHERE folio = ${sq(r.folio)}`)[0].notas === 'n2', 'las notas siguen como las dejó admin')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Campos inmutables y monto autorizado')
    {
      const r = await nueva('en_autorizacion', 6000)
      const row = (await adq.get('cmp_requisiciones', `folio=eq.${r.folio}`)).json[0]
      const INM = 'El folio, el token, el solicitante y la fecha de creación no se pueden modificar.'
      await esperaError(t, patch('adquisiciones', r.folio, { token: 'otro' }), 'el token no se modifica', INM, 400)
      await esperaError(t, patch('adquisiciones', r.folio, { solicitante_nombre: 'Otro' }), 'ni el nombre del solicitante', INM, 400)
      await esperaError(t, patch('admin', r.folio, { solicitante_correo: 'x@x.mx' }), 'ni su correo (ni siquiera admin)', INM, 400)
      await esperaError(t, patch('admin', r.folio, { solicitante_id: 'p-mau' }), 'ni su id', INM, 400)
      await esperaError(t, patch('admin', r.folio, { created_at: '2020-01-01T00:00:00Z' }), 'ni la fecha de creación', INM, 400)
      const pk = await patch('admin', r.folio, { folio: 'REQ-20200101-000000' })
      t.ok(pk.status === 400 && /clave primaria/.test(msg(pk)), 'ni la clave primaria (la API lo rechaza)')
      t.ok((await adq.get('cmp_requisiciones', `folio=eq.${r.folio}`)).json[0].token === row.token, 'el token sigue igual')
      // monto autorizado = el de la cotización elegida
      await esperaError(t, patch('finanzas', r.folio, { monto_autorizado: 5999.99 }), 'el monto autorizado debe ser el de la cotización', 'El monto autorizado debe ser el de la cotización elegida.', 400)
      t.estado(await patch('finA', r.folio, { monto_autorizado: 3000 }), 400, 'el monto de la cotización elegida son 3,000×2 = 6,000: 3,000 no sirve')
      t.estado(await patch('finA', r.folio, { monto_autorizado: 6000 }), 200, 'el monto exacto sí')
      await esperaError(t, patch('finA', r.folio, { monto_autorizado: null }), 'ni vaciarlo una vez fijado', 'El monto autorizado debe ser el de la cotización elegida.', 400)
      t.estado(await patch('finA', r.folio, { monto_autorizado: 6000.0, requiere_direccion: true }), 200, 'finanzas puede marcar requiere_direccion')
      // un PATCH de otra columna con el monto ya fijado no vuelve a validar el monto
      t.estado(await patch('adquisiciones', r.folio, { notas: 'x' }), 200, 'otro cambio posterior no revalida el monto')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Estados por PATCH directo (misma regla que cmp_cambiar_estado)')
    {
      const r = await nueva('recibida')
      await esperaError(t, patch('adquisiciones', r.folio, { estado: 'autorizada' }), 'transición ilegal', 'Transición de estado no permitida: recibida → autorizada.', 400)
      await esperaError(t, patch('tesoreria', r.folio, { estado: 'en_cotizacion' }), 'rol sin permiso para ese estado', 'Tu rol (tesoreria) no puede llevar la requisición al estado "en_cotizacion".', 400)
      await esperaError(t, patch('adquisiciones', r.folio, { estado: 'cancelada' }), 'cancelar por PATCH exige motivo (no hay forma de mandarlo)', 'Escribe el motivo', 400)
      t.estado(await patch('adquisiciones', r.folio, { estado: 'en_cotizacion' }), 200, 'recibida → en_cotizacion por PATCH')
      const h = env.sql(`SELECT de_estado, a_estado, usuario, comentario FROM cmp_historial WHERE folio = ${sq(r.folio)} ORDER BY fecha, id`)
      t.ok(h.length === 2 && h[1].de_estado === 'recibida' && h[1].a_estado === 'en_cotizacion' && h[1].usuario === 'Usuario adquisiciones' && h[1].comentario === null, 'el historial también se sella por PATCH, con el usuario de la sesión')
      await esperaError(t, patch('adquisiciones', r.folio, { estado: 'en_autorizacion' }), 'sin cotización elegida', 'Elige una cotización ganadora antes de enviar a autorización.', 400)
      const ut = env.sql(`SELECT updated_at u, created_at c FROM cmp_requisiciones WHERE folio = ${sq(r.folio)}`)[0]
      t.ok(ut.u > ut.c, 'updated_at se actualiza con cada cambio')
      t.estado(await x.cambiar('adquisiciones', r.folio, 'en_espera', 'Pausa'), 200, 'en espera (RPC)')
      t.estado(await patch('adquisiciones', r.folio, { estado: 'recibida' }), 200, 'en_espera → recibida (PATCH)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(r.folio)}`) === 4, 'historial: recibida, en_cotizacion, en_espera, recibida')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Alta por REST (operadores) y partidas congeladas')
    {
      const f = 'REQ-20300101-000001'
      const fila = { folio: f, solicitante_id: 'p-ana', solicitante_nombre: 'Ana Demo', solicitante_correo: 'ana@ejemplo.mx', token: 'a'.repeat(64) }
      await esperaError(t, A('finanzas').post('cmp_requisiciones', fila), 'finanzas no da de alta requisiciones', 'permiso', 403)
      await esperaError(t, adq.post('cmp_requisiciones', { ...fila, folio: 'REQ-1' }), 'el folio debe tener el formato REQ-AAAAMMDD-######', 'regla de la base', 400)
      await esperaError(t, adq.post('cmp_requisiciones', { ...fila, urgencia: 'ya' }), 'urgencia solo normal o urgente', 'regla de la base', 400)
      await esperaError(t, adq.post('cmp_requisiciones', { ...fila, solicitante_id: 'nadie' }), 'el solicitante debe existir', 'Referencia inválida', 409)
      t.estado(await A('capturista').post('cmp_requisiciones', fila), 201, 'el operador (capturista) sí da de alta una requisición')
      const h = env.sql(`SELECT de_estado, a_estado, usuario, comentario FROM cmp_historial WHERE folio = ${sq(f)}`)
      t.ok(h.length === 1 && h[0].a_estado === 'recibida' && h[0].usuario === 'Ana Demo' && h[0].comentario === 'Requisición creada', 'se sella el historial inicial a nombre del solicitante (sin correos: eso solo lo hace la RPC pública)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(f)}`) === 0, 'el alta por REST no encola correos (igual que en Postgres)')
      await esperaError(t, adq.post('cmp_requisiciones', { ...fila, folio: 'REQ-20300101-000002' }), 'el token es único', 'Ya existe un registro', 409)
      t.estado(await A('capturista').post('cmp_partidas', { id: f + '-P1', folio: f, num: 1, categoria_id: 'cat-limpieza', producto: 'X', cantidad: 1 }), 201, 'el operador agrega partidas mientras se arma')
      await esperaError(t, adq.post('cmp_partidas', { id: f + '-P2', folio: f, num: 1, categoria_id: 'cat-limpieza', producto: 'Y', cantidad: 1 }), 'el número de partida es único por folio', 'Ya existe un registro', 409)
      await esperaError(t, adq.post('cmp_partidas', { id: f + '-P3', folio: f, num: 3, categoria_id: 'cat-limpieza', producto: 'Y', cantidad: 0 }), 'la cantidad es > 0', 'regla de la base', 400)
      t.estado(await adq.patch('cmp_partidas', `id=eq.${f}-P1`, { cantidad: 5 }), 200, 'Adquisiciones edita la partida')
      await esperaError(t, A('capturista').patch('cmp_partidas', `id=eq.${f}-P1`, { cantidad: 9 }), 'el operador no edita partidas ya creadas', 'permiso', 403)
      // al salir de cotización, las partidas se congelan
      const r = await nueva('en_autorizacion')
      await esperaError(t, adq.post('cmp_partidas', { id: r.folio + '-P9', folio: r.folio, num: 9, categoria_id: 'cat-limpieza', producto: 'Tarde', cantidad: 1 }), 'no se agregan partidas en autorización', 'ya no admite cambios en partidas ni cotizaciones (estado: en_autorizacion)', 400)
      await esperaError(t, adq.patch('cmp_partidas', `id=eq.${r.part}`, { cantidad: 99 }), 'ni se editan', 'ya no admite cambios', 400)
      await esperaError(t, A('admin').rpc('t2_writer', { p_tabla: 'cmp_partidas', p_op: 'actualizar', p_donde: { id: r.part }, p_fila: { producto: 'Otro' } }), 'ni por la puerta trasera', 'ya no admite cambios', 400)
      const sd = env.sql(`UPDATE cmp_partidas SET producto = 'Directo' WHERE id = ${sq(r.part)}`, { ignorarError: true })
      t.ok(/ya no admite cambios en partidas ni cotizaciones/.test(sd.error), 'ni escribiendo directo en la base')
      const sd2 = env.sql(`INSERT INTO cmp_cotizacion_items (cotizacion_id, partida_id, precio_unitario) VALUES ('k${seq}', ${sq(r.part)}, 1)`, { ignorarError: true })
      t.ok(/Duplicate|ya no admite/.test(sd2.error), 'ni precios nuevos directo en la base (o ya existían)')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Triggers de defensa en profundidad (m201): escribiendo directo en la base')
    {
      const r = await nueva('en_autorizacion')
      const dir = (sql) => env.sql(sql, { ignorarError: true }).error
      t.ok(/inmutable|no se pueden modificar/.test(dir(`UPDATE cmp_requisiciones SET token = 'x' WHERE folio = ${sq(r.folio)}`)), 'requisiciones: el token no cambia')
      t.ok(/no se pueden modificar/.test(dir(`UPDATE cmp_requisiciones SET solicitante_nombre = 'x' WHERE folio = ${sq(r.folio)}`)), 'ni el solicitante')
      t.ok(/Transición de estado no permitida: en_autorizacion → fondeada\./.test(dir(`UPDATE cmp_requisiciones SET estado = 'fondeada' WHERE folio = ${sq(r.folio)}`)), 'solo transiciones legales (en_autorizacion → fondeada no existe)')
      t.ok(dir(`UPDATE cmp_requisiciones SET estado = 'en_cotizacion' WHERE folio = ${sq(r.folio)}`) === '', 'una transición legal sí pasa (la base no replica los requisitos de datos: eso es de la aplicación)')
      await x.cambiar('adquisiciones', r.folio, 'en_cotizacion')
      t.ok(/Solo se registran aprobaciones/.test(dir(`INSERT INTO cmp_aprobaciones (id, folio, nivel, decision, aprobador_nombre, via) VALUES ('d2', ${sq(r.folio)}, 'finanzas', 'aprobada', 'x', 'correo')`)), 'aprobaciones: solo en autorización o tras la compra')
      const r2 = await nueva('en_autorizacion')
      t.ok(/Solo Finanzas decide/.test(dir(`INSERT INTO cmp_aprobaciones (id, folio, nivel, decision, aprobador_nombre, via) VALUES ('d3', ${sq(r2.folio)}, 'ceo', 'aprobada', 'x', 'correo')`)), 'aprobaciones: nivel ceo no existe como voto')
      t.ok(/comentario es obligatorio/.test(dir(`INSERT INTO cmp_aprobaciones (id, folio, nivel, decision, aprobador_nombre, via) VALUES ('d4', ${sq(r2.folio)}, 'finanzas', 'rechazada', 'x', 'correo')`)), 'aprobaciones: rechazo sin comentario')
      t.ok(/Requisición no encontrada/.test(dir(`INSERT INTO cmp_aprobaciones (id, folio, nivel, decision, aprobador_nombre, via) VALUES ('d5', 'REQ-00000000-000000', 'finanzas', 'aprobada', 'x', 'correo')`)), 'aprobaciones: folio inexistente')
      t.ok(/Los tokens de aprobación no se modifican/.test(dir(`UPDATE cmp_tokens SET nivel = 'direccion' WHERE folio = ${sq(r2.folio)}`)), 'ligas: no se cambia el nivel')
      t.ok(dir(`UPDATE cmp_tokens SET usado_at = UTC_TIMESTAMP(3) WHERE folio = ${sq(r2.folio)} AND usado_at IS NULL`) === '', 'ligas: estampar usado_at sí')
      t.ok(/Los tokens de aprobación no se modifican/.test(dir(`UPDATE cmp_tokens SET usado_at = NULL WHERE folio = ${sq(r2.folio)}`)), 'ligas: una vez usada no se reabre')
      t.ok(/ya no admite cambios/.test(dir(`UPDATE cmp_cotizaciones SET proveedor = 'X' WHERE folio = ${sq(r2.folio)}`)), 'cotizaciones congeladas')
      t.ok(/no encontrada/.test(dir(`INSERT INTO cmp_partidas (id, folio, num, categoria_id, producto, cantidad) VALUES ('zz', 'REQ-00000000-000000', 1, 'cat-limpieza', 'x', 1)`)), 'partida de un folio inexistente')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Directorio, catálogos y configuración')
    {
      const nuevoP = (u, id, roles, tope) => A(u).post('cmp_participantes', { id, nombre: 'P ' + id, correo: id + '@ejemplo.mx', roles, tope_aprobacion: tope ?? null })
      for (const rol of ['finanzas', 'tesoreria', 'direccion', 'ceo', 'comprador']) await esperaError(t, nuevoP('talento', 'tx-' + rol, [rol]), `talento no asigna el rol ${rol}`, 'solo los administra Dirección', 400)
      for (const rol of ['solicitante', 'talento', 'auditor', 'infraestructura', 'mantenimiento']) t.estado(await nuevoP('talento', 'tx-' + rol, [rol]), 201, `talento sí asigna el rol ${rol}`)
      await esperaError(t, nuevoP('talento', 'tx-mix', ['solicitante', 'finanzas']), 'ni mezclado con uno permitido', 'solo los administra Dirección', 400)
      t.estado(await nuevoP('capturista', 'cx-1', ['solicitante']), 201, 'Soporte (capturista) da de alta solicitantes')
      for (const u of ['finanzas', 'tesoreria', 'solicitante']) t.estado(await nuevoP(u, 'ux-' + u, ['solicitante']), 403, `${u} no administra el directorio`)
      // Fase 1 «solo inventario»: mantenimiento administra COLABORADORES (roles [] o ['solicitante']) y solo a ellos (t37 lo prueba a fondo); con otro rol, el guard lo rechaza.
      t.estado(await nuevoP('mantenimiento', 'ux-mantenimiento', ['solicitante']), 201, 'mantenimiento da de alta a un solicitante/colaborador (Fase 1)')
      t.estado(await nuevoP('mantenimiento', 'ux-mtt-fin', ['finanzas']), 400, 'pero no a quien tenga otro rol (400)')
      // Adquisiciones SÍ da de alta solicitantes (decisión de Rubén) pero no otros perfiles (el detalle está en t35)
      t.estado(await nuevoP('adquisiciones', 'ux-adquisiciones', ['solicitante']), 201, 'adquisiciones da de alta a un solicitante (líder de área)')
      await esperaError(t, nuevoP('adquisiciones', 'ux-adq-inf', ['infraestructura']), 'adquisiciones no da de alta a otros perfiles', 'solo administra a los solicitantes', 400)
      await esperaError(t, A('talento').patch('cmp_participantes', 'id=eq.p-f1', { nombre: 'Cambiado' }), 'talento no edita a un aprobador (rol crítico ya asignado)', 'solo los administra Dirección', 400)
      t.estado(await A('talento').patch('cmp_participantes', 'id=eq.p-ana', { puesto: 'Analista', activo: false, motivo_baja: 'Renuncia', baja_por: 'Talento', baja_at: '2026-10-01T00:00:00Z' }), 200, 'talento da de baja a un solicitante con motivo (se desactiva, no se borra)')
      t.ok(env.sql("SELECT activo FROM cmp_participantes WHERE id = 'p-ana'")[0].activo === '0', 'queda inactivo')
      await esperaError(t, A('admin').post('cmp_participantes', { id: 'dup-1', nombre: 'Dup', correo: 'ANA@ejemplo.mx', roles: [] }), 'el correo es único sin importar mayúsculas', 'Ya existe un registro', 409)
      // catálogos y configuración
      t.estado(await adq.post('cmp_categorias', { id: 'cat-nueva', nombre: 'NUEVA', destino_inventario: 'ti', orden: 9 }), 201, 'adquisiciones crea una categoría')
      await esperaError(t, adq.post('cmp_categorias', { id: 'cat-mala', nombre: 'M', destino_inventario: 'otro' }), 'el destino de inventario es ti, mantenimiento o ninguno', 'regla de la base', 400)
      t.estado(await adq.patch('cmp_catalogo', 'id=eq.prod-001', { activo: false }), 200, 'adquisiciones desactiva un producto del catálogo (no se borra)')
      t.estado(await A('finanzas').patch('cmp_catalogo', 'id=eq.prod-001', { activo: true }), 403, 'finanzas no edita el catálogo')
      t.estado(await A('finanzas').get('cmp_config'), 200, 'finanzas lee la configuración')
      t.estado(await adq.patch('cmp_config', 'clave=eq.umbral_direccion', { valor: 1 }), 403, 'adquisiciones no cambia la configuración')
      t.estado(await A('admin').patch('cmp_config', 'clave=eq.umbral_direccion', { valor: 60000 }), 200, 'admin cambia un umbral')
      t.ok(Number(env.sql("SELECT valor FROM cmp_config WHERE clave = 'umbral_direccion'")[0].valor) === 60000, 'el valor JSON queda como número')
      t.estado(await A('admin').post('cmp_config', { clave: 'copias_respaldo', valor: ['a@ejemplo.mx'] }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' }), 201, 'admin guarda una lista JSON (upsert)')
      t.igual(JSON.parse(env.sql("SELECT valor FROM cmp_config WHERE clave = 'copias_respaldo'")[0].valor), ['a@ejemplo.mx'], 'la lista quedó como arreglo')
      t.ok((await A('admin').get('cmp_config', 'clave=eq.url_base')).json[0].valor !== undefined, 'la API devuelve el valor JSON')
      env.sql("UPDATE cmp_config SET valor = '[]' WHERE clave = 'copias_respaldo'")
      // inyección en los parámetros de las RPC públicas: se tratan como texto
      const inj = await anon.rpc('cmp_consultar_requisicion', { p_folio: "x' OR '1'='1", p_token: "' OR 1=1 -- " })
      t.ok(inj.status === 200 && inj.json === null, 'parámetros con SQL se tratan como texto (null)')
      const inj2 = await anon.rpc('cmp_aprobar_por_token', { p_token: "' OR 1=1 -- ", p_decision: 'aprobada', p_comentario: null })
      t.ok(inj2.status === 400 && /no es válida/.test(msg(inj2)), 'ni una liga con SQL aprueba nada')
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
