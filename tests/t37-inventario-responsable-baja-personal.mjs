// Responsable ligado al Directorio y baja de personal con verificación de equipos (m104 y m105, Fase 1 «solo inventario»). Cubre:
//   - guard de equipos: responsable_id (existe y activo), nombre y puesto sincronizados con el Directorio, estado «asignado» con compatibilidad con el texto
//     legado, «disponible» sin responsable; guard de responsivas;
//   - Directorio: Mantenimiento administra COLABORADORES (roles [] o ['solicitante']) y nada más; los demás roles no cambian;
//   - candado de baja de personal (ParticipantesBajaGuard): con equipos a su nombre sin devolución ni cargo, 400 con el mensaje del contrato, para todo
//     rol con sesión; sin equipos, la baja pasa; tras la devolución o el cargo, también; los equipos con solo texto (legado) no bloquean;
//   - `dga:usuario desactivar` advierte (sin bloquear) si la persona ligada tiene equipos pendientes;
//   - cargos por pérdida: participante_id, estado_cobro y quién lo cambia, valor_calculado inmutable, valor_cobrado solo admin/talento, motivo para
//     condonado/recuperado; el servidor encola UN aviso `aviso_baja_equipos_no_devueltos` a talento y dirección activos (una vez por persona y baja);
//   - claves de cmp_config sembradas de forma idempotente (cláusula de la responsiva y días de alerta de adeudo).
// Datos 100 % ficticios (@ejemplo.mx).
import fs from 'node:fs'
import path from 'node:path'
import { crearEntorno, RAIZ, clave } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const msg = (r) => (r && r.json && typeof r.json.message === 'string' ? r.json.message : '')
const sq = (s) => (s === null || s === undefined ? 'NULL' : `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`)
const MSG_MTTO = 'Mantenimiento solo administra a colaboradores y solicitantes (sin otros roles de proceso); los demás perfiles los administra Dirección, Talento o Soporte.'
const MSG_ADQ = 'Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.'
const MSG_SIN_RESP = 'Un equipo asignado necesita responsable: elige a la persona del Directorio (o, si es un equipo anterior, escribe su nombre).'
const CLAUSULA = 'El responsable se obliga a conservar el equipo en buen estado, a usarlo solo para fines de la empresa y a devolverlo cuando termine su relación laboral o cuando se le requiera. En caso de no devolverlo, autoriza que se aplique el cargo correspondiente conforme a la política de la empresa y a la ley.'
const TIPO_AVISO = 'aviso_baja_equipos_no_devueltos'

