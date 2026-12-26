-- ======================================================================================================================
-- Plataforma DGA - SOLO TRIGGERS para phpMyAdmin (PARTE B)
-- ======================================================================================================================
-- GENERADO por `php artisan dga:generar-instalador`. NO EDITAR A MANO: si cambian las migraciones, vuelva a generarlo.
--
-- Qué hace: instala SOLO los triggers (PARTE B) sobre una base que ya tiene el esquema (install_sin_triggers.sql o artisan migrate).
-- Requiere el permiso TRIGGER y, con el registro binario activo, SUPER o log_bin_trust_function_creators=1 (error 1419 si falta).
--
-- Migraciones de la PARTE A (esquema y semillas): m001_esquema, m002_auth_y_soporte, m003_semillas, m005_limite_tasa, m101_inventario_auditoria_foto, m102_texto_largo, m202_compras_proveedores, m204_compras_compra_menor, m205_compras_tres_cotizaciones, m103_inv_ubicaciones_arbol, m104_inv_responsable_directorio, m105_inv_cargos_perdida_cobro, m106_inv_tipo_articulo
-- Migraciones de la PARTE B (triggers opcionales): m004_triggers, m201_compras_triggers, m203_compras_proveedores_triggers
--
-- Antes de importar: cree la base de datos vacía en hPanel y SELECCIÓNELA en phpMyAdmin (este archivo no contiene CREATE DATABASE ni USE).
-- En phpMyAdmin: pestaña Importar -> elegir el archivo -> codificación utf-8 -> Importar. Debe terminar sin errores.
-- Si phpMyAdmin se detiene a medias, borre todas las tablas de la base (Seleccionar todo -> Eliminar) y vuelva a importar.
-- ======================================================================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET time_zone = '+00:00';
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';

CREATE TABLE IF NOT EXISTS `migrations` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `migration` VARCHAR(255) NOT NULL,
  `batch` INT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ======================================================================================================================
-- INICIO PARTE B - TRIGGERS (opcional; ver instrucciones al inicio del archivo)
-- ======================================================================================================================

