-- m102: columnas de URL/archivo a MEDIUMTEXT. Un TEXT de MySQL guarda solo 65,535 BYTES (~64 KB); estas columnas pueden recibir una
-- imagen comprimida como data URL (p. ej. cmp_partidas.imagen_url desde el formulario público de compras: hasta 400,000 caracteres;
-- inv_auditoria_items.foto_url desde el conteo público: hasta 600,000) o la URL larga de un archivo. MEDIUMTEXT guarda hasta 16 MB.
-- Auditoría de TODO el esquema: son las únicas columnas de URL/archivo (el resto de TEXT son notas, comentarios y descripciones de
-- texto libre, que el propio esquema/guards ya limitan a pocos cientos o miles de caracteres). La foto de m101 se repite a propósito:
-- así m102 por sí sola deja el esquema completo. Idempotente: volver a correrla no cambia nada (MODIFY al mismo tipo).
-- Sintaxis común MySQL 8 / MariaDB 10.6.
ALTER TABLE `cmp_partidas` MODIFY `imagen_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `cmp_compras` MODIFY `ticket_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `cmp_cotizaciones` MODIFY `archivo_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `cmp_dinero` MODIFY `archivo_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `inv_equipos` MODIFY `foto_url` MEDIUMTEXT NULL DEFAULT NULL, MODIFY `factura_url` MEDIUMTEXT NULL DEFAULT NULL, MODIFY `responsiva_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `inv_auditoria_items` MODIFY `foto_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `inv_materiales_entradas` MODIFY `factura_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `inv_materiales_salidas` MODIFY `evidencia_url` MEDIUMTEXT NULL DEFAULT NULL;
ALTER TABLE `inv_responsivas` MODIFY `foto_url` MEDIUMTEXT NULL DEFAULT NULL, MODIFY `documento_url` MEDIUMTEXT NULL DEFAULT NULL;
