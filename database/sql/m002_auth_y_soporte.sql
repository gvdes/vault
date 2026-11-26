-- m002: tablas de soporte de la plataforma PHP (no existían en Supabase): autenticación y registro de intentos de borrado.
-- Idempotente (CREATE TABLE IF NOT EXISTS). El control de migraciones lo lleva la tabla `migrations` de Laravel (php artisan migrate).

-- Intentos de inicio de sesión (anti fuerza bruta por usuario+IP). Tabla operativa: se purga sola (no es dato de negocio).
CREATE TABLE IF NOT EXISTS `auth_intentos` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(64) NOT NULL,
  `ip` VARCHAR(45) NOT NULL,
  `exitoso` TINYINT(1) NOT NULL DEFAULT 0,
  `creado_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `auth_intentos_usuario_ip_idx` (`username`, `ip`, `creado_at`),
  KEY `auth_intentos_ip_idx` (`ip`, `creado_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- JWT revocados (logout). Se limpian cuando expiran.
CREATE TABLE IF NOT EXISTS `auth_revocados` (
  `jti` CHAR(32) COLLATE utf8mb4_bin NOT NULL,
  `usuario_id` CHAR(36) NOT NULL,
  `expira_at` DATETIME(3) NOT NULL,
  `revocado_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`jti`),
  KEY `auth_revocados_expira_idx` (`expira_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Registro de intentos de borrado/modificación prohibida que llegan a los triggers de m004_triggers.sql.
-- ENGINE=MyISAM A PROPÓSITO: no es transaccional, así que el INSERT del trigger sobrevive al SIGNAL que revierte la sentencia.
-- php artisan dga:intentos-borrado lo pasa a inv_bitacora y avisa a Dirección. (Sin MyISAM en el servidor: usar ENGINE=Aria
-- TRANSACTIONAL=0 en MariaDB.) Aunque no se instalen los triggers, la tabla existe y no estorba.
CREATE TABLE IF NOT EXISTS `inv_intentos_borrado_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `fecha` DATETIME(3) NOT NULL,
  `tabla` VARCHAR(64) NOT NULL,
  `registro_id` VARCHAR(190) NULL DEFAULT NULL,
  `accion` VARCHAR(10) NOT NULL,
  `actor_id` VARCHAR(36) NULL DEFAULT NULL,
  `actor_nombre` VARCHAR(255) NULL DEFAULT NULL,
  `actor_rol` VARCHAR(32) NULL DEFAULT NULL,
  `via` VARCHAR(32) NULL DEFAULT NULL,
  `db_usuario` VARCHAR(128) NULL DEFAULT NULL,
  `antes_json` LONGTEXT NULL,
  `procesado` TINYINT(1) NOT NULL DEFAULT 0,
  `procesado_at` DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `inv_intentos_borrado_log_pend_idx` (`procesado`, `id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