-- ======================================================================================================================
-- Migración m004_triggers.sql
-- ======================================================================================================================
-- m004_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS (OPCIONAL: la API ya impide todo esto).
--   * trg_bd_<tabla>: BEFORE DELETE en TODAS las tablas de datos -> nada se borra jamás (ni desde phpMyAdmin).
--   * trg_au_<tabla>: BEFORE UPDATE en las tablas append-only (cmp_aprobaciones, cmp_dinero, cmp_historial, inv_bitacora).
-- Antes del SIGNAL cada trigger inserta en inv_intentos_borrado_log (MyISAM, NO transaccional): el SIGNAL revierte los INSERT de
-- InnoDB de la misma sentencia, pero no los de MyISAM, así el intento queda registrado; php artisan dga:intentos-borrado lo pasa a
-- inv_bitacora y avisa a Dirección. TRUNCATE no tiene trigger en MySQL: se cubre usando para la web un usuario de BD sin DROP.
-- Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y avisa (se instalan después con php artisan dga:triggers).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_bd_inv_ubicaciones`$$
CREATE TRIGGER `trg_bd_inv_ubicaciones` BEFORE DELETE ON `inv_ubicaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_ubicaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'tipo', OLD.`tipo`, 'activo', OLD.`activo`, 'lat', OLD.`lat`, 'lng', OLD.`lng`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_participantes`$$
CREATE TRIGGER `trg_bd_cmp_participantes` BEFORE DELETE ON `cmp_participantes` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_participantes', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'correo', OLD.`correo`, 'area', OLD.`area`, 'ubicacion_id', OLD.`ubicacion_id`, 'puesto', OLD.`puesto`, 'roles', OLD.`roles`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'motivo_baja', OLD.`motivo_baja`, 'baja_por', OLD.`baja_por`, 'baja_at', OLD.`baja_at`, 'tope_aprobacion', OLD.`tope_aprobacion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_requisiciones`$$
CREATE TRIGGER `trg_bd_cmp_requisiciones` BEFORE DELETE ON `cmp_requisiciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_requisiciones', CAST(OLD.`folio` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('folio', OLD.`folio`, 'solicitante_id', OLD.`solicitante_id`, 'solicitante_nombre', OLD.`solicitante_nombre`, 'solicitante_correo', OLD.`solicitante_correo`, 'area', OLD.`area`, 'ubicaciones', OLD.`ubicaciones`, 'para_quien', OLD.`para_quien`, 'urgencia', OLD.`urgencia`, 'fecha_requerida', OLD.`fecha_requerida`, 'estado', OLD.`estado`, 'proveedores_sugeridos', OLD.`proveedores_sugeridos`, 'notas', OLD.`notas`, 'monto_autorizado', OLD.`monto_autorizado`, 'proveedor_elegido', OLD.`proveedor_elegido`, 'forma_pago', OLD.`forma_pago`, 'requiere_direccion', OLD.`requiere_direccion`, 'familia_gasto', OLD.`familia_gasto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'receptor_efectivo', OLD.`receptor_efectivo`, 'excepcion_cotizaciones', OLD.`excepcion_cotizaciones`, 'justificacion_diferencia', OLD.`justificacion_diferencia`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'requiere_ceo', OLD.`requiere_ceo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_aprobaciones`$$
CREATE TRIGGER `trg_bd_cmp_aprobaciones` BEFORE DELETE ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_aprobaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'nivel', OLD.`nivel`, 'decision', OLD.`decision`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'aprobador_correo', OLD.`aprobador_correo`, 'via', OLD.`via`, 'comentario', OLD.`comentario`, 'monto', OLD.`monto`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_aprobaciones`$$
CREATE TRIGGER `trg_au_cmp_aprobaciones` BEFORE UPDATE ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_aprobaciones', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'nivel', OLD.`nivel`, 'decision', OLD.`decision`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'aprobador_correo', OLD.`aprobador_correo`, 'via', OLD.`via`, 'comentario', OLD.`comentario`, 'monto', OLD.`monto`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_aprobaciones es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_categorias`$$
CREATE TRIGGER `trg_bd_cmp_categorias` BEFORE DELETE ON `cmp_categorias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_categorias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'destino_inventario', OLD.`destino_inventario`, 'orden', OLD.`orden`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_catalogo`$$
CREATE TRIGGER `trg_bd_cmp_catalogo` BEFORE DELETE ON `cmp_catalogo` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_catalogo', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'categoria_id', OLD.`categoria_id`, 'producto', OLD.`producto`, 'unidad', OLD.`unidad`, 'proveedor_sugerido', OLD.`proveedor_sugerido`, 'costo_referencia', OLD.`costo_referencia`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_partidas`$$
CREATE TRIGGER `trg_bd_cmp_partidas` BEFORE DELETE ON `cmp_partidas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_partidas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'num', OLD.`num`, 'categoria_id', OLD.`categoria_id`, 'producto', OLD.`producto`, 'cantidad', OLD.`cantidad`, 'descripcion', OLD.`descripcion`, 'modelo_marca', OLD.`modelo_marca`, 'comentario', OLD.`comentario`, 'imagen_url', OLD.`imagen_url`, 'distribucion', OLD.`distribucion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_compras`$$
CREATE TRIGGER `trg_bd_cmp_compras` BEFORE DELETE ON `cmp_compras` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_compras', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'partida_id', OLD.`partida_id`, 'cantidad_comprada', OLD.`cantidad_comprada`, 'costo_unitario_real', OLD.`costo_unitario_real`, 'proveedor', OLD.`proveedor`, 'numero_factura', OLD.`numero_factura`, 'ticket_url', OLD.`ticket_url`, 'fecha', OLD.`fecha`, 'registrado_por', OLD.`registrado_por`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_config`$$
CREATE TRIGGER `trg_bd_cmp_config` BEFORE DELETE ON `cmp_config` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_config', CAST(OLD.`clave` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('clave', OLD.`clave`, 'valor', OLD.`valor`, 'descripcion', OLD.`descripcion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_cotizaciones`$$
CREATE TRIGGER `trg_bd_cmp_cotizaciones` BEFORE DELETE ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_cotizaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'proveedor', OLD.`proveedor`, 'contacto', OLD.`contacto`, 'telefono', OLD.`telefono`, 'direccion', OLD.`direccion`, 'tiempo_entrega_dias', OLD.`tiempo_entrega_dias`, 'calidad', OLD.`calidad`, 'condiciones', OLD.`condiciones`, 'archivo_url', OLD.`archivo_url`, 'elegida', OLD.`elegida`, 'justificacion', OLD.`justificacion`, 'registrado_por', OLD.`registrado_por`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'descuento_monto', OLD.`descuento_monto`, 'flete', OLD.`flete`, 'iva_incluido', OLD.`iva_incluido`, 'garantia_meses', OLD.`garantia_meses`, 'garantia_responsable', OLD.`garantia_responsable`, 'dias_credito', OLD.`dias_credito`, 'anticipo_pct', OLD.`anticipo_pct`, 'distribuidor_autorizado', OLD.`distribuidor_autorizado`, 'soporte_tecnico', OLD.`soporte_tecnico`, 'vigencia_hasta', OLD.`vigencia_hasta`, 'acepta_devoluciones', OLD.`acepta_devoluciones`, 'calificacion_proveedor', OLD.`calificacion_proveedor`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_cotizacion_items`$$
CREATE TRIGGER `trg_bd_cmp_cotizacion_items` BEFORE DELETE ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_cotizacion_items', CONCAT_WS(':', OLD.`cotizacion_id`, OLD.`partida_id`), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('cotizacion_id', OLD.`cotizacion_id`, 'partida_id', OLD.`partida_id`, 'precio_unitario', OLD.`precio_unitario`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_dinero`$$
CREATE TRIGGER `trg_bd_cmp_dinero` BEFORE DELETE ON `cmp_dinero` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_dinero', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'monto', OLD.`monto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'familia_gasto', OLD.`familia_gasto`, 'receptor', OLD.`receptor`, 'archivo_url', OLD.`archivo_url`, 'notas', OLD.`notas`, 'registrado_por', OLD.`registrado_por`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_dinero`$$
CREATE TRIGGER `trg_au_cmp_dinero` BEFORE UPDATE ON `cmp_dinero` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_dinero', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'monto', OLD.`monto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'familia_gasto', OLD.`familia_gasto`, 'receptor', OLD.`receptor`, 'archivo_url', OLD.`archivo_url`, 'notas', OLD.`notas`, 'registrado_por', OLD.`registrado_por`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_dinero es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_emisor_claves`$$
CREATE TRIGGER `trg_bd_cmp_emisor_claves` BEFORE DELETE ON `cmp_emisor_claves` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_emisor_claves', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'descripcion', OLD.`descripcion`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'rotada_at', OLD.`rotada_at`, 'revocada_at', OLD.`revocada_at`, 'ultimo_uso_at', OLD.`ultimo_uso_at`, 'ventana_inicio', OLD.`ventana_inicio`, 'ventana_n', OLD.`ventana_n`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_emisor_control`$$
CREATE TRIGGER `trg_bd_cmp_emisor_control` BEFORE DELETE ON `cmp_emisor_control` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_emisor_control', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fallos_ventana_inicio', OLD.`fallos_ventana_inicio`, 'fallos_n', OLD.`fallos_n`, 'fallos_total', OLD.`fallos_total`, 'ultimo_fallo_at', OLD.`ultimo_fallo_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_historial`$$
CREATE TRIGGER `trg_bd_cmp_historial` BEFORE DELETE ON `cmp_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_historial', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'de_estado', OLD.`de_estado`, 'a_estado', OLD.`a_estado`, 'usuario', OLD.`usuario`, 'comentario', OLD.`comentario`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_historial`$$
CREATE TRIGGER `trg_au_cmp_historial` BEFORE UPDATE ON `cmp_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_historial', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'de_estado', OLD.`de_estado`, 'a_estado', OLD.`a_estado`, 'usuario', OLD.`usuario`, 'comentario', OLD.`comentario`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_historial es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_notificaciones`$$
CREATE TRIGGER `trg_bd_cmp_notificaciones` BEFORE DELETE ON `cmp_notificaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_notificaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'para_correo', OLD.`para_correo`, 'para_nombre', OLD.`para_nombre`, 'asunto', OLD.`asunto`, 'cuerpo_html', OLD.`cuerpo_html`, 'tipo', OLD.`tipo`, 'requisicion_id', OLD.`requisicion_id`, 'estado', OLD.`estado`, 'error', OLD.`error`, 'enviado_at', OLD.`enviado_at`, 'created_at', OLD.`created_at`, 'intentos', OLD.`intentos`, 'reclamado_at', OLD.`reclamado_at`, 'emisor', OLD.`emisor`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_recepciones`$$
CREATE TRIGGER `trg_bd_cmp_recepciones` BEFORE DELETE ON `cmp_recepciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_recepciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'partida_id', OLD.`partida_id`, 'destino', OLD.`destino`, 'cantidad', OLD.`cantidad`, 'estado', OLD.`estado`, 'datos', OLD.`datos`, 'confirmado_por', OLD.`confirmado_por`, 'fecha_confirmacion', OLD.`fecha_confirmacion`, 'equipo_ids', OLD.`equipo_ids`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_tokens`$$
CREATE TRIGGER `trg_bd_cmp_tokens` BEFORE DELETE ON `cmp_tokens` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_tokens', CAST(OLD.`token` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'nivel', OLD.`nivel`, 'aprobador_correo', OLD.`aprobador_correo`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'usado_at', OLD.`usado_at`, 'expira_at', OLD.`expira_at`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditoria`$$
CREATE TRIGGER `trg_bd_inv_auditoria` BEFORE DELETE ON `inv_auditoria` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditoria', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario', OLD.`usuario`, 'accion', OLD.`accion`, 'entidad', OLD.`entidad`, 'entidad_id', OLD.`entidad_id`, 'detalle', OLD.`detalle`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditorias`$$
CREATE TRIGGER `trg_bd_inv_auditorias` BEFORE DELETE ON `inv_auditorias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditorias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'ubicacion_id', OLD.`ubicacion_id`, 'tipo', OLD.`tipo`, 'fecha_inicio', OLD.`fecha_inicio`, 'fecha_cierre', OLD.`fecha_cierre`, 'realizada_por', OLD.`realizada_por`, 'estado', OLD.`estado`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'modalidad', OLD.`modalidad`, 'auditor_nombre', OLD.`auditor_nombre`, 'auditor_correo', OLD.`auditor_correo`, 'fecha_programada', OLD.`fecha_programada`, 'alcance', OLD.`alcance`, 'sorpresa', OLD.`sorpresa`, 'fecha_envio', OLD.`fecha_envio`, 'verificada_por', OLD.`verificada_por`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_familias`$$
CREATE TRIGGER `trg_bd_inv_familias` BEFORE DELETE ON `inv_familias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_familias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'tipo', OLD.`tipo`, 'nombre', OLD.`nombre`, 'icono', OLD.`icono`, 'orden', OLD.`orden`, 'depreciacion_inicial_pct', OLD.`depreciacion_inicial_pct`, 'vida_util_meses', OLD.`vida_util_meses`, 'valor_residual_pct', OLD.`valor_residual_pct`, 'modo_inventario', OLD.`modo_inventario`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_equipos`$$
CREATE TRIGGER `trg_bd_inv_equipos` BEFORE DELETE ON `inv_equipos` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_equipos', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'familia_id', OLD.`familia_id`, 'modelo', OLD.`modelo`, 'numero_serie', OLD.`numero_serie`, 'foto_url', OLD.`foto_url`, 'ubicacion_id', OLD.`ubicacion_id`, 'area_departamento', OLD.`area_departamento`, 'usuario_asignado', OLD.`usuario_asignado`, 'puesto', OLD.`puesto`, 'fecha_asignacion', OLD.`fecha_asignacion`, 'proveedor', OLD.`proveedor`, 'fecha_compra', OLD.`fecha_compra`, 'numero_factura', OLD.`numero_factura`, 'costo_total', OLD.`costo_total`, 'factura_url', OLD.`factura_url`, 'estado', OLD.`estado`, 'qr_code', OLD.`qr_code`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'marca', OLD.`marca`, 'garantia_meses', OLD.`garantia_meses`, 'responsiva_url', OLD.`responsiva_url`, 'compra_ref', OLD.`compra_ref`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales`$$
CREATE TRIGGER `trg_bd_inv_materiales` BEFORE DELETE ON `inv_materiales` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'familia_id', OLD.`familia_id`, 'nombre', OLD.`nombre`, 'unidad_medida', OLD.`unidad_medida`, 'cantidad_actual', OLD.`cantidad_actual`, 'minimo', OLD.`minimo`, 'maximo', OLD.`maximo`, 'costo_unitario', OLD.`costo_unitario`, 'ultimo_costo', OLD.`ultimo_costo`, 'ubicacion_id', OLD.`ubicacion_id`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'marca', OLD.`marca`, 'garantia_meses', OLD.`garantia_meses`, 'descripcion', OLD.`descripcion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditoria_items`$$
CREATE TRIGGER `trg_bd_inv_auditoria_items` BEFORE DELETE ON `inv_auditoria_items` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditoria_items', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'auditoria_id', OLD.`auditoria_id`, 'tipo', OLD.`tipo`, 'equipo_id', OLD.`equipo_id`, 'material_id', OLD.`material_id`, 'encontrado', OLD.`encontrado`, 'condicion', OLD.`condicion`, 'cantidad_esperada', OLD.`cantidad_esperada`, 'cantidad_contada', OLD.`cantidad_contada`, 'notas', OLD.`notas`, 'verificado_por', OLD.`verificado_por`, 'fecha_verificado', OLD.`fecha_verificado`, 'created_at', OLD.`created_at`, 'foto_url', OLD.`foto_url`, 'reconteo', OLD.`reconteo`, 'nota_reconteo', OLD.`nota_reconteo`, 'resolucion', OLD.`resolucion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_bitacora`$$
CREATE TRIGGER `trg_bd_inv_bitacora` BEFORE DELETE ON `inv_bitacora` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_bitacora', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario_id', OLD.`usuario_id`, 'usuario_nombre', OLD.`usuario_nombre`, 'tabla', OLD.`tabla`, 'registro_id', OLD.`registro_id`, 'accion', OLD.`accion`, 'antes', OLD.`antes`, 'despues', OLD.`despues`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_inv_bitacora`$$
CREATE TRIGGER `trg_au_inv_bitacora` BEFORE UPDATE ON `inv_bitacora` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_bitacora', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario_id', OLD.`usuario_id`, 'usuario_nombre', OLD.`usuario_nombre`, 'tabla', OLD.`tabla`, 'registro_id', OLD.`registro_id`, 'accion', OLD.`accion`, 'antes', OLD.`antes`, 'despues', OLD.`despues`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La bitácora es de solo escritura: no se puede modificar ni borrar.';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_cargos_perdida`$$
CREATE TRIGGER `trg_bd_inv_cargos_perdida` BEFORE DELETE ON `inv_cargos_perdida` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_cargos_perdida', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'usuario_afectado', OLD.`usuario_afectado`, 'valor_calculado', OLD.`valor_calculado`, 'valor_cobrado', OLD.`valor_cobrado`, 'motivo', OLD.`motivo`, 'autorizado_por', OLD.`autorizado_por`, 'fecha', OLD.`fecha`, 'notas', OLD.`notas`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_equipos_movimientos`$$
CREATE TRIGGER `trg_bd_inv_equipos_movimientos` BEFORE DELETE ON `inv_equipos_movimientos` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_equipos_movimientos', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'fecha', OLD.`fecha`, 'tipo', OLD.`tipo`, 'ubicacion_anterior_id', OLD.`ubicacion_anterior_id`, 'ubicacion_nueva_id', OLD.`ubicacion_nueva_id`, 'usuario_anterior', OLD.`usuario_anterior`, 'usuario_nuevo', OLD.`usuario_nuevo`, 'estado_anterior', OLD.`estado_anterior`, 'estado_nuevo', OLD.`estado_nuevo`, 'motivo', OLD.`motivo`, 'registrado_por', OLD.`registrado_por`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_mantenimientos_programados`$$
CREATE TRIGGER `trg_bd_inv_mantenimientos_programados` BEFORE DELETE ON `inv_mantenimientos_programados` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_mantenimientos_programados', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'ubicacion_id', OLD.`ubicacion_id`, 'equipo_id', OLD.`equipo_id`, 'frecuencia_meses', OLD.`frecuencia_meses`, 'proxima_fecha', OLD.`proxima_fecha`, 'responsable', OLD.`responsable`, 'activo', OLD.`activo`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_mantenimientos_historial`$$
CREATE TRIGGER `trg_bd_inv_mantenimientos_historial` BEFORE DELETE ON `inv_mantenimientos_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_mantenimientos_historial', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'programado_id', OLD.`programado_id`, 'fecha_realizado', OLD.`fecha_realizado`, 'realizado_por', OLD.`realizado_por`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_proveedores`$$
CREATE TRIGGER `trg_bd_inv_proveedores` BEFORE DELETE ON `inv_proveedores` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_proveedores', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'contacto', OLD.`contacto`, 'telefono', OLD.`telefono`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales_entradas`$$
CREATE TRIGGER `trg_bd_inv_materiales_entradas` BEFORE DELETE ON `inv_materiales_entradas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales_entradas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'material_id', OLD.`material_id`, 'fecha', OLD.`fecha`, 'cantidad', OLD.`cantidad`, 'costo_unitario', OLD.`costo_unitario`, 'proveedor', OLD.`proveedor`, 'factura_url', OLD.`factura_url`, 'quien_recibio', OLD.`quien_recibio`, 'created_at', OLD.`created_at`, 'proveedor_id', OLD.`proveedor_id`, 'compra_ref', OLD.`compra_ref`, 'numero_factura', OLD.`numero_factura`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales_salidas`$$
CREATE TRIGGER `trg_bd_inv_materiales_salidas` BEFORE DELETE ON `inv_materiales_salidas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales_salidas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'material_id', OLD.`material_id`, 'fecha', OLD.`fecha`, 'cantidad', OLD.`cantidad`, 'motivo', OLD.`motivo`, 'ubicacion_destino_id', OLD.`ubicacion_destino_id`, 'quien_solicito', OLD.`quien_solicito`, 'quien_entrego', OLD.`quien_entrego`, 'responsable', OLD.`responsable`, 'evidencia_url', OLD.`evidencia_url`, 'created_at', OLD.`created_at`, 'tipo', OLD.`tipo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_responsivas`$$
CREATE TRIGGER `trg_bd_inv_responsivas` BEFORE DELETE ON `inv_responsivas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_responsivas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'folio', OLD.`folio`, 'fecha', OLD.`fecha`, 'tipo', OLD.`tipo`, 'responsable', OLD.`responsable`, 'puesto', OLD.`puesto`, 'ubicacion_id', OLD.`ubicacion_id`, 'entregado_por', OLD.`entregado_por`, 'autorizado_por', OLD.`autorizado_por`, 'estado_equipo', OLD.`estado_equipo`, 'foto_url', OLD.`foto_url`, 'documento_url', OLD.`documento_url`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_profiles`$$
CREATE TRIGGER `trg_bd_profiles` BEFORE DELETE ON `profiles` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'profiles', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'username', OLD.`username`, 'display_name', OLD.`display_name`, 'role', OLD.`role`, 'created_at', OLD.`created_at`, 'participante_id', OLD.`participante_id`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_solicitudes`$$
CREATE TRIGGER `trg_bd_inv_solicitudes` BEFORE DELETE ON `inv_solicitudes` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_solicitudes', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'tipo', OLD.`tipo`, 'subtipo', OLD.`subtipo`, 'familia_id', OLD.`familia_id`, 'ubicacion_id', OLD.`ubicacion_id`, 'solicitante_nombre', OLD.`solicitante_nombre`, 'creado_por', OLD.`creado_por`, 'descripcion', OLD.`descripcion`, 'cantidad', OLD.`cantidad`, 'estado', OLD.`estado`, 'equipo_id', OLD.`equipo_id`, 'material_id', OLD.`material_id`, 'fecha_solicitud', OLD.`fecha_solicitud`, 'fecha_estimada', OLD.`fecha_estimada`, 'fecha_cierre', OLD.`fecha_cierre`, 'atendido_por', OLD.`atendido_por`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_valuacion_snapshots`$$
CREATE TRIGGER `trg_bd_inv_valuacion_snapshots` BEFORE DELETE ON `inv_valuacion_snapshots` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_valuacion_snapshots', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'label', OLD.`label`, 'created_at', OLD.`created_at`, 'tipo', OLD.`tipo`, 'valor_total', OLD.`valor_total`, 'detalle_json', OLD.`detalle_json`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DELIMITER ;

