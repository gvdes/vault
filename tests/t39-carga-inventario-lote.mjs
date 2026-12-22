// «Cargar inventario existente» (Excel/CSV) del SPA: lo que el cargador espera del servidor. Cubre:
//   - un POST con VARIOS equipos (un bloque de 40) lo hace Uriel (capturista) en una sola petición y queda todo, con su bitácora;
//   - es ATÓMICO: una fila mala (asignado sin responsable, disponible con responsable, serie repetida, familia de otro dominio) revierte el bloque
//     completo; por eso el cargador reintenta fila por fila y una fila mala no detiene a las demás;
//   - cada custodio solo carga su dominio (capturista: Sistemas; mantenimiento: Mantenimiento); capturista no crea materiales ni proveedores del catálogo;
//   - serie única (409 / 23505), series PENDIENTE-* repetibles, compra_ref único (reimportar no duplica);
//   - movimientos de alta en bloque, entradas de material en bloque, ubicaciones nuevas (hijos) por custodio;
//   - el resumen de la carga se escribe en inv_auditoria (bitácora ligera) y nada se borra;
//   - el límite de peticiones NO aplica a quien tiene sesión (60 escrituras seguidas, ninguna 429).
// Datos 100 % ficticios (@ejemplo.mx).
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const sq = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const msg = (r) => (r && r.json && typeof r.json.message === 'string' ? r.json.message : '')

