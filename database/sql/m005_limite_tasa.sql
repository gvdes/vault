-- m005: límite de tasa por IP para las funciones públicas (sin sesión) y las lecturas anónimas. Es una tabla OPERATIVA (como auth_intentos):
-- contadores por ventana fija que se purgan solos; no es dato de negocio. Ver app/Dga/Http/RateLimit.php.
CREATE TABLE IF NOT EXISTS `auth_limite_tasa` (
  `clave` CHAR(64) COLLATE utf8mb4_bin NOT NULL,
  `ventana` BIGINT NOT NULL,
  `grupo` VARCHAR(80) NOT NULL,
  `n` INT NOT NULL DEFAULT 1,
  `expira_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`clave`, `ventana`),
  KEY `auth_limite_tasa_expira_idx` (`expira_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
