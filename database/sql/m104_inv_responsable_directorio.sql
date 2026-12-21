-- m104: el responsable de un equipo deja de ser solo texto libre y se LIGA al Directorio (`cmp_participantes`).
--   * inv_equipos.responsable_id e inv_responsivas.responsable_id (FK a cmp_participantes, sin CASCADE).
--   * `usuario_asignado` (equipos) y `responsable` (responsivas) se CONSERVAN como el nombre mostrado: foto del nombre al asignar/devolver.
-- Los equipos y responsivas que ya existen quedan con responsable_id NULL (solo texto, «legado») y siguen siendo válidos hasta que se vinculen.
-- Las reglas (el participante existe y está activo, sincronía de nombre y puesto, el estado «asignado» exige responsable_id o el texto legado,
-- candado al dar de baja a una persona con equipos) las aplica el servidor (Domain/Inventario/EquiposResponsableGuard.php,
-- ResponsivasResponsableGuard.php y ParticipantesBajaGuard.php).
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).

ALTER TABLE `inv_equipos` ADD COLUMN `responsable_id` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `inv_equipos` ADD KEY `inv_equipos_responsable_idx` (`responsable_id`, `estado`);
ALTER TABLE `inv_equipos` ADD CONSTRAINT `inv_equipos_responsable_id_fkey` FOREIGN KEY (`responsable_id`) REFERENCES `cmp_participantes` (`id`);

ALTER TABLE `inv_responsivas` ADD COLUMN `responsable_id` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `inv_responsivas` ADD KEY `inv_responsivas_responsable_idx` (`responsable_id`);
ALTER TABLE `inv_responsivas` ADD CONSTRAINT `inv_responsivas_responsable_id_fkey` FOREIGN KEY (`responsable_id`) REFERENCES `cmp_participantes` (`id`);
