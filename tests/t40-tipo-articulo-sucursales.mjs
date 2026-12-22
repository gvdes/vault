// «Tipo» de artículo de Mantenimiento (m106) y alta/edición de sucursales con su punto en el mapa sin tocar código:
//   - Mantenimiento pone y corrige el tipo en herramienta, equipo y material, también en los ya registrados;
//   - un bloque donde unas filas traen tipo y otras no entra completo (así lo manda el cargador);
//   - el traslado de material copia el tipo al registro nuevo del destino;
//   - una sucursal se da de alta, se le corrige el punto y se da de baja con motivo; nada se borra.
// Datos 100 % ficticios (@ejemplo.mx).
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

export async function correr() {
  const t = new Pruebas('t40-tipo-sucursales')
  const env = await crearEntorno('t40', { bootstrapExtra: null })
  try {
    const mtt = env.api('mantenimiento')
    const cap = env.api('capturista')
    const tal = env.api('talento')
    const fila = (sql) => env.sql(sql)[0]
    const pieza = (id, extra = {}) => ({ id, familia_id: 'fam-herramienta', modelo: 'Modelo ' + id, marca: 'MarcaUno', numero_serie: 'TP-' + id, estado: 'disponible', ubicacion_id: 'of-mantenimiento', ...extra })
    const material = (id, extra = {}) => ({ id, familia_id: 'fam-material', nombre: 'Cable de prueba ' + id, unidad_medida: 'metro', ubicacion_id: 'of-mantenimiento', ...extra })

    t.grupo('Mantenimiento captura el tipo, en bloque y con filas que no lo traen')
    t.estado(await mtt.post('inv_equipos', [pieza('h1', { tipo_articulo: 'Taladro' }), pieza('h2'), pieza('h3', { tipo_articulo: 'Caladora' })]), 201, 'bloque de herramienta con y sin tipo')
    t.igual(env.sql("SELECT tipo_articulo t FROM inv_equipos WHERE id IN ('h1','h2','h3') ORDER BY id").map((r) => r.t || null), ['Taladro', null, 'Caladora'], 'cada pieza quedó con su tipo')
    t.estado(await mtt.post('inv_materiales', [material('m1'), material('m2', { tipo_articulo: 'Cable eléctrico' })]), 201, 'bloque de material sin y con tipo (la primera fila no lo trae)')
    t.igual(env.sql("SELECT tipo_articulo t FROM inv_materiales WHERE id IN ('m1','m2') ORDER BY id").map((r) => r.t || null), [null, 'Cable eléctrico'], 'la fila que sí lo trae no lo pierde')

    t.grupo('También en lo ya registrado')
    t.estado(await mtt.patch('inv_equipos', 'id=eq.h2', { tipo_articulo: 'Escalera' }), 200, 'pone el tipo a una pieza ya registrada')
    t.estado(await mtt.patch('inv_materiales', 'id=eq.m1', { tipo_articulo: 'Cable de red' }), 200, 'pone el tipo a un material ya registrado')
    t.igual([fila("SELECT tipo_articulo t FROM inv_equipos WHERE id = 'h2'").t, fila("SELECT tipo_articulo t FROM inv_materiales WHERE id = 'm1'").t], ['Escalera', 'Cable de red'], 'quedaron guardados')
    t.estado(await tal.patch('inv_equipos', 'id=eq.h1', { tipo_articulo: 'Otro' }), 403, 'quien no lleva inventario no lo cambia')

    t.grupo('El traslado conserva el tipo')
    t.estado(await mtt.patch('inv_materiales', 'id=eq.m2', { cantidad_actual: 30 }), 200, 'existencia inicial')
    const rt = await mtt.rpc('trasladar_material', { p_material_id: 'm2', p_destino_id: 'of-talento', p_cantidad: 10, p_fecha: '2026-12-22', p_solicito: 'Gerente', p_responsable: 'Resp', p_entrego: 'Entrega' })
    t.estado(rt, 200, 'traslado de 10 metros a otra ubicación')
    t.igual(env.sql("SELECT tipo_articulo t FROM inv_materiales WHERE nombre = 'Cable de prueba m2' AND ubicacion_id = 'of-talento'").map((r) => r.t), ['Cable eléctrico'], 'el registro nuevo del destino trae el mismo tipo')

    t.grupo('Sucursales: alta, punto en el mapa y baja, sin tocar código')
    const punto = () => fila("SELECT lat, lng, activo FROM inv_ubicaciones WHERE id = 'suc-nueva'")
    t.estado(await mtt.post('inv_ubicaciones', { id: 'suc-nueva', nombre: 'Sucursal Ejemplo Norte', tipo: 'sucursal', activo: true, orden: 0, notas: 'Av. de Ejemplo 1', lat: 20.67, lng: -103.35 }), 201, 'Mantenimiento da de alta una sucursal con su punto')
    t.ok(Number(punto().lat) === 20.67 && Number(punto().lng) === -103.35, 'se guardó el punto', punto())
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.suc-nueva', { lat: 19.04, lng: -98.2 }), 200, 'Soporte corrige el punto')
    t.ok(Number(punto().lat) === 19.04 && Number(punto().lng) === -98.2, 'quedó el punto nuevo', punto())
    t.estado(await mtt.patch('inv_ubicaciones', 'id=eq.suc-nueva', { activo: false, motivo_baja: 'Cierre de la sucursal' }), 200, 'se da de baja con motivo')
    t.igual(Number(punto().activo), 0, 'queda inactiva, no se borra')
    const rd = await mtt.delete('inv_ubicaciones', 'id=eq.suc-nueva')
    t.ok(rd.status >= 400, `borrarla no se puede -> ${rd.status}`)
    t.igual(Number(fila("SELECT COUNT(*) c FROM inv_ubicaciones WHERE id = 'suc-nueva'").c), 1, 'sigue ahí')

    t.grupo('Talento no puede cerrar una sucursal que todavía tiene equipo (aunque sea de un inventario que él no ve)')
    t.estado(await tal.post('inv_ubicaciones', { id: 'suc-ocupada', nombre: 'Sucursal Ejemplo Sur', tipo: 'sucursal', activo: true, orden: 0 }), 201, 'Talento abre una sucursal')
    t.estado(await mtt.post('inv_equipos', [pieza('h9', { ubicacion_id: 'suc-ocupada' })]), 201, 'Mantenimiento deja ahí una herramienta')
    const rb = await tal.patch('inv_ubicaciones', 'id=eq.suc-ocupada', { activo: false, motivo_baja: 'Cierre' })
    t.ok(rb.status >= 400, `la baja se rechaza -> ${rb.status}`)
    t.igual(Number(fila("SELECT activo FROM inv_ubicaciones WHERE id = 'suc-ocupada'").activo), 1, 'sigue activa')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
