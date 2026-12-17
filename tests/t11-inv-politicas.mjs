// B1 / Inventario: verificación DIFERENCIAL de las políticas por rol y por ÁREA (010) de TODAS las tablas inv_* contra Postgres de
// referencia: 9 identidades (8 roles + anon) x INSERT y UPDATE de cada tabla, más lecturas restringidas.
// (Las políticas las implementó la fase A en config/politicas.php; aquí se confirma que cuadran con las de Postgres, y que los guards
// de B1 no las alteran.)
import { crearEntorno, ROLES_PG as ROLES } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { crearPg, crearAmbos, mismaDecision, UID } from './lib/inv-pg.mjs'

const TODOS = [...ROLES, 'anon']

export async function correr() {
  const t = new Pruebas('inv-politicas')
  const pg = await crearPg()
  if (!pg) { t.omitida('PGlite no disponible (PGLITE_DIR)'); return t.resumen() }
  const env = await crearEntorno('inv2_' + process.pid, { bootstrapExtra: null })
  try {
    const A = crearAmbos(env, pg)
    // DIFERENCIAS DELIBERADAS respecto al Postgres original (decisiones de la Fase 1 «solo inventario», m103 y m105). Para estas operaciones el Postgres
    // de referencia sigue DENEGANDO (se comprueba) y la API PHP PERMITE a propósito; el resto de la matriz se compara igual que siempre.
    //  - inv_ubicaciones: mantenimiento (custodio) también da de alta y edita ubicaciones del árbol (INSERT y UPDATE).
    //  - inv_cargos_perdida: talento da seguimiento al cobro (estado_cobro, valor_cobrado…); aquí el UPDATE es una nota IGUAL a la que ya puso admin (sin
    //    cambio de columnas), por lo que PHP lo acepta como no-op; que talento NO puede cambiar otras columnas lo prueba t37.
    const DISENO = new Set([
      'inv_ubicaciones INSERT por mantenimiento',
      'inv_ubicaciones UPDATE por mantenimiento',
      'inv_cargos_perdida UPDATE por talento',
    ])
    const cmp = (desc, par, o) => {
      if (!DISENO.has(desc)) return mismaDecision(t, desc, par, o)
      const [p, h] = par
      return t.ok(p.res === 'denegado' && h.res === 'ok', `${desc} (diferencia deliberada de la Fase 1) [pg=${p.res} | php=${h.res}]`)
    }
    const uidPhp = (rol) => env.sql(`SELECT id FROM profiles WHERE username = '${rol}'`)[0].id

    await A.sembrar(`
      insert into inv_equipos (id, familia_id, modelo, numero_serie, costo_total, estado) values
       ('e-sis', 'fam-laptops', 'Lat', 'P-001', 1000, 'disponible'), ('e-mtt', 'fam-herramienta', 'Taladro', 'P-002', 800, 'disponible');
      insert into inv_materiales (id, familia_id, nombre, cantidad_actual, costo_unitario, ubicacion_id) values ('m-a', 'fam-consumible', 'Cloro', 10, 5, 'of-compras');
      insert into inv_mantenimientos_programados (id, nombre, frecuencia_meses, proxima_fecha) values ('mp-seed', 'Revisión', 6, '2026-12-01');
      insert into inv_proveedores (id, nombre) values ('pv-seed', 'Proveedor semilla');
    `)
    // Solicitudes sembradas con creado_por distinto en cada motor (los uuid de usuario no coinciden entre PGlite y MySQL)
    for (const rol of ROLES) {
      await pg.exec(`insert into inv_solicitudes (id, tipo, subtipo, solicitante_nombre, descripcion, creado_por) values ('sol-${rol}', 'sistemas', 'equipo_nuevo', 'Sol ${rol}', 'Pide algo', '${UID[rol]}')`)
      env.sql(`INSERT INTO inv_solicitudes (id, tipo, subtipo, solicitante_nombre, descripcion, creado_por) VALUES ('sol-${rol}', 'sistemas', 'equipo_nuevo', 'Sol ${rol}', 'Pide algo', '${uidPhp(rol)}')`)
    }
    await A.sembrar(`insert into inv_solicitudes (id, tipo, subtipo, solicitante_nombre, descripcion) values ('sol-mtt', 'mantenimiento', 'material', 'Gerente', 'Necesita cloro'), ('sol-sis', 'sistemas', 'reparacion', 'Gerente', 'Laptop rota')`)

    // ------------------------------------------------------------------ INSERT y UPDATE por tabla x rol
    const specs = [
      { tabla: 'inv_ubicaciones', fila: (id) => ({ id, nombre: 'Ubic ' + id, tipo: 'oficina' }), parche: { nombre: 'Renombrada', lat: 19.4 } },
      { tabla: 'inv_familias', fila: (id) => ({ id, tipo: 'sistemas', nombre: 'Fam ' + id, icono: 'x' }), parche: { nombre: 'Renombrada' } },
      { tabla: 'inv_proveedores', fila: (id) => ({ id, nombre: 'Prov ' + id }), parche: { telefono: '555' } },
      { tabla: 'inv_equipos_movimientos', fila: (id) => ({ id, equipo_id: 'e-sis', tipo: 'asignacion', usuario_nuevo: 'Ana' }), parche: { motivo: 'corrección' } },
      { tabla: 'inv_materiales_entradas', fila: (id) => ({ id, material_id: 'm-a', cantidad: 2, costo_unitario: 5, numero_factura: 'F-1' }), parche: { proveedor: 'x' } },
      { tabla: 'inv_materiales_salidas', fila: (id) => ({ id, material_id: 'm-a', cantidad: 1, motivo: 'Uso' }), parche: { motivo: 'corregido' } },
      { tabla: 'inv_mantenimientos_programados', fila: (id) => ({ id, nombre: 'Rev ' + id, frecuencia_meses: 3, proxima_fecha: '2027-01-01' }), parche: { proxima_fecha: '2027-04-01' }, sembrada: 'mp-seed' },
      { tabla: 'inv_mantenimientos_historial', fila: (id) => ({ id, programado_id: 'mp-seed', fecha_realizado: '2026-10-01' }), parche: { notas: 'hecho' } },
      { tabla: 'inv_valuacion_snapshots', fila: (id) => ({ id, label: 'Oct', tipo: 'total', valor_total: 123456.78 }), parche: { label: 'Corregido' } },
      { tabla: 'inv_auditoria', fila: (id) => ({ id, accion: 'consulta', entidad: 'inv_equipos' }), parche: { detalle: 'x' } },
      { tabla: 'inv_solicitudes', fila: (id) => ({ id, tipo: 'sistemas', subtipo: 'equipo_nuevo', solicitante_nombre: 'S', descripcion: 'd' }), parche: { notas: 'nota' }, sembrada: 'sol-sis' },
    ]
    for (const s of specs) {
      t.grupo(`${s.tabla}: INSERT y UPDATE por rol`)
      const idUpd = s.sembrada ?? `${s.tabla}-base`
      if (!s.sembrada) {
        // fila base para los UPDATE (creada por admin en ambos motores)
        const [bp, bh] = await A.ins('admin', s.tabla, s.fila(idUpd))
        t.ok(bp.res === bh.res, `fila base de ${s.tabla} (admin): pg=${bp.res} php=${bh.res}`)
      }
      for (const rol of TODOS) {
        cmp(`${s.tabla} INSERT por ${rol}`, await A.ins(rol, s.tabla, s.fila(`${s.tabla}-${rol}`)))
      }
      for (const rol of TODOS) {
        cmp(`${s.tabla} UPDATE por ${rol}`, await A.upd(rol, s.tabla, idUpd, s.parche))
      }
    }

    // ------------------------------------------------------------------ tablas con alcance por área (equipo)
    t.grupo('responsivas y cargos por pérdida: alcance por área del equipo')
    for (const rol of TODOS) {
      cmp(`inv_responsivas INSERT por ${rol} sobre equipo de SISTEMAS`, await A.ins(rol, 'inv_responsivas', { id: `rs-${rol}`, equipo_id: 'e-sis', folio: `RESP-2026-${rol}`, tipo: 'entrega', responsable: 'Ana' }))
      cmp(`inv_responsivas INSERT por ${rol} sobre equipo de MANTENIMIENTO`, await A.ins(rol, 'inv_responsivas', { id: `rm-${rol}`, equipo_id: 'e-mtt', folio: `RESP-2027-${rol}`, tipo: 'entrega' }))
    }
    for (const rol of TODOS) {
      cmp(`inv_responsivas UPDATE por ${rol} (equipo de Sistemas)`, await A.upd(rol, 'inv_responsivas', 'rs-admin', { documento_url: 'doc.pdf' }))
      cmp(`inv_responsivas UPDATE por ${rol} (equipo de Mantenimiento)`, await A.upd(rol, 'inv_responsivas', 'rm-admin', { notas: 'x' }))
    }
    for (const rol of TODOS) {
      cmp(`inv_cargos_perdida INSERT por ${rol} (equipo de Sistemas)`, await A.ins(rol, 'inv_cargos_perdida', { id: `cs-${rol}`, equipo_id: 'e-sis', valor_calculado: 100, valor_cobrado: 50, motivo: 'pérdida' }))
      cmp(`inv_cargos_perdida INSERT por ${rol} (equipo de Mantenimiento)`, await A.ins(rol, 'inv_cargos_perdida', { id: `cm-${rol}`, equipo_id: 'e-mtt', valor_calculado: 100, valor_cobrado: 100 }))
      cmp(`inv_cargos_perdida INSERT por ${rol} (sin equipo)`, await A.ins(rol, 'inv_cargos_perdida', { id: `cn-${rol}`, valor_calculado: 10, valor_cobrado: 0 }))
    }
    for (const rol of TODOS) {
      cmp(`inv_cargos_perdida UPDATE por ${rol}`, await A.upd(rol, 'inv_cargos_perdida', 'cs-admin', { notas: 'ajuste' }))
    }

    // ------------------------------------------------------------------ solicitudes: update propio pendiente / por dominio
    t.grupo('inv_solicitudes: cancelar la propia pendiente y resolver por dominio')
    for (const rol of ROLES) {
      cmp(`${rol} edita notas de SU propia solicitud pendiente`, await A.upd(rol, 'inv_solicitudes', `sol-${rol}`, { notas: 'mi nota' }))
    }
    for (const rol of ROLES) {
      cmp(`${rol} CANCELA su propia solicitud pendiente (estado -> cancelada)`, await A.upd(rol, 'inv_solicitudes', `sol-${rol}`, { estado: 'cancelada', fecha_cierre: '2026-10-26T10:00:00.000Z' }))
    }
    for (const rol of TODOS) {
      cmp(`${rol} resuelve la solicitud de SISTEMAS de otro`, await A.upd(rol, 'inv_solicitudes', 'sol-sis', { estado: 'pendiente_compra', fecha_estimada: '2026-11-01', atendido_por: 'X' }))
    }
    for (const rol of TODOS) {
      cmp(`${rol} resuelve la solicitud de MANTENIMIENTO de otro`, await A.upd(rol, 'inv_solicitudes', 'sol-mtt', { estado: 'completada', atendido_por: 'Y', fecha_cierre: '2026-10-26T10:00:00.000Z' }))
    }
    cmp('estado inválido de solicitud -> CHECK', await A.upd('admin', 'inv_solicitudes', 'sol-sis', { estado: 'otra' }))
    cmp('solicitud anónima sin campos obligatorios -> NOT NULL', await A.ins('anon', 'inv_solicitudes', { id: 'x-vacia', tipo: 'sistemas' }))
    cmp('solicitud anónima con subtipo inválido -> CHECK', await A.ins('anon', 'inv_solicitudes', { id: 'x-sub', tipo: 'sistemas', subtipo: 'otro', solicitante_nombre: 'S', descripcion: 'd' }))

    // ------------------------------------------------------------------ lecturas
    t.grupo('lecturas: quién ve qué')
    const veOk = async (rol, tabla) => {
      let filas = []
      try { filas = (await pg.como(rol, async () => (await pg.db.query(`select 1 from public.${tabla} limit 1`)).rows)) } catch { filas = [] }
      const r = await env.api(rol).get(tabla, 'limit=1')
      const php = r.status >= 200 && r.status < 300 && Array.isArray(r.json) && r.json.length > 0 ? 've' : 'no-ve'
      return [{ res: filas.length > 0 ? 've' : 'no-ve' }, { res: php }]
    }
    for (const tabla of ['inv_ubicaciones', 'inv_familias']) {
      for (const rol of TODOS) cmp(`${rol} lee ${tabla}`, await veOk(rol, tabla))
    }
    for (const tabla of ['inv_equipos', 'inv_materiales', 'inv_auditorias', 'inv_auditoria_items', 'inv_solicitudes', 'inv_proveedores', 'inv_responsivas', 'inv_cargos_perdida', 'inv_equipos_movimientos', 'inv_valuacion_snapshots']) {
      for (const rol of ['admin', 'capturista', 'solicitante', 'anon']) cmp(`${rol} lee ${tabla}`, await veOk(rol, tabla))
    }
    for (const tabla of ['inv_auditoria', 'inv_bitacora']) {
      for (const rol of TODOS) cmp(`${rol} lee ${tabla}`, await veOk(rol, tabla))
    }
    t.estado(await env.api('capturista').get('inv_bitacora', 'limit=1'), 403, 'PHP: finanzas/admin sí, los demás reciben 403 explícito (Postgres devolvía lista vacía; diferencia documentada)')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
