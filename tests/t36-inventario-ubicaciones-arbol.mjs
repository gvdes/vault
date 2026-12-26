// Árbol de ubicaciones (m103, Fase 1 «solo inventario»): inv_ubicaciones deja de ser plana. Cubre:
//   - esquema (columnas nuevas, las 29 ubicaciones existentes quedan como raíces, CHECK de tipo ampliado);
//   - reglas del servidor (UbicacionesGuard): raíz = sitio (sucursal|cedis|oficina), hijo = piso|area|bodega|sala|anaquel|otro, profundidad máxima 6,
//     sin ciclos al mover, nombre único entre hermanos activos (sin distinguir mayúsculas, acentos ni espacios), activo solo bajo padre activo,
//     lat/lng solo en raíces, baja con motivo y sin hijos activos / equipos / material con existencia / auditorías en curso en el subárbol,
//     reactivación solo con el padre activo (limpia el motivo);
//   - permisos por rol (escriben admin, capturista y mantenimiento; los demás 403/401; lectura abierta);
//   - DELETE 405 con bitácora y alerta a Dirección;
//   - la ruta completa («Sucursal › Piso 2 › Bodega») en las respuestas públicas (verificar equipo/material por QR y auditoría pública), sin costos.
// Datos 100 % ficticios (@ejemplo.mx).
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const msg = (r) => (r && r.json && typeof r.json.message === 'string' ? r.json.message : '')

