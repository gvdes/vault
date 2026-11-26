-- m205: regla de cotizaciones decidida por Desarrollo Organizacional (REEMPLAZA el «mínimo una cotización para todo» de m204; el registro de
-- compra menor < umbral_sin_cotizacion de m204 se conserva igual).
--   * Compras MENORES a `umbral_cotizacion_simple` (1,000 MXN): basta 1 cotización.
--   * Desde ese monto (el umbral es «menor a» estricto): `cotizaciones_minimas` (3) cotizaciones completas de PROVEEDORES DISTINTOS, salvo
--     EXCEPCIÓN DOCUMENTADA: producto o servicio especializado / proveedor único, adjudicación directa instruida por un CEO o por DGA, o urgencia.
--     Con excepción basta 1 cotización. La excepción exige justificación escrita (mínimo 15 caracteres, columna ya existente
--     `excepcion_cotizaciones`). La excepción por urgencia solo vale con esa justificación escrita.
-- Las reglas las aplica el servidor (Domain/Compras/Reglas.php y Guards/RequisicionesGuard.php); aquí quedan las columnas, sus CHECK y los parámetros.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).
-- Los UPDATE sí lo son. Nada se borra.

ALTER TABLE `cmp_requisiciones` ADD COLUMN `excepcion_tipo` VARCHAR(30) NULL DEFAULT NULL AFTER `excepcion_cotizaciones`;
ALTER TABLE `cmp_requisiciones` ADD COLUMN `excepcion_instruida_por` VARCHAR(10) NULL DEFAULT NULL AFTER `excepcion_tipo`;
ALTER TABLE `cmp_requisiciones` ADD CONSTRAINT `cmp_requisiciones_excepcion_tipo_check` CHECK ((excepcion_tipo IS NULL OR excepcion_tipo IN ('especializado', 'adjudicacion_directa', 'urgencia')));
ALTER TABLE `cmp_requisiciones` ADD CONSTRAINT `cmp_requisiciones_excepcion_instruida_check` CHECK ((excepcion_instruida_por IS NULL OR excepcion_instruida_por IN ('ceo', 'dga')));
-- Coherencia: quién instruyó la adjudicación está lleno si y solo si el tipo es «adjudicacion_directa».
ALTER TABLE `cmp_requisiciones` ADD CONSTRAINT `cmp_requisiciones_excepcion_coherencia_check` CHECK (((COALESCE(excepcion_tipo, '') = 'adjudicacion_directa') = (excepcion_instruida_por IS NOT NULL)));

-- Valores de fábrica nuevos, SOLO si todavía valen los anteriores (si Finanzas ya los cambió, no se pisan).
UPDATE `cmp_config` SET `valor` = '3' WHERE `clave` = 'cotizaciones_minimas' AND CAST(`valor` AS CHAR) = '1';
UPDATE `cmp_config` SET `valor` = '1000' WHERE `clave` = 'umbral_cotizacion_simple' AND CAST(`valor` AS CHAR) = '2000';

UPDATE `cmp_config` SET `descripcion` = 'Compras con monto MENOR a este valor (MXN) basta 1 cotización completa. Desde este monto se exigen "cotizaciones_minimas" cotizaciones de proveedores distintos, salvo excepción documentada (producto especializado, adjudicación directa de CEO/DGA o urgencia).' WHERE `clave` = 'umbral_cotizacion_simple';
UPDATE `cmp_config` SET `descripcion` = 'Cotizaciones completas de proveedores distintos que se exigen cuando el monto llega a umbral_cotizacion_simple (3 por política), salvo excepción documentada: producto especializado, adjudicación directa instruida por CEO/DGA o urgencia, con justificación; la excepción da aviso informativo a Dirección. Las compras menores a umbral_sin_cotizacion solo llevan el registro.' WHERE `clave` = 'cotizaciones_minimas';
