// Directorio de participantes: Adquisiciones (rol `adquisiciones`: Hugo de TI, Rubén y Mauricio) da de alta, cambia de sucursal y da de baja / reactiva a los
// SOLICITANTES (líderes de área) y SOLO a ellos (ParticipantesGuard: roles viejos y nuevos exactamente ['solicitante']).
//   - qué sí: alta, nombre, correo, área, sucursal, puesto, baja y reactivación de un solicitante;
//   - qué no: dar de alta o editar a quien tenga otro rol (infraestructura, mantenimiento, talento, auditor, finanzas, comprador...), quitar o agregar roles,
//     el tope de aprobación; el correo duplicado sigue dando 409; la bitácora registra quién hizo cada cambio;
//   - los demás roles siguen igual (tesoreria, cuentas_por_pagar, finanzas, mantenimiento, solicitante, capturista 403...) y admin, talento y capturista
//     conservan lo que podían. Datos 100 % ficticios (@ejemplo.mx).
import { Pruebas } from './lib/t.mjs'
import { entorno, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

const MSG = 'Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.'

export async function correr() {
  const t = new Pruebas('t35-participantes-adquisiciones')
  const env = await entorno('t35')
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    const ubic = env.sql('SELECT id FROM inv_ubicaciones ORDER BY id LIMIT 2').map((r) => r.id)
    const fila = (id) => env.sql(`SELECT * FROM cmp_participantes WHERE id = ${sq(id)}`)[0]
    const n = () => Number(env.sql('SELECT COUNT(*) c FROM cmp_participantes')[0].c)
    const sembrar = (id, roles, extra = {}) => env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles, activo, tope_aprobacion) VALUES (${sq(id)}, ${sq(extra.nombre ?? 'Perfil ' + id)}, ${sq(id + '@ejemplo.mx')}, ${sq(JSON.stringify(roles))}, 1, ${extra.tope ?? 'NULL'})`)
    // perfiles que Adquisiciones NO debe tocar
    sembrar('p-inf', ['infraestructura'])
    sembrar('p-mtt', ['mantenimiento'])
    sembrar('p-tal', ['talento'])
    sembrar('p-aud', ['auditor'])
    sembrar('p-fin', ['finanzas'], { tope: 10000 })
    sembrar('p-com', ['comprador'])
    sembrar('p-dir', ['direccion'])
    sembrar('p-vacio', [])
    sembrar('p-mixto', ['solicitante', 'mantenimiento'])
    sembrar('p-sol', ['solicitante'])   // un solicitante ya existente

    // ------------------------------------------------------------------------------------------------------------------ lo que SÍ puede
    t.grupo('Adquisiciones administra solicitantes: alta, sucursal, baja y reactivación')
    const alta = { id: 'sol-1', nombre: 'Líder de Área Uno', correo: 'lider1@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: ubic[0], puesto: 'Jefe de área', roles: ['solicitante'] }
    t.estado(await adq.post('cmp_participantes', alta), 201, 'alta de un solicitante (nombre, correo, área, sucursal, puesto)')
    let f = fila('sol-1')
    t.ok(f.nombre === alta.nombre && f.correo === alta.correo && f.area === 'Mantenimiento' && f.ubicacion_id === ubic[0] && f.puesto === 'Jefe de área' && f.activo === '1' && f.tope_aprobacion === null && JSON.parse(f.roles).join() === 'solicitante', 'queda guardado, activo, solo con el rol solicitante y sin tope')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.sol-1', { ubicacion_id: ubic[1] }), 200, 'cambio de sucursal')
    t.igual(fila('sol-1').ubicacion_id, ubic[1], 'la sucursal cambió')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.sol-1', { nombre: 'Líder de Área 1', correo: 'lider.uno@ejemplo.mx', area: 'Sistemas', puesto: 'Coordinador' }), 200, 'cambio de nombre, correo, área y puesto')
    t.ok(fila('sol-1').nombre === 'Líder de Área 1' && fila('sol-1').correo === 'lider.uno@ejemplo.mx' && fila('sol-1').area === 'Sistemas' && fila('sol-1').puesto === 'Coordinador', 'quedaron los datos nuevos')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.sol-1', { activo: false, motivo_baja: 'Ya no es líder de área', baja_por: 'Usuario adquisiciones', baja_at: '2026-11-02T10:00:00-06:00' }), 200, 'baja (activo = false con motivo)')
    t.ok(fila('sol-1').activo === '0' && fila('sol-1').motivo_baja === 'Ya no es líder de área', 'dado de baja con su motivo (nada se borra)')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.sol-1', { activo: true, motivo_baja: null, baja_por: null, baja_at: null }), 200, 'reactivación')
    t.igual(fila('sol-1').activo, '1', 'activo otra vez')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.p-sol', { ubicacion_id: ubic[0] }), 200, 'también un solicitante que dio de alta otro usuario (p. ej. Talento)')
    t.estado(await adq.get('cmp_participantes', 'id=eq.p-fin'), 200, 'Adquisiciones sigue LEYENDO todo el directorio (la lectura no cambió)')
    t.ok((await adq.get('cmp_participantes')).json.length === n(), 'y ve todos los participantes')

    // ------------------------------------------------------------------------------------------------------------------ rechazos
    t.grupo('Adquisiciones NO da de alta a quien no sea solicitante ni asigna otros roles')
    const antes = n()
    let k = 0
    for (const roles of [['finanzas'], ['comprador'], ['infraestructura'], ['mantenimiento'], ['talento'], ['auditor'], ['direccion'], ['solicitante', 'infraestructura'], ['solicitante', 'finanzas'], []]) {
      k++
      await esperaError(t, adq.post('cmp_participantes', { id: `r-${k}`, nombre: 'X', correo: `r${k}@ejemplo.mx`, roles }), `alta con roles ${JSON.stringify(roles)}`, 'solo administra a los solicitantes', 400)
    }
    await esperaError(t, adq.post('cmp_participantes', { id: 'r-sin', nombre: 'X', correo: 'rsin@ejemplo.mx' }), 'alta sin indicar roles (queda vacío)', 'solo administra a los solicitantes', 400)
    t.igual(msg(await adq.post('cmp_participantes', { id: 'r-msg', nombre: 'X', correo: 'rmsg@ejemplo.mx', roles: ['finanzas'] })), MSG, 'el mensaje es claro y en español')
    t.igual(n(), antes, 'ninguna alta rechazada dejó fila')
    await esperaError(t, adq.post('cmp_participantes', { id: 'r-tope', nombre: 'X', correo: 'rtope@ejemplo.mx', roles: ['solicitante'], tope_aprobacion: 5000 }), 'alta de solicitante con tope de aprobación', 'tope de aprobación solo lo asigna Dirección', 400)

    t.grupo('Adquisiciones NO edita a quien tenga otro rol')
    for (const [id, quien] of [['p-inf', 'infraestructura'], ['p-mtt', 'mantenimiento'], ['p-tal', 'talento'], ['p-aud', 'auditor'], ['p-fin', 'finanzas'], ['p-com', 'comprador'], ['p-dir', 'direccion'], ['p-vacio', 'sin roles'], ['p-mixto', 'solicitante + mantenimiento']]) {
      await esperaError(t, adq.patch('cmp_participantes', `id=eq.${id}`, { nombre: 'Cambio no permitido' }), `editar el nombre de un participante «${quien}»`, 'solo administra a los solicitantes', 400)
      await esperaError(t, adq.patch('cmp_participantes', `id=eq.${id}`, { activo: false, motivo_baja: 'x' }), `dar de baja a un participante «${quien}»`, 'solo administra a los solicitantes', 400)
      await esperaError(t, adq.patch('cmp_participantes', `id=eq.${id}`, { ubicacion_id: ubic[0] }), `cambiar de sucursal a un participante «${quien}»`, 'solo administra a los solicitantes', 400)
    }
    t.ok(fila('p-inf').nombre === 'Perfil p-inf' && fila('p-inf').activo === '1' && fila('p-fin').activo === '1' && fila('p-fin').tope_aprobacion === '10000.00', 'los perfiles de otros roles quedaron intactos')
    t.grupo('Adquisiciones NO quita ni agrega roles a un solicitante, ni le pone tope')
    for (const roles of [[], ['solicitante', 'mantenimiento'], ['solicitante', 'finanzas'], ['mantenimiento'], ['finanzas'], ['comprador'], ['infraestructura']]) {
      await esperaError(t, adq.patch('cmp_participantes', 'id=eq.sol-1', { roles }), `cambiar los roles de un solicitante a ${JSON.stringify(roles)}`, 'solo administra a los solicitantes', 400)
    }
    t.estado(await adq.patch('cmp_participantes', 'id=eq.sol-1', { roles: ['solicitante'] }), 200, 'dejar los roles igual (['+"'solicitante'"+']) no es un cambio')
    await esperaError(t, adq.patch('cmp_participantes', 'id=eq.sol-1', { tope_aprobacion: 1 }), 'ponerle tope de aprobación a un solicitante', 'tope de aprobación solo lo asigna Dirección', 400)
    t.igual(JSON.parse(fila('sol-1').roles), ['solicitante'], 'sus roles siguen siendo solo solicitante')
    t.igual(fila('sol-1').tope_aprobacion, null, 'y sin tope')

    t.grupo('correo duplicado y bitácora')
    t.estado(await adq.post('cmp_participantes', { id: 'dup-1', nombre: 'Otro', correo: 'LIDER.UNO@ejemplo.mx', roles: ['solicitante'] }), 409, 'correo duplicado (sin distinguir mayúsculas) -> 409')
    t.estado(await adq.patch('cmp_participantes', 'id=eq.p-sol', { correo: 'lider.uno@ejemplo.mx' }), 409, 'cambiar a un correo que ya tiene otro -> 409')
    const bit = env.sql("SELECT usuario_nombre u, usuario_id id, accion a, JSON_UNQUOTE(JSON_EXTRACT(antes, '$.ubicacion_id')) ua, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.ubicacion_id')) ud FROM inv_bitacora WHERE tabla = 'cmp_participantes' AND registro_id = 'sol-1' ORDER BY id")
    t.ok(bit.length >= 5 && bit[0].a === 'INSERT' && bit[0].u === 'Usuario adquisiciones' && !!bit[0].id, 'la bitácora registra el ALTA con quién la hizo (nombre e id de usuario)')
    const cs = bit.find((b) => b.a === 'UPDATE' && b.ua === ubic[0] && b.ud === ubic[1])
    t.ok(cs && cs.u === 'Usuario adquisiciones', 'y el cambio de sucursal con el antes y el después')
    t.ok(bit.filter((b) => b.a === 'UPDATE').every((b) => b.u === 'Usuario adquisiciones'), 'todos los cambios quedan a nombre de quien los hizo')

    // ------------------------------------------------------------------------------------------------------------------ los demás roles
    t.grupo('los demás roles siguen igual')
    // (mantenimiento ya NO está aquí: desde la Fase 1 «solo inventario» administra colaboradores y solicitantes, como Adquisiciones; lo prueba t37)
    for (const rol of ['tesoreria', 'cuentas_por_pagar', 'finanzas', 'solicitante']) {
      t.estado(await A(rol).post('cmp_participantes', { id: `no-${rol}`, nombre: 'X', correo: `no-${rol}@ejemplo.mx`, roles: ['solicitante'] }), 403, `${rol} NO da de alta participantes (403)`)
      t.estado(await A(rol).patch('cmp_participantes', 'id=eq.p-sol', { nombre: 'No' }), 403, `${rol} NO modifica participantes (403)`)
    }
    t.estado(await anon.post('cmp_participantes', { id: 'no-anon', nombre: 'X', correo: 'no-anon@ejemplo.mx', roles: ['solicitante'] }), 401, 'anónimo NO da de alta (401)')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_participantes WHERE id LIKE 'no-%'")[0].c, '0', 'los rechazados no dejaron fila')
    t.ok(fila('p-sol').nombre === 'Perfil p-sol', 'el solicitante existente no cambió')
    t.estado(await A('capturista').get('cmp_participantes', 'limit=1'), 200, 'quién lee no cambió (capturista lee)')
    t.estado(await A('tesoreria').get('cmp_participantes', 'limit=1'), 200, 'tesorería sigue leyendo')

    t.grupo('admin, talento y capturista conservan lo que podían')
    t.estado(await A('admin').post('cmp_participantes', { id: 'ad-1', nombre: 'Aprobador', correo: 'ad1@ejemplo.mx', roles: ['finanzas'], tope_aprobacion: 5000 }), 201, 'admin da de alta a un aprobador con tope')
    t.estado(await A('admin').patch('cmp_participantes', 'id=eq.p-inf', { nombre: 'Infra Editado' }), 200, 'admin edita a quien sea')
    t.estado(await A('talento').post('cmp_participantes', { id: 'ta-1', nombre: 'Sol Talento', correo: 'ta1@ejemplo.mx', roles: ['solicitante'] }), 201, 'talento da de alta a un solicitante')
    t.estado(await A('talento').post('cmp_participantes', { id: 'ta-2', nombre: 'Infra Talento', correo: 'ta2@ejemplo.mx', roles: ['infraestructura'] }), 201, 'talento da de alta a otros perfiles (infraestructura)')
    t.estado(await A('talento').patch('cmp_participantes', 'id=eq.p-mtt', { area: 'Mtto' }), 200, 'talento edita a un perfil de mantenimiento')
    await esperaError(t, A('talento').patch('cmp_participantes', 'id=eq.p-fin', { nombre: 'No' }), 'talento NO toca roles críticos (finanzas)', 'solo los administra Dirección', 400)
    await esperaError(t, A('talento').post('cmp_participantes', { id: 'ta-3', nombre: 'X', correo: 'ta3@ejemplo.mx', roles: ['finanzas'] }), 'ni los asigna', 'solo los administra Dirección', 400)
    t.estado(await A('capturista').post('cmp_participantes', { id: 'ca-1', nombre: 'Sol Capturista', correo: 'ca1@ejemplo.mx', roles: ['solicitante'] }), 201, 'capturista da de alta a un solicitante')
    t.estado(await A('capturista').patch('cmp_participantes', 'id=eq.p-aud', { area: 'Auditoría' }), 200, 'capturista edita a un auditor (como antes)')
    await esperaError(t, A('capturista').patch('cmp_participantes', 'id=eq.p-tal', { tope_aprobacion: 1 }), 'capturista no asigna tope', 'tope de aprobación solo lo asigna Dirección', 400)
  } finally {
    await env.detener()
  }
  return t.resumen()
}
