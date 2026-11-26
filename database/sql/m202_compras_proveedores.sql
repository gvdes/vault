-- m202: catálogo de proveedores de Compras (solo el proveedor ELEGIDO para una compra) y ruteo del pago a Tesorería / Cuentas por pagar.
-- Regla de negocio (pedido de Desarrollo Organizacional): quien compra no decide a quién se le paga ni con qué cuenta.
--   * tabla cmp_proveedores (tipo remision = efectivo | factura = transferencia o tarjeta; RFC único; CLABE; dirección fiscal y CP);
--   * cmp_requisiciones.proveedor_id (FK) y forma_pago con «tarjeta»;
--   * cmp_dinero.tipo con «pago_tarjeta»;
--   * rol nuevo «cuentas_por_pagar» en profiles.role y en los roles de cmp_participantes (recibe los avisos de pago pendiente).
-- Las validaciones completas (dígito verificador de la CLABE, obligatoriedad por tipo y forma de pago, separación de funciones) son de la
-- aplicación (Domain/Compras/Guards/ProveedoresGuard.php); aquí quedan los CHECK de formato como defensa en la base.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Sin ON DELETE CASCADE (nada se borra). Las sentencias ALTER no son re-ejecutables: las controla la
-- tabla `migrations` de Laravel (o el instalador SQL, que la llena).

CREATE TABLE IF NOT EXISTS `cmp_proveedores` (
  `id` VARCHAR(64) NOT NULL,
  `nombre_comercial` VARCHAR(255) NOT NULL,
  `razon_social` VARCHAR(255) NULL DEFAULT NULL,
  `tipo` VARCHAR(20) NOT NULL,
  `forma_pago` VARCHAR(20) NOT NULL,
  `rfc` VARCHAR(13) NULL DEFAULT NULL,
  `clabe` CHAR(18) NULL DEFAULT NULL,
  `direccion_fiscal` VARCHAR(500) NULL DEFAULT NULL,
  `cp` CHAR(5) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `motivo_baja` VARCHAR(500) NULL DEFAULT NULL,
  `creado_por` VARCHAR(255) NULL DEFAULT NULL,
  `actualizado_por` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `cmp_proveedores_rfc_uq` (`rfc`),
  KEY `cmp_proveedores_nombre_idx` (`nombre_comercial`),
  KEY `cmp_proveedores_activo_idx` (`activo`),
  CONSTRAINT `cmp_proveedores_tipo_check` CHECK ((tipo IN ('remision', 'factura'))),
  CONSTRAINT `cmp_proveedores_forma_pago_check` CHECK ((forma_pago IN ('efectivo', 'transferencia', 'tarjeta'))),
  CONSTRAINT `cmp_proveedores_tipo_forma_check` CHECK (((tipo = 'remision' AND forma_pago = 'efectivo') OR (tipo = 'factura' AND forma_pago IN ('transferencia', 'tarjeta')))),
  CONSTRAINT `cmp_proveedores_rfc_check` CHECK (((rfc IS NULL) OR (rfc REGEXP '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'))),
  CONSTRAINT `cmp_proveedores_clabe_check` CHECK (((clabe IS NULL) OR (clabe REGEXP '^[0-9]{18}$'))),
  CONSTRAINT `cmp_proveedores_cp_check` CHECK (((cp IS NULL) OR (cp REGEXP '^[0-9]{5}$'))),
  CONSTRAINT `cmp_proveedores_baja_check` CHECK (((activo = 1) OR (motivo_baja IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_baja)) > 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Requisiciones: proveedor elegido (el texto proveedor_elegido se conserva como nombre mostrado) y forma de pago con tarjeta.
ALTER TABLE `cmp_requisiciones`
  ADD COLUMN `proveedor_id` VARCHAR(64) NULL DEFAULT NULL AFTER `proveedor_elegido`,
  ADD KEY `cmp_requisiciones_proveedor_idx` (`proveedor_id`),
  ADD CONSTRAINT `cmp_requisiciones_proveedor_id_fkey` FOREIGN KEY (`proveedor_id`) REFERENCES `cmp_proveedores` (`id`);

ALTER TABLE `cmp_requisiciones` DROP CONSTRAINT `cmp_requisiciones_forma_pago_check`;
ALTER TABLE `cmp_requisiciones` ADD CONSTRAINT `cmp_requisiciones_forma_pago_check` CHECK ((forma_pago IN ('efectivo', 'transferencia', 'tarjeta')));

-- Dinero: el pago con tarjeta lo registra Cuentas por pagar. `referencia` = folio / clave de rastreo de la transferencia o los ÚLTIMOS 4 dígitos de la
-- tarjeta (nunca el número completo); no se reutiliza folio_caja_chica (eso es de la caja chica de Tesorería).
ALTER TABLE `cmp_dinero` ADD COLUMN `referencia` VARCHAR(100) NULL DEFAULT NULL AFTER `receptor`;
ALTER TABLE `cmp_dinero` DROP CONSTRAINT `cmp_dinero_tipo_check`;
ALTER TABLE `cmp_dinero` ADD CONSTRAINT `cmp_dinero_tipo_check` CHECK ((tipo IN ('solicitud', 'entrega_efectivo', 'transferencia', 'pago_tarjeta', 'comprobacion', 'devolucion_cambio')));

-- Rol nuevo: cuentas_por_pagar (cuenta de la plataforma y rol de proceso del directorio).
ALTER TABLE `profiles` DROP CONSTRAINT `profiles_role_check`;
ALTER TABLE `profiles` ADD CONSTRAINT `profiles_role_check` CHECK (`role` IN ('admin', 'capturista', 'solicitante', 'adquisiciones', 'mantenimiento', 'finanzas', 'tesoreria', 'talento', 'cuentas_por_pagar'));

ALTER TABLE `cmp_participantes` DROP CONSTRAINT `cmp_participantes_roles_ck`;
ALTER TABLE `cmp_participantes` ADD CONSTRAINT `cmp_participantes_roles_ck` CHECK ((JSON_CONTAINS('["solicitante","comprador","finanzas","tesoreria","cuentas_por_pagar","direccion","ceo","talento","auditor","infraestructura","mantenimiento"]', roles)));
