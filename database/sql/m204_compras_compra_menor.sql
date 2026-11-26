-- m204: reglas de cotización de Compras (decisión de Desarrollo Organizacional para Finanzas/Dirección).
--   * Mínimo UNA cotización (antes: 1 hasta $2,000 y 3 por encima).
--   * «Compra menor»: por debajo de `umbral_sin_cotizacion` (MXN, estrictamente menor) NO se pide cotización, solo el REGISTRO del proveedor y
--     el precio de cada partida. Sigue requiriendo la autorización de Finanzas. Se captura como una cotización de una sola línea marcada
--     `es_registro = 1`, que se elige sola como ganadora (el resto del flujo no cambia).
-- Las reglas (una sola cotización de registro activa por requisición, excluyente con las cotizaciones normales, y solo por debajo del umbral)
-- las aplica el servidor (Domain/Compras/Guards/CotizacionesGuard.php y Reglas::requisitosEstado); aquí quedan la columna y los parámetros.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. El ALTER no es re-ejecutable: lo controla la tabla `migrations` de Laravel (o el instalador SQL,
-- que la llena). Los UPDATE / INSERT sí lo son. Nada se borra.

ALTER TABLE `cmp_cotizaciones` ADD COLUMN `es_registro` TINYINT(1) NOT NULL DEFAULT 0 AFTER `elegida`;

-- Mínimo de cotizaciones = 1, pero SOLO si todavía vale 3 (el valor de fábrica): si Finanzas ya lo cambió, no se pisa.
UPDATE `cmp_config` SET `valor` = '1' WHERE `clave` = 'cotizaciones_minimas' AND CAST(`valor` AS CHAR) = '3';

-- Las descripciones quedan acordes con la regla nueva (el valor, si Finanzas lo cambió, no se toca).
UPDATE `cmp_config` SET `descripcion` = 'Cotizaciones mínimas por compra (1 = basta una). Si Finanzas sube este valor, se exige cuando el monto rebasa umbral_cotizacion_simple (o con excepción documentada: urgencia / proveedor único). Las compras menores a umbral_sin_cotizacion no requieren cotización.' WHERE `clave` = 'cotizaciones_minimas';
UPDATE `cmp_config` SET `descripcion` = 'EJEMPLO por confirmar con Finanzas. Hasta este monto (MXN) basta 1 cotización; por encima, mínimo "cotizaciones_minimas" o excepción documentada. Con cotizaciones_minimas = 1 ya no tiene efecto práctico.' WHERE `clave` = 'umbral_cotizacion_simple';

-- Parámetro nuevo (idempotente): por debajo de este monto no se pide cotización, solo el registro.
INSERT INTO `cmp_config` (`clave`, `valor`, `descripcion`) VALUES
('umbral_sin_cotizacion', '100', 'Compras con monto MENOR a este valor (MXN) no requieren cotización: solo el registro del proveedor y el monto; siguen requiriendo autorización de Finanzas.')
ON DUPLICATE KEY UPDATE `clave` = `clave`;