export async function correr() {
  const t = new Pruebas('t36-inventario-ubicaciones-arbol')
  const env = await crearEntorno('t36', { bootstrapExtra: null })
  try {
    const cap = env.api('capturista')
    const mtt = env.api('mantenimiento')
    const adm = env.api('admin')
    const fila = (id) => env.sql(`SELECT * FROM inv_ubicaciones WHERE id = '${id}'`)[0]
    const total = () => Number(env.sql('SELECT COUNT(*) c FROM inv_ubicaciones')[0].c)
    const err = async (promesa, desc, needle, estado = 400) => {
      const r = await promesa
      t.ok(r.status === estado && msg(r).toLowerCase().includes(needle.toLowerCase()), `${desc} -> ${r.status} «${msg(r).slice(0, 110)}»${r.status === estado ? '' : ' (esperado ' + estado + ' con «' + needle + '»)'}`)
      return r
    }
    // Dirección: recibe las alertas de intento de borrado
    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles) VALUES ('p-dir', 'Dirección Prueba', 'direccion@ejemplo.mx', '["direccion"]')`)

    // ------------------------------------------------------------------------------------------------------------------ esquema
    t.grupo('esquema: columnas nuevas y ubicaciones existentes como raíces')
    const cols = env.sql("SELECT COLUMN_NAME n, COLUMN_TYPE ty, IS_NULLABLE nu, COLUMN_DEFAULT d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'inv_ubicaciones'")
    const col = (n) => cols.find((c) => c.n === n)
    t.ok(['padre_id', 'codigo', 'notas', 'orden', 'motivo_baja', 'created_at', 'updated_at'].every((c) => col(c)), 'existen padre_id, codigo, notas, orden, motivo_baja, created_at y updated_at')
    t.ok(col('padre_id').ty === 'varchar(64)' && col('padre_id').nu === 'YES' && col('codigo').ty === 'varchar(40)' && col('motivo_baja').ty === 'varchar(500)' && col('orden').nu === 'NO' && col('orden').d === '0', 'tipos: padre_id VARCHAR(64) NULL, codigo VARCHAR(40), motivo_baja VARCHAR(500), orden INT NOT NULL DEFAULT 0')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_ubicaciones WHERE padre_id IS NOT NULL")[0].c, '0', 'ninguna de las existentes tiene padre (todas quedan como raíces: nada se movió solo)')
    t.igual(total(), 29, 'siguen las 29 ubicaciones sembradas')
    t.ok(env.sql("SELECT COUNT(*) c FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = 'inv_ubicaciones' AND constraint_type = 'FOREIGN KEY' AND constraint_name = 'inv_ubicaciones_padre_id_fkey'")[0].c === '1', 'FK padre_id -> inv_ubicaciones (RESTRICT, sin CASCADE)')
    t.ok(['RESTRICT', 'NO ACTION'].includes(env.sql("SELECT DELETE_RULE r FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND constraint_name = 'inv_ubicaciones_padre_id_fkey'")[0].r), 'la FK no es CASCADE (RESTRICT / NO ACTION, igual que las demás: nada se borra en cascada)')
    // CHECK de tipo ampliado (a nivel de BD): los 9 tipos pasan y uno ajeno no
    // (dentro de una transacción que se revierte: nada se borra ni queda en la tabla)
    const bd = env.sql("START TRANSACTION; INSERT INTO inv_ubicaciones (id, nombre, tipo) VALUES ('chk-1', 'x', 'otro'), ('chk-2', 'y', 'anaquel'), ('chk-3', 'z', 'sala'), ('chk-5', 'v', 'piso'); ROLLBACK;", { ignorarError: true })
    t.ok(bd.status === 0, 'el CHECK de BD acepta los tipos nuevos (otro, anaquel, sala, piso)')
    t.ok(env.sql("INSERT INTO inv_ubicaciones (id, nombre, tipo) VALUES ('chk-4', 'w', 'galaxia')", { ignorarError: true }).status !== 0, 'y rechaza un tipo ajeno')
    t.igual(total(), 29, 'y no quedó ninguna fila de prueba')
    const base = total()

    // ------------------------------------------------------------------------------------------------------------------ permisos
    t.grupo('permisos: escriben admin, capturista, mantenimiento y talento; leen todos')
    const alta = (id, extra = {}) => ({ id, nombre: 'Sitio ' + id, tipo: 'sucursal', ...extra })
    t.estado(await adm.post('inv_ubicaciones', alta('s-adm')), 201, 'admin da de alta un sitio')
    t.estado(await cap.post('inv_ubicaciones', alta('s-cap')), 201, 'capturista (TI) da de alta un sitio')
    t.estado(await mtt.post('inv_ubicaciones', alta('s-mtt')), 201, 'mantenimiento da de alta un sitio')
    t.estado(await env.api('talento').post('inv_ubicaciones', alta('s-tal')), 201, 'talento abre una sucursal')
    t.estado(await env.api('talento').patch('inv_ubicaciones', 'id=eq.s-tal', { activo: false, motivo_baja: 'Cierre' }), 200, 'talento la da de baja con motivo')
    for (const rol of ['adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'solicitante']) {
      t.estado(await env.api(rol).post('inv_ubicaciones', alta('s-' + rol)), 403, `${rol} NO da de alta ubicaciones (403)`)
      t.estado(await env.api(rol).patch('inv_ubicaciones', 'id=eq.s-adm', { notas: 'no' }), 403, `${rol} NO modifica ubicaciones (403)`)
    }
    t.estado(await env.anon.post('inv_ubicaciones', alta('s-anon')), 401, 'anónimo NO da de alta (401)')
    t.estado(await env.anon.get('inv_ubicaciones', 'id=eq.s-adm'), 200, 'cualquiera lee (también sin sesión: el formulario público elige sucursal)')
    t.estado(await env.api('solicitante').get('inv_ubicaciones', 'id=eq.s-adm'), 200, 'solicitante lee')
    t.igual(total(), base + 4, 'solo quedaron las 4 altas permitidas')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.s-adm', { notas: 'nota del custodio de TI' }), 200, 'capturista edita notas')
    t.estado(await mtt.patch('inv_ubicaciones', 'id=eq.s-cap', { codigo: 'SUC-01', orden: 3 }), 200, 'mantenimiento edita código y orden')
    t.ok(fila('s-cap').codigo === 'SUC-01' && fila('s-cap').orden === '3', 'quedaron guardados')

    // ------------------------------------------------------------------------------------------------------------------ raíz / hijo por tipo
    t.grupo('raíz = sitio; hijo = piso, área, bodega, sala, anaquel u otro')
    await err(cap.post('inv_ubicaciones', { id: 'r-1', nombre: 'Piso suelto', tipo: 'piso' }), 'raíz con tipo piso', 'sin padre es un sitio')
    await err(cap.post('inv_ubicaciones', { id: 'r-2', nombre: 'Bodega suelta', tipo: 'bodega' }), 'raíz con tipo bodega', 'sin padre es un sitio')
    await err(cap.post('inv_ubicaciones', { id: 'r-3', nombre: 'Sucursal dentro', tipo: 'sucursal', padre_id: 's-adm' }), 'hijo con tipo sucursal', 'solo puede haber piso')
    await err(cap.post('inv_ubicaciones', { id: 'r-4', nombre: 'CEDIS dentro', tipo: 'cedis', padre_id: 's-adm' }), 'hijo con tipo cedis', 'solo puede haber piso')
    await err(cap.post('inv_ubicaciones', { id: 'r-5', nombre: 'Oficina dentro', tipo: 'oficina', padre_id: 's-adm' }), 'hijo con tipo oficina', 'solo puede haber piso')
    await err(cap.post('inv_ubicaciones', { id: 'r-6', nombre: 'Tipo raro', tipo: 'galaxia' }), 'tipo desconocido', 'tipo de ubicación no válido')
    await err(cap.post('inv_ubicaciones', { id: 'r-7', nombre: 'Huérfana', tipo: 'piso', padre_id: 'no-existe' }), 'padre inexistente', 'padre no existe')
    await err(cap.post('inv_ubicaciones', { id: 'r-8', nombre: '   ', tipo: 'sucursal' }), 'nombre vacío', 'nombre de la ubicación es obligatorio')
    t.igual(total(), base + 4, 'ningún rechazo dejó fila')
    for (const [id, tipo] of [['h-piso', 'piso'], ['h-area', 'area'], ['h-bodega', 'bodega'], ['h-sala', 'sala'], ['h-anaquel', 'anaquel'], ['h-otro', 'otro']]) {
      t.estado(await cap.post('inv_ubicaciones', { id, nombre: 'Hijo ' + tipo, tipo, padre_id: 's-adm' }), 201, `hijo de tipo ${tipo} bajo un sitio`)
    }
    const h = fila('h-piso')
    t.ok(h.padre_id === 's-adm' && h.activo === '1' && h.motivo_baja === null && h.created_at !== null && h.updated_at !== null, 'el hijo queda activo, con su padre y sus fechas')
    t.estado(await cap.post('inv_ubicaciones', { nombre: 'Sin id', tipo: 'oficina' }), 201, 'sin id el servidor lo genera (ubi-…)')
    t.ok(env.sql("SELECT COUNT(*) c FROM inv_ubicaciones WHERE id LIKE 'ubi-%'")[0].c === '1', 'el id generado empieza por ubi-')
    t.estado(await cap.post('inv_ubicaciones', { id: 'r-9', nombre: 'Sitio con sala', tipo: 'oficina', activo: true, codigo: '  OF-9  ', notas: '' }), 201, 'código y notas se recortan; vacío = null')
    t.ok(fila('r-9').codigo === 'OF-9' && fila('r-9').notas === null, 'código «OF-9» sin espacios y notas vacías en null')

    // ------------------------------------------------------------------------------------------------------------------ profundidad
    t.grupo('profundidad máxima: 6 niveles')
    await adm.post('inv_ubicaciones', { id: 'd-1', nombre: 'Sitio profundo', tipo: 'sucursal' })
    const cadena = [['d-2', 'piso'], ['d-3', 'area'], ['d-4', 'bodega'], ['d-5', 'anaquel'], ['d-6', 'otro']]
    let padre = 'd-1'
    for (const [id, tipo] of cadena) {
      t.estado(await cap.post('inv_ubicaciones', { id, nombre: 'Nivel ' + id, tipo, padre_id: padre }), 201, `nivel ${id.slice(2)} (${tipo}) bajo ${padre}`)
      padre = id
    }
    const r7 = await err(cap.post('inv_ubicaciones', { id: 'd-7', nombre: 'Nivel 7', tipo: 'otro', padre_id: 'd-6' }), 'séptimo nivel', 'máximo de 6 niveles')
    t.ok(/nivel 7/.test(msg(r7)), 'el mensaje dice en qué nivel quedaría')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_ubicaciones WHERE id = 'd-7'")[0].c, '0', 'el séptimo nivel no se creó')

    // ------------------------------------------------------------------------------------------------------------------ hermanos
    t.grupo('nombre único entre hermanos (sin distinguir mayúsculas, acentos ni espacios)')
    t.estado(await cap.post('inv_ubicaciones', { id: 'p2a', nombre: 'Piso Segundo', tipo: 'piso', padre_id: 's-cap' }), 201, 'primer «Piso Segundo»')
    await err(cap.post('inv_ubicaciones', { id: 'p2b', nombre: 'piso segundo', tipo: 'piso', padre_id: 's-cap' }), 'mismo nombre en minúsculas', 'ya existe una ubicación llamada')
    await err(cap.post('inv_ubicaciones', { id: 'p2c', nombre: '  PISO   SEGUNDO ', tipo: 'area', padre_id: 's-cap' }), 'espacios sobrantes y mayúsculas', 'ya existe una ubicación llamada')
    t.estado(await cap.post('inv_ubicaciones', { id: 'pa1', nombre: 'Almacén Núñez', tipo: 'bodega', padre_id: 's-cap' }), 201, 'nombre con acentos y ñ')
    await err(cap.post('inv_ubicaciones', { id: 'pa2', nombre: 'almacen nunez', tipo: 'bodega', padre_id: 's-cap' }), 'sin acentos ni ñ', 'ya existe una ubicación llamada')
    t.estado(await cap.post('inv_ubicaciones', { id: 'p2d', nombre: 'Piso Segundo', tipo: 'piso', padre_id: 's-mtt' }), 201, 'el mismo nombre bajo OTRO padre sí se permite')
    await err(cap.post('inv_ubicaciones', { id: 'sdup', nombre: 'SITIO S-CAP', tipo: 'sucursal' }), 'entre sitios (raíces) también', 'ya existe una ubicación llamada')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.p2d', { nombre: 'Planta Alta' }), 200, 'renombrar a un nombre libre')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.p2d', { padre_id: 's-cap' }), 200, 'mover «Planta Alta» a otro sitio donde no hay otra igual')
    t.igual(fila('p2d').padre_id, 's-cap', 'quedó bajo s-cap tras el movimiento')
    await err(cap.patch('inv_ubicaciones', 'id=eq.p2d', { nombre: 'piso segundo' }), 'renombrar a uno que ya existe entre sus hermanos', 'ya existe una ubicación llamada')
    // el nombre se compara con TODOS los hermanos, también los dados de baja (el mensaje sugiere reactivar)
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.p2a', { activo: false, motivo_baja: 'Remodelación' }), 200, 'baja de «Piso Segundo» (con motivo y vacío)')
    await err(cap.post('inv_ubicaciones', { id: 'p2e', nombre: 'PISO segundo', tipo: 'piso', padre_id: 's-cap' }), 'crear otra con el nombre de una dada de baja', 'reactívala en lugar de crear otra')
    await err(cap.patch('inv_ubicaciones', 'id=eq.p2d', { nombre: 'Piso Segundo' }), 'renombrar a un nombre que solo tiene una hermana dada de baja', '(dada de baja)')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.p2a', { activo: true }), 200, 'reactivar la vieja sí se puede (sin hermanos activos ni inactivos que choquen)')
    t.igual(fila('p2a').activo, '1', 'queda activa')

    // ------------------------------------------------------------------------------------------------------------------ mover y ciclos
    t.grupo('mover: sin ciclos, con tipo coherente y sin pasar de 6 niveles')
    await err(cap.patch('inv_ubicaciones', 'id=eq.d-1', { tipo: 'sucursal', padre_id: 'd-1' }), 'ser su propio padre', 'ciclo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.d-2', { padre_id: 'd-2' }), 'ser su propio padre (hijo)', 'ciclo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.d-2', { padre_id: 'd-4' }), 'mover un nodo dentro de su propio descendiente', 'ciclo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.d-3', { padre_id: 'd-6' }), 'mover dentro de un descendiente lejano', 'ciclo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.d-1', { tipo: 'piso', padre_id: 'd-6' }), 'mover la raíz dentro de su propio árbol', 'ciclo')
    t.igual(fila('d-2').padre_id, 'd-1', 'tras los rechazos nada se movió')
    // moverlo con su subárbol a un lugar demasiado profundo
    t.estado(await cap.post('inv_ubicaciones', { id: 'm-1', nombre: 'Rama corta', tipo: 'piso', padre_id: 's-mtt' }), 201, 'rama corta lista para mover')
    t.estado(await cap.post('inv_ubicaciones', { id: 'm-2', nombre: 'Rama corta 2', tipo: 'area', padre_id: 'm-1' }), 201, 'con un hijo')
    // d-5 está en el nivel 5: m-1 (con su hijo m-2) llegaría al nivel 6 y 7
    await err(cap.patch('inv_ubicaciones', 'id=eq.m-1', { padre_id: 'd-5' }), 'mover una rama con hijos que pasaría de 6 niveles', 'máximo de 6 niveles')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.m-2', { padre_id: 'd-5' }), 200, 'pero un nodo sin hijos sí cabe en el nivel 6')
    t.igual(fila('m-2').padre_id, 'd-5', 'movido')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.m-2', { padre_id: 'm-1' }), 200, 'y se puede regresar')
    // un sitio puede pasar a ser hijo si cambia su tipo; sin cambiar el tipo no
    t.estado(await cap.post('inv_ubicaciones', { id: 'rm-1', nombre: 'Sitio que será piso', tipo: 'oficina' }), 201, 'un sitio suelto')
    await err(cap.patch('inv_ubicaciones', 'id=eq.rm-1', { padre_id: 's-adm' }), 'volverlo hijo sin cambiar su tipo (oficina)', 'solo puede haber piso')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.rm-1', { padre_id: 's-adm', tipo: 'area' }), 200, 'cambiando el tipo a área sí')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.h-sala', { padre_id: null }), 400, 'sacar un hijo a la raíz sin ser sitio -> 400')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.h-sala', { padre_id: null, tipo: 'oficina' }), 200, 'o convertirlo en sitio (oficina)')

    // ------------------------------------------------------------------------------------------------------------------ lat/lng
    t.grupo('latitud y longitud solo en sitios (raíces)')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.s-adm', { lat: 19.4326, lng: -99.1332 }), 200, 'un sitio guarda sus coordenadas')
    t.ok(Number(fila('s-adm').lat) === 19.4326 && Number(fila('s-adm').lng) === -99.1332, 'quedaron guardadas')
    await err(cap.patch('inv_ubicaciones', 'id=eq.h-piso', { lat: 19.4 }), 'coordenadas en un piso', 'solo se registran en el sitio')
    await err(cap.post('inv_ubicaciones', { id: 'c-1', nombre: 'Bodega con GPS', tipo: 'bodega', padre_id: 's-adm', lat: 19.1, lng: -99.1 }), 'alta de una bodega con coordenadas', 'solo se registran en el sitio')
    await err(cap.patch('inv_ubicaciones', 'id=eq.s-adm', { padre_id: 'd-1', tipo: 'area' }), 'mover un sitio con coordenadas a ser hijo', 'solo se registran en el sitio')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.s-adm', { lat: null, lng: null }), 200, 'se pueden limpiar')

    // ------------------------------------------------------------------------------------------------------------------ baja
    t.grupo('baja: motivo obligatorio, sin hijos activos, sin equipos, material ni auditorías en curso')
    t.estado(await cap.post('inv_ubicaciones', { id: 'b-1', nombre: 'Sitio de bajas', tipo: 'sucursal' }), 201, 'sitio de prueba')
    t.estado(await cap.post('inv_ubicaciones', { id: 'b-2', nombre: 'Piso de bajas', tipo: 'piso', padre_id: 'b-1' }), 201, 'piso')
    t.estado(await cap.post('inv_ubicaciones', { id: 'b-3', nombre: 'Bodega de bajas', tipo: 'bodega', padre_id: 'b-2' }), 201, 'bodega')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false }), 'baja sin motivo', 'escribe el motivo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false, motivo_baja: '   ' }), 'baja con motivo en blanco', 'escribe el motivo')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-2', { activo: false, motivo_baja: 'Cierre' }), 'baja de un piso con una bodega activa', '1 ubicación(es) interna(s) activa(s)')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-1', { activo: false, motivo_baja: 'Cierre' }), 'baja de un sitio con hijos activos', 'interna(s) activa(s)')
    // equipos
    env.sql("INSERT INTO inv_equipos (id, familia_id, modelo, numero_serie, ubicacion_id, estado) VALUES ('eq-b1', 'fam-laptops', 'Lat 1', 'SER-B1', 'b-3', 'disponible'), ('eq-b2', 'fam-laptops', 'Lat 2', 'SER-B2', 'b-3', 'danado'), ('eq-b3', 'fam-laptops', 'Lat 3', 'SER-B3', 'b-3', 'baja')")
    const e1 = await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false, motivo_baja: 'Cierre' }), 'baja con 2 equipos (el de estado «baja» no cuenta)', '2 equipo(s)')
    t.ok(!/material/.test(msg(e1)) && !/auditoría/.test(msg(e1)), 'el mensaje solo nombra lo que hay (equipos)')
    env.sql("UPDATE inv_equipos SET estado = 'baja' WHERE id IN ('eq-b1', 'eq-b2')")
    // material
    env.sql("INSERT INTO inv_materiales (id, familia_id, nombre, cantidad_actual, costo_unitario, ubicacion_id) VALUES ('mat-b1', 'fam-consumible', 'Cloro', 5, 3, 'b-3'), ('mat-b2', 'fam-consumible', 'Jabón', 0, 3, 'b-3')")
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false, motivo_baja: 'Cierre' }), 'baja con material con existencia (el de existencia 0 no cuenta)', '1 material(es) con existencia')
    env.sql("UPDATE inv_materiales SET cantidad_actual = 0 WHERE id = 'mat-b1'")
    // auditorías
    env.sql("INSERT INTO inv_auditorias (id, ubicacion_id, tipo, estado, token) VALUES ('aud-b1', 'b-3', 'sistemas', 'en_conteo', 'tok-b1-aaaaaaaaaaaaaaaaaaaaaaaa')")
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false, motivo_baja: 'Cierre' }), 'baja con una auditoría en curso', '1 auditoría(s) en curso')
    env.sql("UPDATE inv_auditorias SET estado = 'completada' WHERE id = 'aud-b1'")
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: false, motivo_baja: 'Cierre de la bodega' }), 200, 'sin nada adentro la bodega se da de baja')
    t.ok(fila('b-3').activo === '0' && fila('b-3').motivo_baja === 'Cierre de la bodega', 'queda inactiva con su motivo (nada se borra)')
    // equipos en un descendiente (aunque esté inactivo) cuentan para el padre
    env.sql("UPDATE inv_equipos SET estado = 'asignado', usuario_asignado = 'Alguien' WHERE id = 'eq-b1'")
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-2', { activo: false, motivo_baja: 'Cierre' }), 'baja del piso con un equipo en su bodega (ya inactiva)', '1 equipo(s)')
    env.sql("UPDATE inv_equipos SET estado = 'baja', usuario_asignado = NULL WHERE id = 'eq-b1'")
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-2', { activo: false, motivo_baja: 'Cierre del piso' }), 200, 'ya sin equipos: baja del piso')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-1', { activo: false, motivo_baja: 'Cierre del sitio' }), 200, 'y del sitio')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-1', { notas: 'cerrado en 2026' }), 200, 'editar notas de una ubicación dada de baja no revalida nada')
    t.igual(fila('b-1').motivo_baja, 'Cierre del sitio', 'el motivo de la baja se conserva')

    // ------------------------------------------------------------------------------------------------------------------ activo bajo padre inactivo y reactivación
    t.grupo('una ubicación activa no puede estar dentro de una dada de baja; reactivar solo con el padre activo')
    await err(cap.post('inv_ubicaciones', { id: 'x-1', nombre: 'Anaquel nuevo', tipo: 'anaquel', padre_id: 'b-2' }), 'crear un hijo activo dentro de un padre dado de baja', 'dada de baja')
    await err(cap.patch('inv_ubicaciones', 'id=eq.m-1', { padre_id: 'b-1' }), 'mover algo activo a un padre dado de baja', 'dada de baja')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: true }), 'reactivar una bodega cuyo piso sigue de baja', 'dada de baja')
    await err(cap.patch('inv_ubicaciones', 'id=eq.b-2', { activo: true }), 'reactivar un piso cuyo sitio sigue de baja', 'dada de baja')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-1', { activo: true }), 200, 'reactivar el sitio (raíz)')
    t.ok(fila('b-1').activo === '1' && fila('b-1').motivo_baja === null, 'reactivada y SIN motivo_baja (limpia)')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-2', { activo: true }), 200, 'reactivar el piso (padre ya activo)')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: true }), 200, 'reactivar la bodega')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.b-3', { activo: true, motivo_baja: 'basura' }), 200, 'con la ubicación activa, un motivo_baja que llegue se descarta')
    t.igual(fila('b-3').motivo_baja, null, 'queda en null')
    t.estado(await cap.post('inv_ubicaciones', { id: 'x-2', nombre: 'Nace inactiva', tipo: 'piso', padre_id: 'b-1', activo: false }), 400, 'una ubicación nueva dada de baja sin motivo -> 400')
    t.estado(await cap.post('inv_ubicaciones', { id: 'x-3', nombre: 'Nace inactiva', tipo: 'piso', padre_id: 'b-1', activo: false, motivo_baja: 'Reservada' }), 201, 'con motivo se permite')

    // ------------------------------------------------------------------------------------------------------------------ datos heredados
    t.grupo('datos heredados: un cambio que no toca la estructura no revalida el árbol')
    env.sql("INSERT INTO inv_ubicaciones (id, nombre, tipo) VALUES ('leg-1', 'Sucursal Legado', 'sucursal'), ('leg-2', 'SUCURSAL LEGADO', 'sucursal')")   // duplicado heredado (normalizado igual)
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.leg-2', { notas: 'solo una nota', orden: 5, codigo: 'L2' }), 200, 'editar notas, orden y código de un duplicado heredado no se bloquea')
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.leg-2', { lat: 20.1, lng: -100.2 }), 200, 'ni sus coordenadas')
    await err(cap.patch('inv_ubicaciones', 'id=eq.leg-2', { nombre: 'sucursal legado ' }), 'pero renombrarlo a un nombre ocupado sí lo revisa', 'ya existe una ubicación llamada')

    // ------------------------------------------------------------------------------------------------------------------ fechas y bitácora
    t.grupo('created_at inmutable, updated_at y bitácora')
    const c0 = fila('s-adm').created_at
    await new Promise((r) => setTimeout(r, 30))
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.s-adm', { notas: 'otra nota', created_at: '2020-01-01T00:00:00Z' }), 200, 'intentar cambiar created_at no falla pero no surte efecto')
    t.igual(fila('s-adm').created_at, c0, 'created_at no cambia')
    t.ok(fila('s-adm').updated_at > c0, 'updated_at avanza con el cambio')
    const u0 = fila('s-adm').updated_at
    await cap.patch('inv_ubicaciones', 'id=eq.s-adm', { notas: 'otra nota' })
    t.igual(fila('s-adm').updated_at, u0, 'un PATCH sin cambios reales no mueve updated_at')
    const bit = env.sql("SELECT usuario_nombre u, accion a, JSON_UNQUOTE(JSON_EXTRACT(antes, '$.activo')) aa, JSON_UNQUOTE(JSON_EXTRACT(despues, '$.motivo_baja')) mb FROM inv_bitacora WHERE tabla = 'inv_ubicaciones' AND registro_id = 'b-3' ORDER BY id")
    t.ok(bit.length >= 3 && bit[0].a === 'INSERT' && bit[0].u === 'Usuario capturista', 'la bitácora registra el alta y quién la hizo')
    t.ok(bit.some((b) => b.a === 'UPDATE' && b.mb === 'Cierre de la bodega'), 'y la baja con su motivo')

    // ------------------------------------------------------------------------------------------------------------------ DELETE
    t.grupo('DELETE: 405 con bitácora y alerta a Dirección')
    const n0 = total()
    const d = await cap.delete('inv_ubicaciones', 'id=eq.s-adm')
    t.estado(d, 405, 'capturista: DELETE -> 405')
    t.ok(/nada se borra/.test(d.json.message), 'mensaje en español')
    t.estado(await mtt.delete('inv_ubicaciones', 'id=eq.s-adm'), 405, 'mantenimiento: DELETE -> 405')
    t.estado(await adm.delete('inv_ubicaciones', 'id=eq.s-adm'), 405, 'admin: DELETE -> 405')
    t.igual(total(), n0, 'ninguna fila desapareció')
    t.ok(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion = 'intento_borrado' AND tabla = 'inv_ubicaciones' AND registro_id = 's-adm'")[0].c >= '1', 'quedó el intento en la bitácora')
    const al = env.sql("SELECT para_correo c, estado e FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad' AND asunto LIKE '%inv_ubicaciones%'")
    t.ok(al.length >= 1 && al.every((a) => a.c === 'direccion@ejemplo.mx' && a.e === 'pendiente'), 'y una alerta pendiente para Dirección')
    t.estado(await env.anon.delete('inv_ubicaciones', 'id=eq.s-adm'), 401, 'sin sesión: 401')
    // el trigger de BD (si está) también lo impide
    const trg = env.sql("SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE() AND trigger_name = 'trg_bd_inv_ubicaciones'")[0].c
    t.igual(trg, '1', 'el trigger trg_bd_inv_ubicaciones sigue instalado (defensa opcional)')

    // ------------------------------------------------------------------------------------------------------------------ ruta pública
    t.grupo('ruta completa en las respuestas públicas (QR de equipo y de material, auditoría pública), sin costos')
    t.estado(await cap.post('inv_ubicaciones', { id: 'q-1', nombre: 'Sucursal Centro', tipo: 'sucursal' }), 201, 'sitio')
    t.estado(await cap.post('inv_ubicaciones', { id: 'q-2', nombre: 'Piso 2', tipo: 'piso', padre_id: 'q-1' }), 201, 'piso')
    t.estado(await cap.post('inv_ubicaciones', { id: 'q-3', nombre: 'Bodega', tipo: 'bodega', padre_id: 'q-2' }), 201, 'bodega')
    env.sql("INSERT INTO inv_equipos (id, familia_id, modelo, marca, numero_serie, ubicacion_id, estado, costo_total, proveedor, numero_factura) VALUES ('qr-eq', 'fam-laptops', 'Latitude', 'Dell', 'QRSER1', 'q-3', 'disponible', 15999, 'Proveedor Secreto', 'F-123'), ('qr-eq-raiz', 'fam-laptops', 'Otro', 'HP', 'QRSER2', 'q-1', 'disponible', 100, 'P', 'F')")
    env.sql("INSERT INTO inv_materiales (id, familia_id, nombre, cantidad_actual, costo_unitario, ubicacion_id) VALUES ('qr-mat', 'fam-consumible', 'Cloro', 4, 77, 'q-3')")
    const ve = await env.anon.rpc('verificar_equipo', { p_id: 'qr-eq' })
    t.ok(ve.status === 200 && ve.json.length === 1 && ve.json[0].ubicacion_ruta === 'Sucursal Centro › Piso 2 › Bodega' && ve.json[0].ubicacion === 'Bodega', `verificar_equipo (sin sesión): ubicacion = nodo y ubicacion_ruta = ruta completa: «${ve.json?.[0]?.ubicacion_ruta}»`)
    t.ok(!JSON.stringify(ve.json).includes('15999') && !JSON.stringify(ve.json).includes('Secreto') && !('ubicacion_id' in ve.json[0]) && !('costo_total' in ve.json[0]), 'sin costos, proveedor, factura ni ubicacion_id')
    t.igual(Object.keys(ve.json[0]).sort(), ['area_departamento', 'estado', 'familia', 'foto_url', 'id', 'marca', 'modelo', 'numero_serie', 'ubicacion', 'ubicacion_ruta', 'usuario_asignado'], 'las claves de siempre + ubicacion_ruta (única clave nueva)')
    const vr = await env.anon.rpc('verificar_equipo', { p_id: 'qr-eq-raiz' })
    t.ok(vr.json[0].ubicacion === 'Sucursal Centro' && vr.json[0].ubicacion_ruta === 'Sucursal Centro', 'un equipo en una ubicación raíz: la ruta es solo su nombre')
    const vm = await env.anon.rpc('verificar_material', { p_id: 'qr-mat' })
    t.ok(vm.status === 200 && vm.json[0].ubicacion_ruta === 'Sucursal Centro › Piso 2 › Bodega' && vm.json[0].ubicacion === 'Bodega' && !JSON.stringify(vm.json).includes('77') && !('ubicacion_id' in vm.json[0]), 'verificar_material: ubicacion_ruta completa y sin costo')
    t.igual((await env.anon.rpc('verificar_equipo', { p_id: 'no-existe' })).json, [], 'un id inexistente sigue devolviendo lista vacía')
    env.sql("INSERT INTO inv_auditorias (id, ubicacion_id, tipo, estado, token) VALUES ('aud-q1', 'q-3', 'sistemas', 'en_conteo', 'tok-q1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')")
    const ap = await env.anon.rpc('auditoria_publica_obtener', { p_token: 'tok-q1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })
    t.ok(ap.status === 200 && ap.json && JSON.stringify(ap.json).includes('Sucursal Centro › Piso 2 › Bodega'), 'la auditoría pública muestra el lugar con su ruta completa')
    // renombrar un ancestro se refleja en la ruta
    t.estado(await cap.patch('inv_ubicaciones', 'id=eq.q-2', { nombre: 'Planta 2' }), 200, 'renombrar el piso')
    t.igual((await env.anon.rpc('verificar_equipo', { p_id: 'qr-eq' })).json[0].ubicacion_ruta, 'Sucursal Centro › Planta 2 › Bodega', 'la ruta sigue al nombre actual')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
