-- m106: «Tipo» de artículo en Mantenimiento (Taladro, Caladora, Escalera, Cable…), un nivel debajo de la familia. Texto libre y opcional
-- (la pantalla sugiere una lista y deduce el tipo del nombre). Va en las dos tablas: herramienta/equipo se llevan por pieza (inv_equipos) y
-- refacción/material/consumible por cantidad (inv_materiales). No es dato de compra: lo pueden poner y corregir quienes operan el inventario.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).

ALTER TABLE `inv_equipos` ADD COLUMN `tipo_articulo` VARCHAR(80) NULL DEFAULT NULL;
ALTER TABLE `inv_materiales` ADD COLUMN `tipo_articulo` VARCHAR(80) NULL DEFAULT NULL;