export async function correr() {
  const t = new Pruebas('t37-inventario-responsable-baja-personal')
  const env = await crearEntorno('t37', { bootstrapExtra: null })
  try {
    const cap = env.api('capturista')
    const mtt = env.api('mantenimiento')
    const adm = env.api('admin')
    const tal = env.api('talento')
    const adq = env.api('adquisiciones')
    const err = async (promesa, desc, needle, estado = 400) => {
      const r = await promesa
      t.ok(r.status === estado && msg(r).toLowerCase().includes(needle.toLowerCase()), `${desc} -> ${r.status} «${msg(r).slice(0, 120)}»${r.status === estado ? '' : ' (esperado ' + estado + ' con «' + needle + '»)'}`)
      return r
    }
    const part = (id, nombre, correo, roles, { puesto = null, activo = 1 } = {}) => env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, puesto, roles, activo) VALUES (${sq(id)}, ${sq(nombre)}, ${sq(correo)}, ${sq(puesto)}, ${sq(JSON.stringify(roles))}, ${activo})`)
    const eq = (id) => env.sql(`SELECT * FROM inv_equipos WHERE id = ${sq(id)}`)[0]
    const pa = (id) => env.sql(`SELECT * FROM cmp_participantes WHERE id = ${sq(id)}`)[0]
    /** El cliente mysql de Windows a veces devuelve resultados cortados bajo carga: se repite la lectura hasta que dos seguidas coinciden. */
    const estable = (leer) => { let previo = JSON.stringify(leer()); for (let i = 0; i < 6; i++) { const actual = JSON.stringify(leer()); if (actual === previo) return JSON.parse(actual); previo = actual } return JSON.parse(previo) }
    const avisos = () => estable(() => env.sql(`SELECT para_correo c, para_nombre n, asunto a, cuerpo_html h, tipo, requisicion_id r, estado e FROM cmp_notificaciones WHERE tipo = '${TIPO_AVISO}' ORDER BY id`))
    const nuevoEquipo = (id, extra = {}) => cap.post('inv_equipos', { id, familia_id: 'fam-laptops', modelo: 'Latitude', marca: 'Dell', numero_serie: 'S-' + id, costo_total: 20000, ...extra })

    // Directorio de prueba
    part('p-ana', 'Ana Prueba Uno', 'ana@ejemplo.mx', [], { puesto: 'Analista' })
    part('p-beto', 'Beto Prueba Dos', 'beto@ejemplo.mx', ['solicitante'], { puesto: 'Supervisor' })
    part('p-cris', 'Cris Prueba Tres', 'cris@ejemplo.mx', [], { puesto: 'Auxiliar', activo: 0 })
    part('p-sinpuesto', 'Dora Sin Puesto', 'dora@ejemplo.mx', [])
    part('p-elena', 'Elena Una Prueba', 'elena@ejemplo.mx', [])
    part('p-tal', 'Talento Prueba', 'tal@ejemplo.mx', ['talento'])
    part('p-dir', 'Direccion Prueba', 'dir@ejemplo.mx', ['direccion'])
    part('p-ambos', 'Talento y Direccion', 'ambos@ejemplo.mx', ['talento', 'direccion'])
    part('p-tal-off', 'Talento Inactivo', 'talento.off@ejemplo.mx', ['talento'], { activo: 0 })
    part('p-mtt', 'Gerente Mantenimiento', 'mtto@ejemplo.mx', ['mantenimiento'])
    part('p-fin', 'Finanzas Prueba', 'fin@ejemplo.mx', ['finanzas'])

    // ============================================================================================================== responsable en equipos
    t.grupo('equipos: responsable ligado al Directorio (existe y está activo; nombre y puesto sincronizados)')
    const c1 = await nuevoEquipo('eq-1', { estado: 'asignado', responsable_id: 'p-ana', usuario_asignado: 'Otro Nombre Escrito' })
    t.estado(c1, 201, 'capturista asigna un equipo a una persona del Directorio')
    t.ok(eq('eq-1').responsable_id === 'p-ana' && eq('eq-1').usuario_asignado === 'Ana Prueba Uno', 'usuario_asignado se sincroniza con el nombre del Directorio (aunque venga otro texto)')
    t.igual(eq('eq-1').puesto, 'Analista', 'puesto sale del Directorio cuando viene vacío')
    t.estado(await nuevoEquipo('eq-2', { estado: 'asignado', responsable_id: 'P-ANA', puesto: 'Puesto capturado' }), 201, 'el id del responsable no distingue mayúsculas')
    t.ok(eq('eq-2').responsable_id === 'p-ana' && eq('eq-2').puesto === 'Puesto capturado', 'se guarda el id real y se respeta el puesto que viene escrito')
    t.estado(await nuevoEquipo('eq-3', { estado: 'asignado', responsable_id: 'p-sinpuesto' }), 201, 'persona sin puesto en el Directorio')
    t.igual(eq('eq-3').puesto, null, 'y el puesto queda vacío')
    await err(nuevoEquipo('eq-x1', { estado: 'asignado', responsable_id: 'no-existe' }), 'responsable inexistente', 'no existe en el Directorio')
    await err(nuevoEquipo('eq-x2', { estado: 'asignado', responsable_id: 'p-cris' }), 'responsable dado de baja', 'está dada de baja en el Directorio')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE id LIKE 'eq-x%'")[0].c, '0', 'los rechazos no dejaron equipos')

    t.grupo('equipos: estado «asignado» exige responsable_id o el texto legado; «disponible» no tiene responsable')
    await err(nuevoEquipo('eq-x3', { estado: 'asignado' }), 'asignado sin responsable ni texto', MSG_SIN_RESP)
    await err(nuevoEquipo('eq-x4', { estado: 'asignado', usuario_asignado: '   ' }), 'asignado con texto en blanco', MSG_SIN_RESP)
    t.estado(await nuevoEquipo('eq-leg', { estado: 'asignado', usuario_asignado: 'Dora Texto Legado' }), 201, 'asignado con solo el texto (compatibilidad con registros viejos) -> 201')
    t.ok(eq('eq-leg').responsable_id === null && eq('eq-leg').usuario_asignado === 'Dora Texto Legado', 'queda con responsable_id nulo y su texto')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { notas: 'editar un legado no exige vincularlo' }), 200, 'editar notas de un equipo legado sigue funcionando')
    env.sql("INSERT INTO inv_equipos (id, familia_id, modelo, numero_serie, estado) VALUES ('eq-viejo', 'fam-laptops', 'Viejo', 'S-VIEJO', 'asignado')")   // asignado sin ningún dato (datos anteriores a la regla)
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-viejo', { notas: 'solo notas' }), 200, 'un equipo ya «asignado» sin dato alguno se puede seguir editando (la regla aplica al asignar)')
    await err(cap.patch('inv_equipos', 'id=eq.eq-viejo', { estado: 'disponible' }).then(() => cap.patch('inv_equipos', 'id=eq.eq-viejo', { estado: 'asignado' })), 'volver a asignarlo sin persona', MSG_SIN_RESP)
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { responsable_id: 'p-beto' }), 200, 'vincular un equipo legado a una persona del Directorio')
    t.ok(eq('eq-leg').responsable_id === 'p-beto' && eq('eq-leg').usuario_asignado === 'Beto Prueba Dos' && eq('eq-leg').puesto === 'Supervisor', 'se sincronizan nombre y puesto')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { usuario_asignado: 'Escrito a mano' }), 200, 'escribir otro nombre con responsable_id puesto...')
    t.igual(eq('eq-leg').usuario_asignado, 'Beto Prueba Dos', '...se vuelve a sincronizar con el nombre del Directorio')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { responsable_id: 'p-ana' }), 200, 'cambiar de responsable a otra persona activa')
    t.igual(eq('eq-leg').usuario_asignado, 'Ana Prueba Uno', 'el nombre sigue al nuevo responsable')
    await err(cap.patch('inv_equipos', 'id=eq.eq-leg', { responsable_id: 'p-cris' }), 'cambiar el responsable a una persona dada de baja', 'está dada de baja')
    await err(cap.patch('inv_equipos', 'id=eq.eq-leg', { estado: 'disponible' }), 'pasar a disponible sin quitar a la persona', 'disponible no tiene responsable')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { estado: 'disponible', responsable_id: null, usuario_asignado: null, puesto: null }), 200, 'devolución: disponible y responsable_id nulo')
    t.ok(eq('eq-leg').responsable_id === null && eq('eq-leg').estado === 'disponible', 'el equipo queda libre')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-leg', { estado: 'asignado', responsable_id: '' }), 400, 'responsable_id vacío cuenta como sin responsable (asignado sin persona -> 400)')
    t.estado(await mtt.post('inv_equipos', { id: 'eq-mtt', familia_id: 'fam-herramienta', modelo: 'Taladro', numero_serie: 'M-1', estado: 'asignado', responsable_id: 'p-beto' }), 201, 'mantenimiento asigna un equipo de su dominio a una persona del Directorio')
    t.igual(eq('eq-mtt').usuario_asignado, 'Beto Prueba Dos', 'también se sincroniza')
    // el responsable de un equipo de baja (ya dado de baja) no impide editar el equipo
    env.sql("UPDATE inv_equipos SET estado = 'baja' WHERE id = 'eq-mtt'")
    env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-sinpuesto'")
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-3', { notas: 'el responsable ya no está activo' }), 200, 'editar notas de un equipo cuyo responsable ya está inactivo no se bloquea')
    env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-sinpuesto'")
    t.estado(await env.api('finanzas').patch('inv_equipos', 'id=eq.eq-1', { responsable_id: 'p-beto' }), 403, 'finanzas no asigna (403, igual que antes)')

    t.grupo('responsivas: responsable_id ligado al Directorio')
    const resp = (id, extra) => cap.post('inv_responsivas', { id, equipo_id: 'eq-1', folio: 'RESP-' + id, tipo: 'entrega', ...extra })
    t.estado(await resp('rs-1', { responsable_id: 'p-ana', estado_equipo: 'asignado', responsable: 'Escrito' }), 201, 'responsiva de entrega a una persona activa')
    const r1 = env.sql("SELECT * FROM inv_responsivas WHERE id = 'rs-1'")[0]
    t.ok(r1.responsable_id === 'p-ana' && r1.responsable === 'Ana Prueba Uno' && r1.puesto === 'Analista', 'el nombre y el puesto salen del Directorio')
    await err(resp('rs-x1', { responsable_id: 'p-cris' }), 'entrega a una persona dada de baja', 'la responsiva de entrega debe ser de una persona activa')
    await err(resp('rs-x2', { responsable_id: 'no-existe' }), 'responsable inexistente', 'no existe en el Directorio')
    t.estado(await resp('rs-2', { responsable_id: 'p-cris', tipo: 'devolucion', estado_equipo: 'disponible' }), 201, 'una DEVOLUCIÓN se puede registrar aunque la persona ya esté de baja')
    t.estado(await resp('rs-3', { responsable: 'Solo Texto', puesto: 'Texto' }), 201, 'responsiva sin responsable_id (texto, como antes) sigue válida')
    t.ok(env.sql("SELECT responsable_id r FROM inv_responsivas WHERE id = 'rs-3'")[0].r === null, 'con responsable_id nulo')
    t.estado(await adq.post('inv_responsivas', { id: 'rs-adq', equipo_id: 'eq-1', folio: 'X', responsable_id: 'p-ana' }), 403, 'adquisiciones no firma responsivas (403, igual que antes)')

    // ============================================================================================================== Directorio y mantenimiento
    t.grupo('Directorio: Mantenimiento administra COLABORADORES (roles [] o [solicitante]) y nada más')
    t.estado(await mtt.post('inv_ubicaciones', { id: 'u-mtt', nombre: 'Sede', tipo: 'sucursal' }), 201, 'mantenimiento ya escribe ubicaciones (necesario para el selector)')
    t.estado(await mtt.post('cmp_participantes', { id: 'c-1', nombre: 'Colaborador Uno', correo: 'c1@ejemplo.mx', roles: [], area: 'Almacén', puesto: 'Técnico', ubicacion_id: 'u-mtt' }), 201, 'alta de un colaborador (roles [])')
    t.estado(await mtt.post('cmp_participantes', { id: 'c-2', nombre: 'Colaborador Dos', correo: 'c2@ejemplo.mx', roles: ['solicitante'] }), 201, 'alta de un solicitante')
    t.estado(await mtt.post('cmp_participantes', { id: 'c-3', nombre: 'Colaborador Tres', correo: 'c3@ejemplo.mx' }), 201, 'alta sin indicar roles (quedan [])')
    t.igual(JSON.parse(pa('c-3').roles), [], 'queda con roles vacíos')
    t.estado(await mtt.patch('cmp_participantes', 'id=eq.c-1', { nombre: 'Colaborador 1', area: 'Piso', puesto: 'Jefe de cuadrilla' }), 200, 'edita nombre, área y puesto de un colaborador')
    t.estado(await mtt.patch('cmp_participantes', 'id=eq.c-2', { roles: ['solicitante'], ubicacion_id: 'u-mtt' }), 200, 'deja roles igual y cambia de sucursal')
    t.estado(await mtt.patch('cmp_participantes', 'id=eq.c-1', { activo: false, motivo_baja: 'Renuncia', baja_por: 'Usuario mantenimiento' }), 200, 'da de baja a un colaborador sin equipos')
    t.igual(pa('c-1').activo, '0', 'quedó inactivo (nada se borra)')
    t.estado(await mtt.patch('cmp_participantes', 'id=eq.c-1', { activo: true, motivo_baja: null, baja_por: null }), 200, 'lo reactiva')
    t.igual(pa('c-1').activo, '1', 'activo otra vez')
    t.estado(await mtt.get('cmp_participantes', 'id=eq.p-fin'), 200, 'sigue LEYENDO todo el directorio (la lectura no cambió)')
    const n0 = Number(env.sql('SELECT COUNT(*) c FROM cmp_participantes')[0].c)
    for (const roles of [['infraestructura'], ['mantenimiento'], ['talento'], ['auditor'], ['finanzas'], ['comprador'], ['direccion'], ['solicitante', 'mantenimiento'], ['solicitante', 'infraestructura']]) {
      await err(mtt.post('cmp_participantes', { id: 'n-x', nombre: 'No', correo: 'nx@ejemplo.mx', roles }), `alta con roles ${JSON.stringify(roles)}`, MSG_MTTO)
    }
    t.igual(Number(env.sql('SELECT COUNT(*) c FROM cmp_participantes')[0].c), n0, 'ningún rechazo dejó fila')
    t.igual(msg(await mtt.post('cmp_participantes', { id: 'n-x', nombre: 'No', correo: 'nx@ejemplo.mx', roles: ['talento'] })), MSG_MTTO, 'el mensaje es el del contrato')
    for (const [id, quien] of [['p-tal', 'talento'], ['p-mtt', 'mantenimiento'], ['p-fin', 'finanzas'], ['p-dir', 'direccion'], ['p-ambos', 'talento + dirección']]) {
      await err(mtt.patch('cmp_participantes', `id=eq.${id}`, { nombre: 'Cambio' }), `editar a un participante «${quien}»`, MSG_MTTO)
      await err(mtt.patch('cmp_participantes', `id=eq.${id}`, { activo: false, motivo_baja: 'x' }), `dar de baja a un participante «${quien}»`, MSG_MTTO)
    }
    for (const roles of [['mantenimiento'], ['finanzas'], ['solicitante', 'mantenimiento'], ['talento']]) {
      await err(mtt.patch('cmp_participantes', 'id=eq.c-2', { roles }), `cambiar los roles de un colaborador a ${JSON.stringify(roles)}`, MSG_MTTO)
    }
    t.estado(await mtt.patch('cmp_participantes', 'id=eq.c-2', { roles: [] }), 200, 'quitarle el rol de solicitante a un colaborador sí (queda como colaborador sin perfil)')
    await err(mtt.patch('cmp_participantes', 'id=eq.c-2', { tope_aprobacion: 5000 }), 'ponerle tope de aprobación a un colaborador', 'tope de aprobación solo lo asigna Dirección')
    await err(mtt.post('cmp_participantes', { id: 'n-t', nombre: 'No', correo: 'nt@ejemplo.mx', roles: [], tope_aprobacion: 1 }), 'alta con tope', 'tope de aprobación solo lo asigna Dirección')
    t.estado(await mtt.post('cmp_participantes', { id: 'n-dup', nombre: 'Dup', correo: 'C1@EJEMPLO.MX', roles: [] }), 409, 'correo duplicado -> 409')
    const bit = env.sql("SELECT usuario_nombre u, accion a FROM inv_bitacora WHERE tabla = 'cmp_participantes' AND registro_id = 'c-1' ORDER BY id")
    t.ok(bit.length >= 3 && bit.every((b) => b.u === 'Usuario mantenimiento'), 'la bitácora registra a Mantenimiento como autor de cada cambio')

    t.grupo('Directorio: los demás roles no cambian')
    t.estado(await adq.post('cmp_participantes', { id: 'a-1', nombre: 'Sol Adq', correo: 'a1@ejemplo.mx', roles: ['solicitante'] }), 201, 'adquisiciones sigue dando de alta solicitantes')
    await err(adq.post('cmp_participantes', { id: 'a-2', nombre: 'Colab Adq', correo: 'a2@ejemplo.mx', roles: [] }), 'adquisiciones NO administra colaboradores sin rol (solo solicitantes)', MSG_ADQ)
    t.estado(await tal.post('cmp_participantes', { id: 't-1', nombre: 'Infra Tal', correo: 't1@ejemplo.mx', roles: ['infraestructura'] }), 201, 'talento da de alta otros perfiles')
    await err(tal.post('cmp_participantes', { id: 't-2', nombre: 'Fin Tal', correo: 't2@ejemplo.mx', roles: ['finanzas'] }), 'talento NO asigna roles críticos', 'solo los administra Dirección')
    t.estado(await cap.post('cmp_participantes', { id: 'k-1', nombre: 'Aud Cap', correo: 'k1@ejemplo.mx', roles: ['auditor'] }), 201, 'capturista da de alta un auditor (como antes)')
    t.estado(await adm.post('cmp_participantes', { id: 'm-1', nombre: 'Aprobador', correo: 'm1@ejemplo.mx', roles: ['finanzas'], tope_aprobacion: 5000 }), 201, 'admin da de alta a un aprobador con tope')
    for (const rol of ['finanzas', 'tesoreria', 'cuentas_por_pagar', 'solicitante']) {
      t.estado(await env.api(rol).post('cmp_participantes', { id: 'z-' + rol, nombre: 'No', correo: `z-${rol}@ejemplo.mx`, roles: [] }), 403, `${rol} NO administra el Directorio (403)`)
    }
    t.estado(await env.anon.post('cmp_participantes', { id: 'z-anon', nombre: 'No', correo: 'zanon@ejemplo.mx', roles: [] }), 401, 'anónimo NO (401)')

    // ============================================================================================================== candado de baja
    t.grupo('candado de baja: equipos a su nombre sin devolución ni cargo')
    // eq-1 (asignado a p-ana) y eq-2 (asignado a p-ana). Se agregan uno dañado y uno en reparación.
    t.estado(await nuevoEquipo('eq-4', { estado: 'danado', responsable_id: 'p-ana' }), 201, 'equipo dañado a nombre de Ana')
    t.estado(await nuevoEquipo('eq-5', { estado: 'en_reparacion', responsable_id: 'p-ana' }), 201, 'equipo en reparación a nombre de Ana')
    const fam = env.sql("SELECT nombre FROM inv_familias WHERE id = 'fam-laptops'")[0].nombre
    const baja = (api, id) => api.patch('cmp_participantes', `id=eq.${id}`, { activo: false, motivo_baja: 'Renuncia', baja_por: 'Prueba', baja_at: '2026-11-05T10:00:00Z' })
    t.estado(await nuevoEquipo('eq-un', { estado: 'asignado', responsable_id: 'p-elena' }), 201, 'un solo equipo a nombre de Elena')
    const m1 = await baja(tal, 'p-elena')
    t.estado(m1, 400, 'talento: dar de baja a quien tiene un equipo asignado -> 400')
    t.igual(msg(m1), `No se puede dar de baja a Elena Una Prueba: tiene 1 equipo(s) asignado(s) sin devolución ni cargo registrado (${fam} Dell Latitude (serie S-eq-un)). Registra la devolución o el cargo por pérdida primero.`, 'mensaje EXACTO del contrato (nombre, N, lista corta con serie)')
    t.igual(pa('p-elena').activo, '1', 'no se dio de baja')
    for (const [rol, api] of [['admin', adm], ['capturista', cap], ['mantenimiento', mtt]]) {
      const r = await baja(api, 'p-elena')
      t.ok(r.status === 400 && /tiene 1 equipo\(s\) asignado\(s\) sin devolución ni cargo registrado/.test(msg(r)), `${rol}: el candado no tiene excepciones (HTTP ${r.status})`)
    }
    const m3 = await baja(tal, 'p-ana')
    t.ok(m3.status === 400 && /tiene 4 equipo\(s\) asignado\(s\)/.test(msg(m3)) && msg(m3).includes('(serie S-eq-1)') && msg(m3).includes('(serie S-eq-4)') && msg(m3).includes('(serie S-eq-5)'), `cuenta equipos asignados, dañados y en reparación (4): ${msg(m3).slice(0, 160)}…`)
    // lista corta: con más de 5 equipos se nombran 5 y «y N más»
    for (let i = 1; i <= 6; i++) await nuevoEquipo('eq-m' + i, { estado: 'asignado', responsable_id: 'p-beto' })
    const mb = await baja(adm, 'p-beto')
    t.ok(mb.status === 400 && /tiene 6 equipo\(s\)/.test(msg(mb)) && /y 1 más\)\./.test(msg(mb)) && (msg(mb).match(/serie /g) || []).length === 5, `lista corta: se nombran 5 y «y 1 más»: ${msg(mb).slice(-140)}`)
    // Los equipos «disponible» o en «baja» no bloquean
    t.estado(await nuevoEquipo('eq-disp', { estado: 'disponible' }), 201, 'equipo disponible (sin responsable)')
    // sin equipos, la baja pasa (todos los roles que administran el directorio)
    t.estado(await baja(tal, 'c-1'), 200, 'talento da de baja a quien NO tiene equipos')
    t.estado(await baja(adm, 'c-3'), 200, 'admin da de baja a quien no tiene equipos')
    // legado: el nombre coincide pero el equipo solo tiene texto -> no bloquea
    part('p-legado', 'Dora Texto Legado', 'legado@ejemplo.mx', [])
    env.sql("INSERT INTO inv_equipos (id, familia_id, modelo, numero_serie, estado, usuario_asignado) VALUES ('eq-leg2', 'fam-laptops', 'Viejo', 'S-LEG2', 'asignado', 'Dora Texto Legado')")
    t.estado(await baja(tal, 'p-legado'), 200, 'un equipo con solo el nombre como texto (legado, sin responsable_id) NO bloquea la baja')
    t.estado(await tal.patch('cmp_participantes', 'id=eq.p-legado', { activo: true, motivo_baja: null, baja_por: null, baja_at: null }), 200, 'reactivar nunca se bloquea')
    // devolución -> pasa
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-un', { estado: 'disponible', responsable_id: null, usuario_asignado: null, puesto: null }), 200, 'Elena devuelve el equipo (disponible, responsable_id nulo)')
    const okBaja = await baja(tal, 'p-elena')
    t.estado(okBaja, 200, 'tras la devolución la baja pasa')
    t.ok(pa('p-elena').activo === '0' && pa('p-elena').motivo_baja === 'Renuncia', 'queda inactiva con su motivo')
    // cargo por pérdida (equipo a baja) -> pasa
    for (const id of ['eq-1', 'eq-2', 'eq-4', 'eq-5']) {
      t.estado(await cap.patch('inv_equipos', `id=eq.${id}`, { estado: 'baja', notas: 'No devuelto al causar baja el responsable' }), 200, `${id}: baja por pérdida (el responsable_id se conserva como historia)`)
    }
    t.estado(await baja(tal, 'p-ana'), 200, 'con todos sus equipos en baja (con cargo) la baja de Ana pasa')
    t.estado(await tal.patch('cmp_participantes', 'id=eq.p-ana', { activo: true, motivo_baja: null, baja_por: null, baja_at: null }), 200, 'y se puede reactivar')
    // adquisiciones (solo solicitantes): también pasa por el candado
    await nuevoEquipo('eq-sol', { estado: 'asignado', responsable_id: 'c-2' })
    part('p-sol-adq', 'Solicitante Adq', 'soladq@ejemplo.mx', ['solicitante'])
    await nuevoEquipo('eq-sol2', { estado: 'asignado', responsable_id: 'p-sol-adq' })
    await err(baja(adq, 'p-sol-adq'), 'adquisiciones tampoco da de baja a un solicitante con equipos', 'tiene 1 equipo(s) asignado(s)')
    // sin sesión (SQL directo = proceso sin sesión) no se restringe
    env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-sol-adq'")
    t.igual(pa('p-sol-adq').activo, '0', 'los procesos sin sesión (CLI, cron, SQL) no pasan por el candado')
    env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-sol-adq'")

    // ============================================================================================================== CLI
    t.grupo('dga:usuario desactivar: advertencia (sin bloquear) si la persona ligada tiene equipos pendientes')
    const pw = clave('cli')
    t.ok(env.usuario(['crear', 'u-ana', '--nombre=Cuenta Ana', '--rol=solicitante', '--participante=p-sol-adq'], pw).status === 0, 'cuenta ligada a una persona con equipos')
    t.ok(env.usuario(['crear', 'u-dora', '--nombre=Cuenta Dora', '--rol=solicitante', '--participante=p-legado'], pw).status === 0, 'cuenta ligada a una persona sin equipos pendientes')
    t.ok(env.usuario(['crear', 'u-sin', '--nombre=Cuenta Sin Liga', '--rol=solicitante'], pw).status === 0, 'cuenta sin participante')
    const d1 = env.artisan(['dga:usuario', 'desactivar', 'u-ana'])
    t.ok(d1.status === 0 && /ADVERTENCIA/.test(d1.out) && /1 equipo\(s\) asignado\(s\) sin devolución ni cargo/.test(d1.out) && /S-eq-sol2/.test(d1.out), `advierte y lista el equipo: ${d1.out.trim().split('\n').slice(0, 3).join(' | ').slice(0, 200)}`)
    t.igual(env.sql("SELECT activo FROM profiles WHERE username = 'u-ana'")[0].activo, '0', 'pero SÍ desactiva la cuenta (no bloquea)')
    const d2 = env.artisan(['dga:usuario', 'desactivar', 'u-dora'])
    t.ok(d2.status === 0 && !/ADVERTENCIA/.test(d2.out), 'sin equipos pendientes: sin advertencia')
    const d3 = env.artisan(['dga:usuario', 'desactivar', 'u-sin'])
    t.ok(d3.status === 0 && !/ADVERTENCIA/.test(d3.out), 'sin participante ligado: sin advertencia')

    // ============================================================================================================== cargos por pérdida
    t.grupo('cargos por pérdida: participante_id, valores y estado del cobro inicial')
    // Equipos de Ana para cargos: los que quedaron en baja (eq-1, eq-2, eq-4, eq-5). Ana está activa de nuevo.
    const cargo = (id, equipoId, extra = {}) => cap.post('inv_cargos_perdida', { id, equipo_id: equipoId, participante_id: 'p-ana', valor_calculado: 12000, valor_cobrado: 12000, motivo: 'No devuelto al causar baja el responsable', autorizado_por: 'Usuario capturista', ...extra })
    const cg = (id) => env.sql(`SELECT * FROM inv_cargos_perdida WHERE id = ${sq(id)}`)[0]
    t.igual(avisos().length, 0, 'todavía no hay avisos de baja')
    t.estado(await cargo('cg-1', 'eq-1'), 201, 'capturista registra el cargo de un equipo de TI con participante_id')
    t.ok(cg('cg-1').estado_cobro === 'pendiente' && cg('cg-1').participante_id === 'p-ana' && cg('cg-1').fecha_resolucion === null && cg('cg-1').resuelto_por === null, 'nace «pendiente», sin resolución')
    t.igual(cg('cg-1').usuario_afectado, 'Ana Prueba Uno', 'usuario_afectado sale del Directorio cuando no viene')
    await err(cargo('cg-x1', 'eq-2', { participante_id: 'no-existe' }), 'cargo a una persona que no existe', 'no existe en el Directorio')
    await err(cargo('cg-x2', 'eq-mtt', { participante_id: 'p-ana' }), 'cargo de un equipo que está a cargo de otra persona del Directorio', 'a cargo de otra persona')
    await err(cargo('cg-x3', 'eq-2', { estado_cobro: 'pagado' }), 'capturista registra un cargo ya «pagado»', 'se registra como pendiente')
    await err(cargo('cg-x4', 'eq-2', { estado_cobro: 'xxx' }), 'estado de cobro desconocido por quien no puede resolver', 'se registra como pendiente')
    t.estado(await tal.post('inv_cargos_perdida', { id: 'cg-x5', equipo_id: 'eq-2', participante_id: 'p-ana', valor_calculado: 1, valor_cobrado: 1 }), 403, 'talento no registra cargos (403: lo hace el custodio o Dirección)')
    t.estado(await cargo('cg-s', null, { participante_id: null, usuario_afectado: 'Texto Libre' }), 201, 'un cargo sin participante_id (texto libre, como antes) sigue siendo válido')
    t.ok(cg('cg-s').usuario_afectado === 'Texto Libre' && cg('cg-s').estado_cobro === 'pendiente', 'conserva su texto y nace pendiente')

    t.grupo('aviso por correo: UN correo por baja a talento y dirección activos (aviso_baja_equipos_no_devueltos)')
    let av = avisos()
    t.igual(av.map((a) => a.c).sort(), ['ambos@ejemplo.mx', 'dir@ejemplo.mx', 'tal@ejemplo.mx'], 'tres correos: talento, dirección y quien tiene ambos roles (UNA sola vez); no a inactivos ni a otros roles ni al cargo sin persona')
    t.ok(av.every((a) => a.tipo === TIPO_AVISO && a.r === null && a.e === 'pendiente'), 'tipo exacto, sin requisicion_id y en estado pendiente')
    const a0 = av.find((a) => a.c === 'tal@ejemplo.mx')
    t.igual(a0.n, 'Talento Prueba', 'para_nombre = nombre del participante destinatario')
    t.igual(a0.a, 'Baja con equipo(s) no devuelto(s): Ana Prueba Uno · $12,000.00 MXN', 'asunto: persona y total calculado')
    t.ok(/Ana Prueba Uno/.test(a0.h) && /Analista/.test(a0.h) && /S-eq-1/.test(a0.h) && /12,000\.00/.test(a0.h) && /Usuario capturista/.test(a0.h) && /Latitude/.test(a0.h), 'el cuerpo trae nombre, puesto, equipo con serie, valor calculado y quién registró')
    t.ok(!/href=/i.test(a0.h) && !/https?:\/\//i.test(a0.h) && !/<button/i.test(a0.h) && !/clabe|cuenta bancaria|rfc/i.test(a0.h), 'sin ligas ni botones ni datos bancarios')
    t.ok(/Recursos Humanos\/Legal/.test(a0.h), 'recuerda que el descuento lo valida RH/Legal')
    t.ok(!av.some((a) => ['talento.off@ejemplo.mx', 'mtto@ejemplo.mx', 'fin@ejemplo.mx', 'ana@ejemplo.mx'].includes(a.c)), 'no llega a participantes inactivos, de otro rol ni a la propia persona')
    t.estado(await cargo('cg-2', 'eq-2'), 201, 'segundo cargo de la MISMA baja')
    t.igual(avisos().length, 3, 'no repite el aviso (sigue UN correo por destinatario)')
    t.estado(await cargo('cg-4', 'eq-4', { valor_calculado: 5000.5, valor_cobrado: 5000.5 }), 201, 'tercer cargo de la misma baja')
    t.igual(avisos().length, 3, 'tampoco')
    // otra persona = otra baja
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-sol', { estado: 'baja' }), 200, 'equipo de Colaborador Dos a baja')
    t.estado(await cargo('cg-sol', 'eq-sol', { participante_id: 'c-2', valor_calculado: 800, valor_cobrado: 800 }), 201, 'cargo de otra persona')
    av = avisos()
    t.igual(av.length, 6, 'otra persona = otra baja: tres correos nuevos')
    t.ok(av.filter((a) => /Colaborador Dos/.test(a.a)).length === 3, 'con su propio asunto')
    // si el cargo se revierte no queda aviso (misma transacción)
    const antes = avisos().length
    await cargo('cg-rev', 'eq-5', { participante_id: 'p-ana', valor_cobrado: 1, autorizado_por: undefined, estado_cobro: 'xxx' })
    t.igual(avisos().length, antes, 'un cargo rechazado no deja aviso')
    // nueva baja de la misma persona tras reactivarla: avisa otra vez
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-5', { estado: 'asignado', responsable_id: 'p-ana' }), 200, 'Ana vuelve a tener un equipo (eq-5 asignado)')
    await new Promise((r) => setTimeout(r, 40))
    t.estado(await baja(tal, 'p-ana'), 400, 'no se puede dar de baja a Ana otra vez mientras tiene eq-5')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-5', { estado: 'baja' }), 200, 'eq-5 a baja (no devuelto)')
    t.estado(await baja(tal, 'p-ana'), 200, 'Ana (primera baja con cargos) se da de baja')
    await new Promise((r) => setTimeout(r, 40))
    t.estado(await tal.patch('cmp_participantes', 'id=eq.p-ana', { activo: true, motivo_baja: null, baja_por: null, baja_at: null }), 200, 'y se reactiva')
    await new Promise((r) => setTimeout(r, 40))
    t.estado(await nuevoEquipo('eq-6', { estado: 'asignado', responsable_id: 'p-ana' }), 201, 'recibe otro equipo')
    t.estado(await cap.patch('inv_equipos', 'id=eq.eq-6', { estado: 'baja' }), 200, 'y no lo devuelve')
    t.estado(await cargo('cg-6', 'eq-6', { valor_calculado: 3000, valor_cobrado: 3000 }), 201, 'segunda baja de Ana: nuevo cargo')
    av = avisos()
    t.igual(av.length, 9, 'es OTRA baja: tres correos más')
    const nuevos = av.slice(6)
    t.ok(nuevos.every((a) => /\$3,000\.00 MXN/.test(a.a) && /S-eq-6/.test(a.h) && !/S-eq-1/.test(a.h)), 'el aviso de la segunda baja lista solo el equipo nuevo y su total')

    t.grupo('estado del cobro: quién lo cambia, motivo obligatorio y datos fijados por el servidor')
    t.estado(await adm.post('inv_cargos_perdida', { id: 'cg-hist', equipo_id: null, usuario_afectado: 'Histórico', valor_calculado: 100, valor_cobrado: 100, estado_cobro: 'pagado' }), 201, 'admin puede registrar un cargo histórico ya pagado')
    t.ok(cg('cg-hist').estado_cobro === 'pagado' && cg('cg-hist').resuelto_por === 'Usuario admin' && cg('cg-hist').fecha_resolucion !== null, 'con quién y cuándo fijados por el servidor')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-1', { estado_cobro: 'descontado_finiquito' }), 200, 'talento marca «descontado_finiquito»')
    t.ok(cg('cg-1').estado_cobro === 'descontado_finiquito' && cg('cg-1').resuelto_por === 'Usuario talento' && cg('cg-1').fecha_resolucion !== null, 'resuelto_por = quien lo cambió; fecha_resolucion fijada')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-1', { estado_cobro: 'pagado', resuelto_por: 'Fulano de Tal', fecha_resolucion: '2000-01-01T00:00:00Z' }), 200, 'talento pasa a «pagado» mandando datos de resolución falsos')
    t.ok(cg('cg-1').resuelto_por === 'Usuario talento' && !String(cg('cg-1').fecha_resolucion).startsWith('2000'), 'el servidor los ignora y pone los suyos')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'condonado' }), 'condonar sin motivo', 'motivo de la resolución')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'condonado', motivo_resolucion: '   ' }), 'condonar con motivo en blanco', 'motivo de la resolución')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'recuperado' }), 'recuperado sin motivo', 'motivo de la resolución')
    t.igual(cg('cg-2').estado_cobro, 'pendiente', 'los rechazos no cambiaron nada')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'condonado', motivo_resolucion: 'Autorizado por Dirección: equipo obsoleto' }), 200, 'condonado con motivo')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-4', { estado_cobro: 'recuperado', motivo_resolucion: 'El equipo apareció y se devolvió' }), 200, 'recuperado con motivo')
    t.ok(cg('cg-2').motivo_resolucion === 'Autorizado por Dirección: equipo obsoleto' && cg('cg-4').estado_cobro === 'recuperado', 'guardados')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { motivo_resolucion: '' }), 'quitar el motivo a un cargo condonado', 'necesita el motivo')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-6', { estado_cobro: 'xxx' }), 'estado desconocido', 'estado de cobro no válido')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { fecha_resolucion: '2001-01-01T00:00:00Z' }), 'editar a mano la fecha de resolución', 'los fija el servidor')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { resuelto_por: 'Otro' }), 'editar a mano quién resolvió', 'los fija el servidor')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'pendiente' }), 'talento reabre un cargo resuelto', 'Solo Dirección reabre')
    t.estado(await adm.patch('inv_cargos_perdida', 'id=eq.cg-2', { estado_cobro: 'pendiente' }), 200, 'admin sí lo reabre')
    t.ok(cg('cg-2').estado_cobro === 'pendiente' && cg('cg-2').resuelto_por === null && cg('cg-2').fecha_resolucion === null, 'queda pendiente y sin resolución (la historia queda en la bitácora)')
    const bc = env.sql("SELECT JSON_UNQUOTE(JSON_EXTRACT(antes, '$.estado_cobro')) a, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.estado_cobro')) d, usuario_nombre u FROM inv_bitacora WHERE tabla = 'inv_cargos_perdida' AND registro_id = 'cg-2' AND accion = 'UPDATE' ORDER BY id")
    t.ok(bc.length === 2 && bc[0].a === 'pendiente' && bc[0].d === 'condonado' && bc[0].u === 'Usuario talento' && bc[1].d === 'pendiente' && bc[1].u === 'Usuario admin', 'la bitácora guarda cada cambio de estado con su autor')

    t.grupo('valor_calculado inmutable; valor_cobrado y estado solo admin/talento; nada se borra')
    await err(adm.patch('inv_cargos_perdida', 'id=eq.cg-6', { valor_calculado: 1 }), 'admin edita valor_calculado', 'valor calculado del cargo no se edita')
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-6', { valor_calculado: 1 }), 'talento tampoco', 'valor calculado del cargo no se edita')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-6', { notas: 'talento no escribe notas' }), 403, 'talento solo puede tocar las columnas del cobro: otras (notas) -> 403 por la política')
    t.estado(await tal.patch('inv_cargos_perdida', 'id=eq.cg-6', { valor_cobrado: 2500 }), 200, 'talento ajusta valor_cobrado')
    t.estado(await adm.patch('inv_cargos_perdida', 'id=eq.cg-6', { valor_cobrado: 2000 }), 200, 'admin ajusta valor_cobrado')
    t.ok(Number(cg('cg-6').valor_cobrado) === 2000 && Number(cg('cg-6').valor_calculado) === 3000, 'valor_cobrado cambia; valor_calculado no')
    const bv = env.sql("SELECT JSON_UNQUOTE(JSON_EXTRACT(antes, '$.valor_cobrado')) a, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.valor_cobrado')) d, usuario_nombre u FROM inv_bitacora WHERE tabla = 'inv_cargos_perdida' AND registro_id = 'cg-6' AND accion = 'UPDATE' ORDER BY id")
    t.ok(bv.length === 2 && Number(bv[0].a) === 3000 && Number(bv[0].d) === 2500 && bv[0].u === 'Usuario talento' && Number(bv[1].d) === 2000, 'la bitácora guarda el antes y el después de cada ajuste del valor cobrado')
    for (const [rol, api] of [['capturista', cap], ['mantenimiento', mtt], ['adquisiciones', adq], ['finanzas', env.api('finanzas')], ['tesoreria', env.api('tesoreria')], ['solicitante', env.api('solicitante')]]) {
      t.estado(await api.patch('inv_cargos_perdida', 'id=eq.cg-6', { valor_cobrado: 1 }), 403, `${rol} NO cambia valor_cobrado (403)`)
      t.estado(await api.patch('inv_cargos_perdida', 'id=eq.cg-6', { estado_cobro: 'pagado', motivo_resolucion: 'x' }), 403, `${rol} NO cambia estado_cobro (403)`)
    }
    await err(tal.patch('inv_cargos_perdida', 'id=eq.cg-6', { participante_id: 'c-2' }), 'talento no cambia la persona del cargo', 'No se puede cambiar la persona')
    await err(adm.patch('inv_cargos_perdida', 'id=eq.cg-6', { participante_id: 'c-2' }), 'ni admin: una vez puesta la persona no se cambia', 'No se puede cambiar la persona')
    t.estado(await adm.patch('inv_cargos_perdida', 'id=eq.cg-s', { participante_id: 'c-2' }), 200, 'admin sí liga un cargo anterior (sin persona) a una persona del Directorio')
    t.igual(avisos().length, 9, 'ligarlo después no genera aviso (el aviso es al crear el cargo)')
    t.estado(await tal.get('inv_cargos_perdida', 'id=eq.cg-6'), 200, 'talento lee los cargos')
    t.estado(await mtt.get('inv_cargos_perdida', 'id=eq.cg-6'), 200, 'y los custodios también')
    const nc = Number(env.sql('SELECT COUNT(*) c FROM inv_cargos_perdida')[0].c)
    t.estado(await adm.delete('inv_cargos_perdida', 'id=eq.cg-6'), 405, 'DELETE de un cargo -> 405')
    t.estado(await tal.delete('inv_cargos_perdida', 'id=eq.cg-6'), 405, 'talento: DELETE -> 405')
    t.igual(Number(env.sql('SELECT COUNT(*) c FROM inv_cargos_perdida')[0].c), nc, 'nada se borró')

    // ============================================================================================================== cmp_config
    t.grupo('cmp_config: cláusula de la responsiva y días de alerta (sembradas de forma idempotente)')
    const cfg = (k) => env.sql(`SELECT valor FROM cmp_config WHERE clave = '${k}'`)[0]?.valor
    t.igual(JSON.parse(cfg('inv_responsiva_clausula')), CLAUSULA, 'cláusula propuesta por omisión (texto del contrato)')
    t.igual(JSON.parse(cfg('inv_dias_adeudo_alerta')), 15, 'inv_dias_adeudo_alerta = 15')
    t.ok(env.sql("SELECT descripcion d FROM cmp_config WHERE clave = 'inv_responsiva_clausula'")[0].d.includes('validar con Legal/RH'), 'la descripción advierte «validar con Legal/RH»')
    t.estado(await adm.patch('cmp_config', 'clave=eq.inv_responsiva_clausula', { valor: 'Texto editado por Dirección.' }), 200, 'admin edita la cláusula')
    for (const [rol, api] of [['talento', tal], ['capturista', cap], ['mantenimiento', mtt], ['adquisiciones', adq]]) {
      t.estado(await api.patch('cmp_config', 'clave=eq.inv_responsiva_clausula', { valor: 'No' }), 403, `${rol} NO edita la cláusula (403)`)
      t.estado(await api.get('cmp_config', 'clave=eq.inv_responsiva_clausula'), 200, `${rol} la lee (para imprimir la responsiva)`)
    }
    const sql105 = fs.readFileSync(path.join(RAIZ, 'database', 'sql', 'm105_inv_cargos_perdida_cobro.sql'), 'utf8')
    const insert = sql105.slice(sql105.indexOf('INSERT INTO `cmp_config`'))
    env.sql(insert)
    env.sql(insert)
    t.igual(JSON.parse(cfg('inv_responsiva_clausula')), 'Texto editado por Dirección.', 'volver a correr la siembra NO pisa lo que Dirección editó')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_config WHERE clave IN ('inv_responsiva_clausula', 'inv_dias_adeudo_alerta')")[0].c, '2', 'y no duplica las claves')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_config")[0].c, '20', 'cmp_config pasa de 18 a 20 claves')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
