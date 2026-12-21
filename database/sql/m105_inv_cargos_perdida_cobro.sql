-- m105: baja de personal con equipos no devueltos. `inv_cargos_perdida` se liga a la persona del Directorio y lleva el estado del cobro:
--   * participante_id (FK a cmp_participantes, NULL en los cargos anteriores), estado_cobro (pendiente | descontado_finiquito | pagado |
--     condonado | recuperado; por omisión «pendiente»), fecha_resolucion, resuelto_por y motivo_resolucion.
--   * Dos claves de cmp_config (idempotente: si ya existen, no se pisan):
--       inv_responsiva_clausula  texto de compromiso de devolución que imprime la responsiva (editable por admin). TEXTO PROPUESTO: validar con Legal/RH.
--       inv_dias_adeudo_alerta   días tras los que una baja con adeudo sin resolver aparece como alerta en Inicio (15).
-- Las reglas (valor_calculado inmutable, estado_cobro solo talento/admin con motivo para condonado/recuperado, valor_cobrado solo admin/talento,
-- el aviso por correo al registrar un cargo de una baja) las aplica el servidor (Domain/Inventario/CargosPerdidaGuard.php).
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).
-- El INSERT sí lo es. Nada se borra.

ALTER TABLE `inv_cargos_perdida` ADD COLUMN `participante_id` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `inv_cargos_perdida` ADD COLUMN `estado_cobro` VARCHAR(30) NOT NULL DEFAULT 'pendiente';
ALTER TABLE `inv_cargos_perdida` ADD COLUMN `fecha_resolucion` DATETIME(3) NULL DEFAULT NULL;
ALTER TABLE `inv_cargos_perdida` ADD COLUMN `resuelto_por` VARCHAR(255) NULL DEFAULT NULL;
ALTER TABLE `inv_cargos_perdida` ADD COLUMN `motivo_resolucion` TEXT NULL DEFAULT NULL;
ALTER TABLE `inv_cargos_perdida` ADD KEY `inv_cargos_perdida_participante_idx` (`participante_id`, `estado_cobro`);
ALTER TABLE `inv_cargos_perdida` ADD CONSTRAINT `inv_cargos_perdida_participante_id_fkey` FOREIGN KEY (`participante_id`) REFERENCES `cmp_participantes` (`id`);
ALTER TABLE `inv_cargos_perdida` ADD CONSTRAINT `inv_cargos_perdida_estado_cobro_check` CHECK ((estado_cobro IN ('pendiente', 'descontado_finiquito', 'pagado', 'condonado', 'recuperado')));

INSERT INTO `cmp_config` (`clave`, `valor`, `descripcion`) VALUES
('inv_responsiva_clausula', '"El responsable se obliga a conservar el equipo en buen estado, a usarlo solo para fines de la empresa y a devolverlo cuando termine su relación laboral o cuando se le requiera. En caso de no devolverlo, autoriza que se aplique el cargo correspondiente conforme a la política de la empresa y a la ley."', 'Texto de compromiso de devolución que imprime la responsiva de equipo. Lo edita Dirección (admin). TEXTO PROPUESTO: validar con Legal/RH antes de usarlo.'),
('inv_dias_adeudo_alerta', '15', 'Días que una baja de personal con equipos no devueltos puede seguir sin resolver (cargo en estado pendiente) antes de aparecer como alerta en el Inicio de Talento y Dirección.')
ON DUPLICATE KEY UPDATE `clave` = `clave`;
