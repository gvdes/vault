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
