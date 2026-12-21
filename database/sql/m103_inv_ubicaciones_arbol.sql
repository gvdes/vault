-- m103: árbol de ubicaciones (Fase 1 «solo inventario»). `inv_ubicaciones` pasaba de ser una lista PLANA (sucursal | cedis | oficina) a un ÁRBOL:
-- un sitio (sucursal, CEDIS u oficina) contiene pisos, áreas, bodegas, salas, anaqueles u «otro», hasta 6 niveles.
--   * padre_id (FK a sí misma, sin CASCADE: nada se borra), codigo, notas, orden, motivo_baja, created_at y updated_at.
--   * `tipo` amplía su CHECK: sucursal, cedis, oficina (sitios, SOLO raíces) + piso, area, bodega, sala, anaquel, otro (hijos).
-- Las ubicaciones que ya existen quedan como RAÍCES (padre_id NULL): nada se mueve ni se borra solo.
-- Las reglas (raíz/hijo por tipo, profundidad máxima 6, sin ciclos, nombre único entre hermanos, baja con motivo y sin equipos/material/
-- auditorías en curso en el subárbol ni hijos activos, reactivación solo con el padre activo, lat/lng solo en raíces) las aplica el
-- servidor (Domain/Inventario/UbicacionesGuard.php); aquí quedan las columnas y el CHECK de tipo.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).

ALTER TABLE `inv_ubicaciones` ADD COLUMN `padre_id` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `inv_ubicaciones` ADD COLUMN `codigo` VARCHAR(40) NULL DEFAULT NULL;
ALTER TABLE `inv_ubicaciones` ADD COLUMN `notas` TEXT NULL DEFAULT NULL;
ALTER TABLE `inv_ubicaciones` ADD COLUMN `orden` INT NOT NULL DEFAULT 0;
ALTER TABLE `inv_ubicaciones` ADD COLUMN `motivo_baja` VARCHAR(500) NULL DEFAULT NULL;
-- created_at / updated_at: las filas que ya existen reciben una fecha FIJA (1 de octubre de 2026, inicio del proyecto) para que la migración sea reproducible
-- (artisan migrate e install_completo.sql dejan los mismos datos); las nuevas usan CURRENT_TIMESTAMP(3) como el resto de las tablas.
ALTER TABLE `inv_ubicaciones` ADD COLUMN `created_at` DATETIME(3) NOT NULL DEFAULT '2026-10-01 00:00:00.000';
ALTER TABLE `inv_ubicaciones` ADD COLUMN `updated_at` DATETIME(3) NOT NULL DEFAULT '2026-10-01 00:00:00.000';
ALTER TABLE `inv_ubicaciones` MODIFY `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), MODIFY `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
ALTER TABLE `inv_ubicaciones` ADD KEY `inv_ubicaciones_padre_idx` (`padre_id`, `activo`);
ALTER TABLE `inv_ubicaciones` ADD CONSTRAINT `inv_ubicaciones_padre_id_fkey` FOREIGN KEY (`padre_id`) REFERENCES `inv_ubicaciones` (`id`);
ALTER TABLE `inv_ubicaciones` DROP CONSTRAINT `inv_ubicaciones_tipo_check`;
ALTER TABLE `inv_ubicaciones` ADD CONSTRAINT `inv_ubicaciones_tipo_check` CHECK ((tipo IN ('sucursal', 'cedis', 'oficina', 'piso', 'area', 'bodega', 'sala', 'anaquel', 'otro')));