-- ======================================================================================================================
-- Migración m201_compras_triggers.sql
-- ======================================================================================================================
-- m201_compras_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS para las reglas de Compras (OPCIONAL: la API ya las aplica
-- con los guards de app/Dga/Domain/Compras/Guards; estos triggers son la segunda barrera si alguien escribe directo en la base).
-- Solo reglas que NO dependen de quién opera ni de cmp_config (esas viven en PHP):
--   * cmp_aprobaciones: solo nivel finanzas, solo en autorización o tras la compra (diferencia), comentario obligatorio al rechazar/ajustar.
--   * cmp_tokens: de una liga solo se puede estampar usado_at, una vez.
--   * cmp_requisiciones: folio, token, solicitante y fecha de creación inmutables; solo transiciones de estado legales.
--   * cmp_partidas, cmp_cotizaciones, cmp_cotizacion_items: solo se tocan mientras la requisición está en «recibida» o «en_cotizacion».
-- Los mensajes (SIGNAL admite 128 caracteres) son los de Postgres cuando caben; la API devuelve siempre el texto completo original.
-- Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y continúa (php artisan dga:triggers los instala después).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_cmp_aprobaciones_bi`$$
CREATE TRIGGER `trg_cmp_aprobaciones_bi` BEFORE INSERT ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Requisición no encontrada.';
  END IF;
  IF v_estado NOT IN ('en_autorizacion', 'comprada') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se registran aprobaciones en autorización o para autorizar una diferencia tras la compra.';
  END IF;
  IF NEW.`nivel` <> 'finanzas' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo Finanzas decide: Dirección recibe un aviso informativo y los CEOs ya no participan en la autorización.';
  END IF;
  IF NEW.`decision` IN ('rechazada', 'ajuste') AND TRIM(COALESCE(NEW.`comentario`, '')) = '' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El comentario es obligatorio al rechazar o pedir ajuste.';
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_tokens_bu`$$
CREATE TRIGGER `trg_cmp_tokens_bu` BEFORE UPDATE ON `cmp_tokens` FOR EACH ROW
BEGIN
  IF OLD.`usado_at` IS NOT NULL
     OR NOT (NEW.`token` <=> OLD.`token` AND NEW.`folio` <=> OLD.`folio` AND NEW.`tipo` <=> OLD.`tipo` AND NEW.`nivel` <=> OLD.`nivel`
             AND NEW.`aprobador_correo` <=> OLD.`aprobador_correo` AND NEW.`aprobador_nombre` <=> OLD.`aprobador_nombre`
             AND NEW.`expira_at` <=> OLD.`expira_at` AND NEW.`created_at` <=> OLD.`created_at`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los tokens de aprobación no se modifican.';
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_requisiciones_bu`$$
CREATE TRIGGER `trg_cmp_requisiciones_bu` BEFORE UPDATE ON `cmp_requisiciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  IF NOT (NEW.`folio` <=> OLD.`folio` AND NEW.`token` <=> OLD.`token` AND NEW.`created_at` <=> OLD.`created_at`
          AND NEW.`solicitante_id` <=> OLD.`solicitante_id` AND NEW.`solicitante_nombre` <=> OLD.`solicitante_nombre`
          AND NEW.`solicitante_correo` <=> OLD.`solicitante_correo`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El folio, el token, el solicitante y la fecha de creación no se pueden modificar.';
  END IF;
  IF NEW.`estado` <> OLD.`estado` THEN
    IF NOT (
      (OLD.`estado` = 'recibida' AND NEW.`estado` IN ('en_cotizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'en_cotizacion' AND NEW.`estado` IN ('en_autorizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'en_autorizacion' AND NEW.`estado` IN ('autorizada', 'rechazada', 'en_cotizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'autorizada' AND NEW.`estado` IN ('fondeada', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'fondeada' AND NEW.`estado` IN ('comprada', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'comprada' AND NEW.`estado` IN ('entregada', 'cancelada'))
      OR (OLD.`estado` = 'en_espera' AND NEW.`estado` IN ('recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada', 'fondeada', 'cancelada', 'rechazada'))
    ) THEN
      SET v_msg = LEFT(CONCAT('Transición de estado no permitida: ', OLD.`estado`, ' → ', NEW.`estado`, '.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
    END IF;
  END IF;
END$$

-- Congelamiento de partidas, cotizaciones y precios al salir de cotización (cmp_bloquear_si_autorizada)
DROP TRIGGER IF EXISTS `trg_cmp_partidas_bi`$$
CREATE TRIGGER `trg_cmp_partidas_bi` BEFORE INSERT ON `cmp_partidas` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_partidas_bu`$$
CREATE TRIGGER `trg_cmp_partidas_bu` BEFORE UPDATE ON `cmp_partidas` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizaciones_bi`$$
CREATE TRIGGER `trg_cmp_cotizaciones_bi` BEFORE INSERT ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizaciones_bu`$$
CREATE TRIGGER `trg_cmp_cotizaciones_bu` BEFORE UPDATE ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizacion_items_bi`$$
CREATE TRIGGER `trg_cmp_cotizacion_items_bi` BEFORE INSERT ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_folio VARCHAR(64);
  DECLARE v_estado VARCHAR(40);
  SET v_folio = (SELECT `folio` FROM `cmp_cotizaciones` WHERE `id` = NEW.`cotizacion_id`);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = v_folio);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', COALESCE(v_folio, '<NULL>'), ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', v_folio, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizacion_items_bu`$$
CREATE TRIGGER `trg_cmp_cotizacion_items_bu` BEFORE UPDATE ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_folio VARCHAR(64);
  DECLARE v_estado VARCHAR(40);
  SET v_folio = (SELECT `folio` FROM `cmp_cotizaciones` WHERE `id` = NEW.`cotizacion_id`);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = v_folio);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', COALESCE(v_folio, '<NULL>'), ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', v_folio, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DELIMITER ;

-- ======================================================================================================================
-- Migración m203_compras_proveedores_triggers.sql
-- ======================================================================================================================
-- m203_compras_proveedores_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS para el catálogo de proveedores (OPCIONAL).
--   * trg_bd_cmp_proveedores: BEFORE DELETE -> nada se borra jamás (ni desde phpMyAdmin); un proveedor se da de baja (activo = 0 con motivo).
--     (la CLABE NO se copia al registro del intento: el log y el aviso a Dirección no deben cargar datos bancarios).
-- Mismo patrón que m004_triggers.sql: el intento queda en inv_intentos_borrado_log (MyISAM) y php artisan dga:intentos-borrado lo pasa a la
-- bitácora y avisa a Dirección. Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y avisa
-- (se instala después con php artisan dga:triggers).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_bd_cmp_proveedores`$$
CREATE TRIGGER `trg_bd_cmp_proveedores` BEFORE DELETE ON `cmp_proveedores` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_proveedores', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre_comercial', OLD.`nombre_comercial`, 'razon_social', OLD.`razon_social`, 'tipo', OLD.`tipo`, 'forma_pago', OLD.`forma_pago`, 'rfc', OLD.`rfc`, 'direccion_fiscal', OLD.`direccion_fiscal`, 'cp', OLD.`cp`, 'notas', OLD.`notas`, 'activo', OLD.`activo`, 'motivo_baja', OLD.`motivo_baja`, 'creado_por', OLD.`creado_por`, 'actualizado_por', OLD.`actualizado_por`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DELIMITER ;

-- ======================================================================================================================
-- Registro de lo aplicado en la tabla `migrations` de Laravel (igual que lo hace php artisan migrate; no duplica)
-- ======================================================================================================================
INSERT INTO `migrations` (`migration`, `batch`)
SELECT `v`.`m`, 1 FROM (SELECT '2026_10_01_000004_m004_triggers' AS `m`
  UNION ALL SELECT '2026_10_01_000008_m201_compras_triggers' AS `m`
  UNION ALL SELECT '2026_10_01_000010_m203_compras_proveedores_triggers' AS `m`) AS `v`
WHERE NOT EXISTS (SELECT 1 FROM `migrations` AS `x` WHERE `x`.`migration` = `v`.`m`);

-- ======================================================================================================================
-- FIN PARTE B
-- ======================================================================================================================