export async function correr() {
  const t = new Pruebas('t39-carga-inventario-lote')
  const env = await crearEntorno('t39', { bootstrapExtra: null })
  try {
    const cap = env.api('capturista')
    const mtt = env.api('mantenimiento')
    const adm = env.api('admin')
    const tal = env.api('talento')
    const cuenta = (sql) => Number(env.sql(sql)[0].c)
    const equipo = (id, extra = {}) => ({ id, familia_id: 'fam-laptops', modelo: 'Laptop de carga', marca: 'MarcaUno', numero_serie: 'CG-' + id, estado: 'disponible', ubicacion_id: 'of-adquisiciones', costo_total: 1000, compra_ref: 'inv-' + id, ...extra })

    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, puesto, roles, activo) VALUES ('p-ana', 'Ana Prueba', 'ana@ejemplo.mx', 'Analista', '[]', 1), ('p-off', 'Baja Prueba', 'baja@ejemplo.mx', 'Auxiliar', '[]', 0)`)

    t.grupo('Un bloque de 40 equipos de Sistemas en UNA petición (Uriel, capturista)')
    const bloque = Array.from({ length: 40 }, (_, i) => equipo(`b1-${i}`, i === 0 ? { estado: 'asignado', responsable_id: 'p-ana', numero_serie: 'CG-ASIG' } : {}))
    const r1 = await cap.post('inv_equipos', bloque)
    t.estado(r1, 201, 'POST de 40 equipos (array) -> 201')
    t.igual(cuenta("SELECT COUNT(*) c FROM inv_equipos WHERE id LIKE 'b1-%'"), 40, 'quedaron los 40')
    const a = env.sql("SELECT usuario_asignado u, puesto p, responsable_id r FROM inv_equipos WHERE id = 'b1-0'")[0]
    t.ok(a.r === 'p-ana' && a.u === 'Ana Prueba' && a.p === 'Analista', 'el equipo asignado toma nombre y puesto del Directorio (el cargador manda solo responsable_id)', a)
    const bit = cuenta("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id LIKE 'b1-%'")
    t.ok(bit >= 40, `la bitácora del servidor registra un evento por equipo (${bit})`)

    t.grupo('Movimientos de alta en bloque y resumen de la carga en inv_auditoria')
    const movs = bloque.map((e) => ({ id: `${e.id}-mov`, equipo_id: e.id, fecha: new Date().toISOString(), tipo: 'asignacion', ubicacion_nueva_id: 'of-adquisiciones', estado_nuevo: e.estado, motivo: 'Alta de equipo (carga masiva de inventario existente)', registrado_por: 'Uriel Prueba' }))
    t.estado(await cap.post('inv_equipos_movimientos', movs), 201, 'POST de 40 movimientos (array)')
    t.igual(cuenta("SELECT COUNT(*) c FROM inv_equipos_movimientos WHERE id LIKE 'b1-%-mov'"), 40, 'quedaron los 40 movimientos')
    t.estado(await cap.post('inv_auditoria', { id: 'carga-1', fecha: new Date().toISOString(), usuario: 'Uriel Prueba', accion: 'carga_masiva', entidad: 'inv_equipos', entidad_id: null, detalle: 'Carga masiva de inventario existente (Sistemas): archivo prueba.xlsx, 40 filas' }), 201, 'el resumen se escribe en inv_auditoria (la bitácora ligera que cualquier sesión puede escribir)')
    t.estado(await cap.post('inv_bitacora', { id: 'x', tabla: 'inv_equipos', accion: 'alta' }), 403, 'la bitácora principal NO se escribe desde el cliente (la escribe el servidor)')

    t.grupo('El bloque es atómico: una fila mala lo revierte entero (por eso el cargador reintenta fila por fila)')
    const malo = async (fila, desc, estado, needle) => {
      const antes = cuenta("SELECT COUNT(*) c FROM inv_equipos")
      const r = await cap.post('inv_equipos', [equipo('ok-1'), equipo('ok-2'), fila, equipo('ok-3')])
      t.ok(r.status === estado && (!needle || msg(r).toLowerCase().includes(needle.toLowerCase())), `${desc} -> ${r.status} «${msg(r).slice(0, 90)}»`)
      t.igual(cuenta("SELECT COUNT(*) c FROM inv_equipos"), antes, `${desc}: no quedó ninguna fila del bloque`)
    }
    await malo(equipo('m-1', { estado: 'asignado' }), 'asignado sin responsable', 400, 'necesita responsable')
    await malo(equipo('m-2', { estado: 'disponible', responsable_id: 'p-ana' }), 'disponible con responsable', 400, '')
    await malo(equipo('m-3', { estado: 'asignado', responsable_id: 'p-off' }), 'responsable dado de baja del Directorio', 400, '')
    await malo(equipo('m-4', { numero_serie: 'CG-b1-5' }), 'serie ya registrada', 409, '')
    await malo(equipo('m-6', { familia_id: 'fam-herramienta' }), 'familia de Mantenimiento cargada por Soporte', 403, '')
    await malo(equipo('m-7', { compra_ref: 'inv-b1-3' }), 'compra_ref repetida (reimportar no duplica)', 409, '')
    // la repetida dentro del bloque se prueba con dos filas
    const antesDup = cuenta('SELECT COUNT(*) c FROM inv_equipos')
    const rd = await cap.post('inv_equipos', [equipo('d-1', { numero_serie: 'CG-REP' }), equipo('d-2', { numero_serie: 'CG-REP' })])
    t.ok(rd.status === 409, `dos filas con la misma serie en el mismo bloque -> ${rd.status}`)
    t.igual(cuenta('SELECT COUNT(*) c FROM inv_equipos'), antesDup, 'y no quedó ninguna')

    t.grupo('Fila por fila (el reintento del cargador): las buenas entran, la mala falla sola')
    t.estado(await cap.post('inv_equipos', [equipo('f-1')]), 201, 'fila buena 1')
    t.estado(await cap.post('inv_equipos', [equipo('f-2', { estado: 'asignado' })]), 400, 'fila mala aislada -> 400')
    t.estado(await cap.post('inv_equipos', [equipo('f-3')]), 201, 'fila buena 3 (no la afectó la mala)')

    t.grupo('Series PENDIENTE-* y compra_ref')
    t.estado(await cap.post('inv_equipos', [equipo('p-1', { numero_serie: 'PENDIENTE-ABC123-1', compra_ref: 'inv-p1' }), equipo('p-2', { numero_serie: 'PENDIENTE-ABC123-1', compra_ref: 'inv-p2' })]), 201, 'dos PENDIENTE iguales no chocan (la serie real pendiente se captura después)')

    t.grupo('Cada custodio carga solo su dominio')
    t.estado(await mtt.post('inv_equipos', [equipo('mt-1', { familia_id: 'fam-herramienta', numero_serie: 'MT-1', compra_ref: 'inv-mt1' }), equipo('mt-2', { familia_id: 'fam-equipo-mtto', numero_serie: 'MT-2', compra_ref: 'inv-mt2' })]), 201, 'Claudio (mantenimiento) carga herramienta y equipo en bloque')
    t.estado(await mtt.post('inv_equipos', [equipo('mt-3', { familia_id: 'fam-laptops', numero_serie: 'MT-3', compra_ref: 'inv-mt3' })]), 403, 'Claudio NO carga familias de Sistemas')
    t.estado(await adm.post('inv_equipos', [equipo('ad-1', { numero_serie: 'AD-1', compra_ref: 'inv-ad1' }), equipo('ad-2', { familia_id: 'fam-herramienta', numero_serie: 'AD-2', compra_ref: 'inv-ad2' })]), 201, 'Dirección carga ambos dominios')
    t.estado(await tal.post('inv_equipos', [equipo('tl-1', { numero_serie: 'TL-1', compra_ref: 'inv-tl1' })]), 403, 'Talento no carga inventario')

    t.grupo('Material y proveedores: lo carga Claudio; Uriel no (el cargador no se los ofrece)')
    t.estado(await mtt.post('inv_materiales', [{ id: 'mat-1', familia_id: 'fam-consumible', nombre: 'Cinta de aislar negra', unidad_medida: 'pieza', cantidad_actual: 0, costo_unitario: 0, ubicacion_id: 'of-mantenimiento' }, { id: 'mat-2', familia_id: 'fam-refaccion', nombre: 'Foco LED 12 W', unidad_medida: 'pieza', cantidad_actual: 0, costo_unitario: 0 }]), 201, 'Claudio crea materiales en bloque')
    t.estado(await mtt.post('inv_materiales_entradas', [{ id: 'ent-1', material_id: 'mat-1', cantidad: 40, costo_unitario: 18.5, quien_recibio: 'Claudio Prueba', compra_ref: 'inv-m1' }, { id: 'ent-2', material_id: 'mat-2', cantidad: 120, costo_unitario: 32, quien_recibio: 'Claudio Prueba', compra_ref: 'inv-m2' }]), 201, 'y sus entradas de existencia inicial en bloque')
    t.estado(await mtt.post('inv_materiales_entradas', [{ id: 'ent-3', material_id: 'mat-1', cantidad: 40, compra_ref: 'inv-m1' }]), 409, 'reimportar la misma entrada (compra_ref) no duplica la existencia')
    t.estado(await mtt.patch('inv_materiales', 'id=eq.mat-1', { cantidad_actual: 40, ultimo_costo: 18.5, costo_unitario: 18.5 }), 200, 'la existencia inicial sube con una sola actualización por material')
    t.estado(await cap.post('inv_materiales', { id: 'mat-x', familia_id: 'fam-material', nombre: 'Material de Soporte', unidad_medida: 'pieza' }), 403, 'Uriel NO crea materiales (solo equipos de Sistemas)')
    t.estado(await cap.post('inv_proveedores', { id: 'prv-x', nombre: 'Proveedor Ejemplo' }), 403, 'Uriel NO crea proveedores del catálogo (el cargador deja el nombre como texto)')
    t.estado(await mtt.post('inv_proveedores', { id: 'prv-y', nombre: 'Ferretería Ejemplo' }), 201, 'Claudio sí crea proveedores del catálogo')

    t.grupo('Ubicaciones nuevas (casilla «Crear las ubicaciones que falten»)')
    t.estado(await cap.post('inv_ubicaciones', { id: 'u-raiz', nombre: 'Sucursal Nueva Ejemplo', tipo: 'sucursal', activo: true, orden: 0 }), 201, 'Uriel crea un sitio de primer nivel')
    t.estado(await cap.post('inv_ubicaciones', { id: 'u-piso', nombre: 'Piso 1', tipo: 'piso', padre_id: 'u-raiz', activo: true, orden: 0 }), 201, 'y un hijo (piso)')
    t.estado(await mtt.post('inv_ubicaciones', { id: 'u-bod', nombre: 'Bodega general', tipo: 'bodega', padre_id: 'of-mantenimiento', activo: true, orden: 0 }), 201, 'Claudio crea una bodega bajo Mantenimiento')
    t.estado(await env.api('adquisiciones').post('inv_ubicaciones', { id: 'u-adq', nombre: 'No', tipo: 'area', padre_id: 'u-raiz', activo: true, orden: 0 }), 403, 'Adquisiciones no crea ubicaciones')
    t.ok((await cap.post('inv_ubicaciones', { id: 'u-piso2', nombre: 'Piso 1', tipo: 'piso', padre_id: 'u-raiz', activo: true, orden: 0 })).status >= 400, 'dos hermanos con el mismo nombre se rechazan')
    t.ok((await cap.post('inv_ubicaciones', { id: 'u-raiz2', nombre: 'Raíz con tipo malo', tipo: 'piso', activo: true, orden: 0 })).status >= 400, 'una raíz solo puede ser sucursal, CEDIS u oficina')

    t.grupo('Nada se borra; el límite de peticiones no toca a quien tiene sesión')
    const d = await cap.delete('inv_equipos', 'id=eq.b1-1')
    t.ok(d.status === 405, `DELETE de un equipo sigue siendo 405 (${d.status})`)
    let max429 = 0
    for (let i = 0; i < 60; i++) {
      const r = await cap.post('inv_equipos', [equipo(`rl-${i}`, { numero_serie: `RL-${i}`, compra_ref: `inv-rl${i}` })])
      if (r.status === 429) max429++
    }
    t.igual(max429, 0, '60 escrituras seguidas con sesión: ninguna 429')
    t.igual(cuenta("SELECT COUNT(*) c FROM inv_equipos WHERE id LIKE 'rl-%'"), 60, 'y las 60 quedaron')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
