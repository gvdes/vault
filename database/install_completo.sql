-- ======================================================================================================================
-- Plataforma DGA - INSTALACION COMPLETA para phpMyAdmin (esquema + semillas + triggers)
-- ======================================================================================================================
-- GENERADO por `php artisan dga:generar-instalador`. NO EDITAR A MANO: si cambian las migraciones, vuelva a generarlo.
--
-- Qué hace: crea las 41 tablas de la plataforma (+ la tabla `migrations` de Laravel), las semillas (ubicaciones, catálogo,
-- configuración) y, al final, los 50 triggers de defensa en profundidad (PARTE B). Los triggers son OPCIONALES: la API ya impide
-- borrar y modificar lo protegido.
-- SI EL HOSTING NO PERMITE TRIGGERS: la importación fallará al llegar a la PARTE B con el error 1419 («You do not have the SUPER
-- privilege and binary logging is enabled») o 1227. La PARTE A ya quedó instalada y completa; NO hay que repetir nada: basta usar
-- el archivo install_sin_triggers.sql en una base vacía (o dejar la base como quedó). La PARTE B está entre las marcas
-- «INICIO PARTE B» y «FIN PARTE B» por si se prefiere cortarla a mano.
--
-- Migraciones de la PARTE A (esquema y semillas): m001_esquema, m002_auth_y_soporte, m003_semillas, m005_limite_tasa, m101_inventario_auditoria_foto, m102_texto_largo, m202_compras_proveedores, m204_compras_compra_menor, m205_compras_tres_cotizaciones, m103_inv_ubicaciones_arbol, m104_inv_responsable_directorio, m105_inv_cargos_perdida_cobro, m106_inv_tipo_articulo
-- Migraciones de la PARTE B (triggers opcionales): m004_triggers, m201_compras_triggers, m203_compras_proveedores_triggers
--
-- Antes de importar: cree la base de datos vacía en hPanel y SELECCIÓNELA en phpMyAdmin (este archivo no contiene CREATE DATABASE ni USE).
-- En phpMyAdmin: pestaña Importar -> elegir el archivo -> codificación utf-8 -> Importar. Debe terminar sin errores.
-- Si phpMyAdmin se detiene a medias, borre todas las tablas de la base (Seleccionar todo -> Eliminar) y vuelva a importar.
-- ======================================================================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET time_zone = '+00:00';
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';

CREATE TABLE IF NOT EXISTS `migrations` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `migration` VARCHAR(255) NOT NULL,
  `batch` INT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ======================================================================================================================
-- INICIO PARTE A - ESQUEMA Y SEMILLAS (obligatoria)
-- ======================================================================================================================

-- ======================================================================================================================
-- Migración m001_esquema.sql
-- ======================================================================================================================
-- m001: esquema MySQL/MariaDB (InnoDB, utf8mb4). Esquema inicial (portado desde Postgres; para cambios nuevos cree una migración nueva, no edite este archivo).
-- Mapeo: text->VARCHAR/TEXT, uuid->CHAR(36), jsonb y text[]->JSON, timestamptz->DATETIME(3) UTC, numeric->DECIMAL, boolean->TINYINT(1),
-- enum->VARCHAR+CHECK, identity->AUTO_INCREMENT. Sin ON DELETE CASCADE (nada se borra). Idempotente: CREATE TABLE IF NOT EXISTS.
-- Las comparaciones de texto son insensibles a mayúsculas/acentos (utf8mb4_unicode_ci); token/hash usan utf8mb4_bin.

CREATE TABLE IF NOT EXISTS `inv_ubicaciones` (
  `id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `lat` DECIMAL(10,7) NULL DEFAULT NULL,
  `lng` DECIMAL(11,7) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_ubicaciones_tipo_check` CHECK ((tipo IN ('sucursal', 'cedis', 'oficina')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_participantes` (
  `id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `correo` VARCHAR(255) NOT NULL,
  `area` VARCHAR(255) NULL DEFAULT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `puesto` VARCHAR(255) NULL DEFAULT NULL,
  `roles` JSON NOT NULL DEFAULT ('[]'),
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `motivo_baja` TEXT NULL DEFAULT NULL,
  `baja_por` VARCHAR(255) NULL DEFAULT NULL,
  `baja_at` DATETIME(3) NULL DEFAULT NULL,
  `tope_aprobacion` DECIMAL(16,2) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `cmp_participantes_correo_uq` (`correo`),
  CONSTRAINT `cmp_participantes_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `cmp_participantes_roles_ck` CHECK ((JSON_CONTAINS('["solicitante","comprador","finanzas","tesoreria","direccion","ceo","talento","auditor","infraestructura","mantenimiento"]', roles))),
  CONSTRAINT `cmp_participantes_tope_aprobacion_check` CHECK (((tope_aprobacion IS NULL) OR (tope_aprobacion >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_requisiciones` (
  `folio` VARCHAR(64) NOT NULL,
  `solicitante_id` VARCHAR(64) NOT NULL,
  `solicitante_nombre` VARCHAR(255) NOT NULL,
  `solicitante_correo` VARCHAR(255) NOT NULL,
  `area` VARCHAR(255) NULL DEFAULT NULL,
  `ubicaciones` JSON NOT NULL DEFAULT ('[]'),
  `para_quien` VARCHAR(255) NULL DEFAULT NULL,
  `urgencia` VARCHAR(40) NOT NULL DEFAULT 'normal',
  `fecha_requerida` DATE NULL DEFAULT NULL,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'recibida',
  `token` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  `proveedores_sugeridos` JSON NOT NULL DEFAULT ('[]'),
  `notas` TEXT NULL DEFAULT NULL,
  `monto_autorizado` DECIMAL(16,2) NULL DEFAULT NULL,
  `proveedor_elegido` VARCHAR(255) NULL DEFAULT NULL,
  `forma_pago` VARCHAR(40) NOT NULL DEFAULT 'efectivo',
  `requiere_direccion` TINYINT(1) NOT NULL DEFAULT 0,
  `familia_gasto` VARCHAR(255) NULL DEFAULT NULL,
  `folio_caja_chica` VARCHAR(255) NULL DEFAULT NULL,
  `receptor_efectivo` VARCHAR(255) NULL DEFAULT NULL,
  `excepcion_cotizaciones` TEXT NULL DEFAULT NULL,
  `justificacion_diferencia` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `requiere_ceo` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`folio`),
  UNIQUE KEY `cmp_requisiciones_token_key` (`token`),
  KEY `cmp_requisiciones_created_idx` (`created_at` DESC),
  KEY `cmp_requisiciones_estado_idx` (`estado`),
  KEY `cmp_requisiciones_solicitante_idx` (`solicitante_id`),
  CONSTRAINT `cmp_requisiciones_solicitante_id_fkey` FOREIGN KEY (`solicitante_id`) REFERENCES `cmp_participantes` (`id`),
  CONSTRAINT `cmp_requisiciones_estado_check` CHECK ((estado IN ('recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada', 'fondeada', 'comprada', 'entregada', 'en_espera', 'rechazada', 'cancelada'))),
  CONSTRAINT `cmp_requisiciones_folio_check` CHECK ((folio REGEXP '^REQ-[0-9]{8}-[0-9]{6}$')),
  CONSTRAINT `cmp_requisiciones_forma_pago_check` CHECK ((forma_pago IN ('efectivo', 'transferencia'))),
  CONSTRAINT `cmp_requisiciones_urgencia_check` CHECK ((urgencia IN ('normal', 'urgente')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_aprobaciones` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `nivel` VARCHAR(40) NOT NULL,
  `decision` VARCHAR(40) NOT NULL,
  `aprobador_nombre` VARCHAR(255) NOT NULL,
  `aprobador_correo` VARCHAR(255) NULL DEFAULT NULL,
  `via` VARCHAR(40) NOT NULL,
  `comentario` TEXT NULL DEFAULT NULL,
  `monto` DECIMAL(16,2) NULL DEFAULT NULL,
  `token_usado` VARCHAR(128) COLLATE utf8mb4_bin NULL DEFAULT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `cmp_aprobaciones_folio_idx` (`folio`, `fecha`),
  CONSTRAINT `cmp_aprobaciones_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_aprobaciones_decision_check` CHECK ((decision IN ('aprobada', 'rechazada', 'ajuste'))),
  CONSTRAINT `cmp_aprobaciones_nivel_check` CHECK ((nivel IN ('finanzas', 'direccion', 'ceo'))),
  CONSTRAINT `cmp_aprobaciones_via_check` CHECK ((via IN ('correo', 'app')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_categorias` (
  `id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `destino_inventario` VARCHAR(40) NOT NULL DEFAULT 'ninguno',
  `orden` INT NOT NULL DEFAULT 0,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  CONSTRAINT `cmp_categorias_destino_inventario_check` CHECK ((destino_inventario IN ('ti', 'mantenimiento', 'ninguno')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_catalogo` (
  `id` VARCHAR(64) NOT NULL,
  `categoria_id` VARCHAR(64) NOT NULL,
  `producto` VARCHAR(255) NOT NULL,
  `unidad` VARCHAR(255) NOT NULL DEFAULT 'pieza',
  `proveedor_sugerido` VARCHAR(255) NULL DEFAULT NULL,
  `costo_referencia` DECIMAL(16,4) NULL DEFAULT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `cmp_catalogo_categoria_idx` (`categoria_id`),
  CONSTRAINT `cmp_catalogo_categoria_id_fkey` FOREIGN KEY (`categoria_id`) REFERENCES `cmp_categorias` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_partidas` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `num` INT NOT NULL,
  `categoria_id` VARCHAR(64) NOT NULL,
  `producto` VARCHAR(255) NOT NULL,
  `cantidad` DECIMAL(16,4) NOT NULL,
  `descripcion` TEXT NULL DEFAULT NULL,
  `modelo_marca` VARCHAR(255) NULL DEFAULT NULL,
  `comentario` TEXT NULL DEFAULT NULL,
  `imagen_url` TEXT NULL DEFAULT NULL,
  `distribucion` JSON NOT NULL DEFAULT ('{}'),
  PRIMARY KEY (`id`),
  UNIQUE KEY `cmp_partidas_folio_num_key` (`folio`, `num`),
  KEY `cmp_partidas_folio_idx` (`folio`),
  CONSTRAINT `cmp_partidas_categoria_id_fkey` FOREIGN KEY (`categoria_id`) REFERENCES `cmp_categorias` (`id`),
  CONSTRAINT `cmp_partidas_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_partidas_cantidad_check` CHECK ((cantidad > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_compras` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `partida_id` VARCHAR(64) NOT NULL,
  `cantidad_comprada` DECIMAL(16,4) NOT NULL,
  `costo_unitario_real` DECIMAL(16,4) NOT NULL,
  `proveedor` VARCHAR(255) NULL DEFAULT NULL,
  `numero_factura` VARCHAR(255) NULL DEFAULT NULL,
  `ticket_url` TEXT NULL DEFAULT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `registrado_por` VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `cmp_compras_folio_idx` (`folio`),
  CONSTRAINT `cmp_compras_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_compras_partida_id_fkey` FOREIGN KEY (`partida_id`) REFERENCES `cmp_partidas` (`id`),
  CONSTRAINT `cmp_compras_cantidad_comprada_check` CHECK ((cantidad_comprada > 0)),
  CONSTRAINT `cmp_compras_costo_unitario_real_check` CHECK ((costo_unitario_real >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_config` (
  `clave` VARCHAR(100) NOT NULL,
  `valor` JSON NOT NULL,
  `descripcion` TEXT NULL DEFAULT NULL,
  PRIMARY KEY (`clave`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_cotizaciones` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `proveedor` VARCHAR(255) NOT NULL,
  `contacto` VARCHAR(255) NULL DEFAULT NULL,
  `telefono` VARCHAR(255) NULL DEFAULT NULL,
  `direccion` TEXT NULL DEFAULT NULL,
  `tiempo_entrega_dias` INT NULL DEFAULT NULL,
  `calidad` VARCHAR(255) NULL DEFAULT NULL,
  `condiciones` TEXT NULL DEFAULT NULL,
  `archivo_url` TEXT NULL DEFAULT NULL,
  `elegida` TINYINT(1) NOT NULL DEFAULT 0,
  `justificacion` TEXT NULL DEFAULT NULL,
  `registrado_por` VARCHAR(255) NULL DEFAULT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `descuento_monto` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `flete` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `iva_incluido` TINYINT(1) NOT NULL DEFAULT 1,
  `garantia_meses` INT NULL DEFAULT NULL,
  `garantia_responsable` VARCHAR(40) NULL DEFAULT NULL,
  `dias_credito` INT NULL DEFAULT NULL,
  `anticipo_pct` DECIMAL(8,4) NULL DEFAULT NULL,
  `distribuidor_autorizado` TINYINT(1) NULL DEFAULT NULL,
  `soporte_tecnico` TINYINT(1) NULL DEFAULT NULL,
  `vigencia_hasta` DATE NULL DEFAULT NULL,
  `acepta_devoluciones` TINYINT(1) NULL DEFAULT NULL,
  `calificacion_proveedor` INT NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `cmp_cotizaciones_folio_idx` (`folio`),
  CONSTRAINT `cmp_cotizaciones_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_cotizaciones_anticipo_pct_check` CHECK (((anticipo_pct >= 0) AND (anticipo_pct <= 100))),
  CONSTRAINT `cmp_cotizaciones_calificacion_proveedor_check` CHECK (((calificacion_proveedor >= 1) AND (calificacion_proveedor <= 5))),
  CONSTRAINT `cmp_cotizaciones_descuento_monto_check` CHECK ((descuento_monto >= 0)),
  CONSTRAINT `cmp_cotizaciones_dias_credito_check` CHECK (((dias_credito >= 0) AND (dias_credito <= 365))),
  CONSTRAINT `cmp_cotizaciones_flete_check` CHECK ((flete >= 0)),
  CONSTRAINT `cmp_cotizaciones_garantia_meses_check` CHECK (((garantia_meses >= 0) AND (garantia_meses <= 240))),
  CONSTRAINT `cmp_cotizaciones_garantia_responsable_check` CHECK ((garantia_responsable IN ('proveedor', 'fabricante', 'ninguna')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_cotizacion_items` (
  `cotizacion_id` VARCHAR(64) NOT NULL,
  `partida_id` VARCHAR(64) NOT NULL,
  `precio_unitario` DECIMAL(16,4) NOT NULL,
  PRIMARY KEY (`cotizacion_id`, `partida_id`),
  CONSTRAINT `cmp_cotizacion_items_cotizacion_id_fkey` FOREIGN KEY (`cotizacion_id`) REFERENCES `cmp_cotizaciones` (`id`),
  CONSTRAINT `cmp_cotizacion_items_partida_id_fkey` FOREIGN KEY (`partida_id`) REFERENCES `cmp_partidas` (`id`),
  CONSTRAINT `cmp_cotizacion_items_precio_unitario_check` CHECK ((precio_unitario >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_dinero` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `monto` DECIMAL(16,2) NOT NULL,
  `folio_caja_chica` VARCHAR(255) NULL DEFAULT NULL,
  `familia_gasto` VARCHAR(255) NULL DEFAULT NULL,
  `receptor` VARCHAR(255) NULL DEFAULT NULL,
  `archivo_url` TEXT NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `registrado_por` VARCHAR(255) NULL DEFAULT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `cmp_dinero_folio_idx` (`folio`, `fecha`),
  CONSTRAINT `cmp_dinero_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_dinero_monto_check` CHECK ((monto >= 0)),
  CONSTRAINT `cmp_dinero_tipo_check` CHECK ((tipo IN ('solicitud', 'entrega_efectivo', 'transferencia', 'comprobacion', 'devolucion_cambio')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_emisor_claves` (
  `id` VARCHAR(64) NOT NULL,
  `descripcion` TEXT NULL DEFAULT NULL,
  `secreto_hash` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `rotada_at` DATETIME(3) NULL DEFAULT NULL,
  `revocada_at` DATETIME(3) NULL DEFAULT NULL,
  `ultimo_uso_at` DATETIME(3) NULL DEFAULT NULL,
  `ventana_inicio` DATETIME(3) NULL DEFAULT NULL,
  `ventana_n` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `cmp_emisor_claves_secreto_hash_key` (`secreto_hash`),
  CONSTRAINT `cmp_emisor_claves_id_check` CHECK ((id REGEXP '^[a-z0-9_-]{3,40}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_emisor_control` (
  `id` TINYINT(1) NOT NULL DEFAULT 1,
  `fallos_ventana_inicio` DATETIME(3) NULL DEFAULT NULL,
  `fallos_n` INT NOT NULL DEFAULT 0,
  `fallos_total` BIGINT NOT NULL DEFAULT 0,
  `ultimo_fallo_at` DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `cmp_emisor_control_id_check` CHECK (`id` = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_historial` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `de_estado` VARCHAR(255) NULL DEFAULT NULL,
  `a_estado` VARCHAR(255) NOT NULL,
  `usuario` VARCHAR(255) NULL DEFAULT NULL,
  `comentario` TEXT NULL DEFAULT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `cmp_historial_folio_idx` (`folio`, `fecha`),
  CONSTRAINT `cmp_historial_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_notificaciones` (
  `id` VARCHAR(64) NOT NULL,
  `para_correo` VARCHAR(255) NOT NULL,
  `para_nombre` VARCHAR(255) NULL DEFAULT NULL,
  `asunto` VARCHAR(255) NOT NULL,
  `cuerpo_html` MEDIUMTEXT NOT NULL,
  `tipo` VARCHAR(255) NOT NULL,
  `requisicion_id` VARCHAR(64) NULL DEFAULT NULL,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'pendiente',
  `error` TEXT NULL DEFAULT NULL,
  `enviado_at` DATETIME(3) NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `intentos` INT NOT NULL DEFAULT 0,
  `reclamado_at` DATETIME(3) NULL DEFAULT NULL,
  `emisor` VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `cmp_notificaciones_enviando_idx` (`estado`, `reclamado_at`),
  KEY `cmp_notificaciones_estado_idx` (`estado`, `created_at`),
  KEY `cmp_notificaciones_pendientes_idx` (`estado`, `created_at`, `id`),
  CONSTRAINT `cmp_notificaciones_requisicion_id_fkey` FOREIGN KEY (`requisicion_id`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_notificaciones_estado_check` CHECK ((estado IN ('pendiente', 'enviando', 'enviado', 'error', 'simulado')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_recepciones` (
  `id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `partida_id` VARCHAR(64) NOT NULL,
  `destino` VARCHAR(40) NOT NULL,
  `cantidad` DECIMAL(16,4) NOT NULL,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'pendiente',
  `datos` JSON NOT NULL DEFAULT ('{}'),
  `confirmado_por` VARCHAR(255) NULL DEFAULT NULL,
  `fecha_confirmacion` DATETIME(3) NULL DEFAULT NULL,
  `equipo_ids` JSON NOT NULL DEFAULT ('[]'),
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `cmp_recepciones_estado_idx` (`estado`, `destino`),
  KEY `cmp_recepciones_folio_idx` (`folio`),
  CONSTRAINT `cmp_recepciones_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_recepciones_partida_id_fkey` FOREIGN KEY (`partida_id`) REFERENCES `cmp_partidas` (`id`),
  CONSTRAINT `cmp_recepciones_cantidad_check` CHECK ((cantidad > 0)),
  CONSTRAINT `cmp_recepciones_destino_check` CHECK ((destino IN ('ti', 'mantenimiento'))),
  CONSTRAINT `cmp_recepciones_estado_check` CHECK ((estado IN ('pendiente', 'confirmada')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cmp_tokens` (
  `token` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL DEFAULT 'aprobacion',
  `nivel` VARCHAR(40) NULL DEFAULT NULL,
  `aprobador_correo` VARCHAR(255) NULL DEFAULT NULL,
  `aprobador_nombre` VARCHAR(255) NULL DEFAULT NULL,
  `usado_at` DATETIME(3) NULL DEFAULT NULL,
  `expira_at` DATETIME(3) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`token`),
  KEY `cmp_tokens_folio_idx` (`folio`, `nivel`),
  CONSTRAINT `cmp_tokens_folio_fkey` FOREIGN KEY (`folio`) REFERENCES `cmp_requisiciones` (`folio`),
  CONSTRAINT `cmp_tokens_nivel_check` CHECK ((nivel IN ('finanzas', 'direccion', 'ceo'))),
  CONSTRAINT `cmp_tokens_tipo_check` CHECK ((tipo IN ('aprobacion', 'auditoria')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_auditoria` (
  `id` VARCHAR(64) NOT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `usuario` VARCHAR(255) NULL DEFAULT NULL,
  `accion` VARCHAR(255) NOT NULL,
  `entidad` VARCHAR(255) NOT NULL,
  `entidad_id` VARCHAR(64) NULL DEFAULT NULL,
  `detalle` TEXT NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_auditorias` (
  `id` VARCHAR(64) NOT NULL,
  `ubicacion_id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `fecha_inicio` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `fecha_cierre` DATETIME(3) NULL DEFAULT NULL,
  `realizada_por` VARCHAR(255) NULL DEFAULT NULL,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'en_conteo',
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `modalidad` VARCHAR(40) NOT NULL DEFAULT 'interna',
  `auditor_nombre` VARCHAR(255) NULL DEFAULT NULL,
  `auditor_correo` VARCHAR(255) NULL DEFAULT NULL,
  `fecha_programada` DATE NULL DEFAULT NULL,
  `alcance` TEXT NULL DEFAULT NULL,
  `sorpresa` TINYINT(1) NOT NULL DEFAULT 0,
  `fecha_envio` DATETIME(3) NULL DEFAULT NULL,
  `verificada_por` VARCHAR(255) NULL DEFAULT NULL,
  `token` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `inv_auditorias_token_uq` (`token`),
  KEY `inv_auditorias_ubicacion_idx` (`ubicacion_id`, `estado`),
  CONSTRAINT `inv_auditorias_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_auditorias_estado_check` CHECK ((estado IN ('en_proceso', 'en_conteo', 'por_verificar', 'completada'))),
  CONSTRAINT `inv_auditorias_modalidad_check` CHECK ((modalidad IN ('interna', 'auditor', 'gerente_sucursal'))),
  CONSTRAINT `inv_auditorias_tipo_check` CHECK ((tipo IN ('sistemas', 'mantenimiento', 'ambos')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_familias` (
  `id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `icono` VARCHAR(255) NOT NULL,
  `orden` INT NOT NULL DEFAULT 0,
  `depreciacion_inicial_pct` DECIMAL(8,4) NOT NULL DEFAULT 0.15,
  `vida_util_meses` INT NOT NULL DEFAULT 48,
  `valor_residual_pct` DECIMAL(8,4) NOT NULL DEFAULT 0.10,
  `modo_inventario` VARCHAR(40) NOT NULL DEFAULT 'cantidad',
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_familias_modo_inventario_check` CHECK ((modo_inventario IN ('serializado', 'cantidad'))),
  CONSTRAINT `inv_familias_tipo_check` CHECK ((tipo IN ('sistemas', 'mantenimiento')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_equipos` (
  `id` VARCHAR(64) NOT NULL,
  `familia_id` VARCHAR(64) NOT NULL,
  `modelo` VARCHAR(255) NULL DEFAULT NULL,
  `numero_serie` VARCHAR(190) NULL DEFAULT NULL,
  `foto_url` TEXT NULL DEFAULT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `area_departamento` VARCHAR(255) NULL DEFAULT NULL,
  `usuario_asignado` VARCHAR(255) NULL DEFAULT NULL,
  `puesto` VARCHAR(255) NULL DEFAULT NULL,
  `fecha_asignacion` DATE NULL DEFAULT NULL,
  `proveedor` VARCHAR(255) NULL DEFAULT NULL,
  `fecha_compra` DATE NULL DEFAULT NULL,
  `numero_factura` VARCHAR(255) NULL DEFAULT NULL,
  `costo_total` DECIMAL(16,2) NOT NULL DEFAULT 0,
  `factura_url` TEXT NULL DEFAULT NULL,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'disponible',
  `qr_code` VARCHAR(255) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `marca` VARCHAR(255) NULL DEFAULT NULL,
  `garantia_meses` INT NULL DEFAULT NULL,
  `responsiva_url` TEXT NULL DEFAULT NULL,
  `compra_ref` VARCHAR(190) NULL DEFAULT NULL,
  `numero_serie_uq` VARCHAR(190) GENERATED ALWAYS AS (CASE WHEN `numero_serie` IS NOT NULL AND TRIM(`numero_serie`) <> '' AND UPPER(TRIM(`numero_serie`)) NOT LIKE 'PENDIENTE-%' THEN LOWER(TRIM(`numero_serie`)) ELSE NULL END) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `inv_equipos_compra_ref_uq` (`compra_ref`),
  UNIQUE KEY `inv_equipos_numero_serie_uq` (`numero_serie_uq`),
  CONSTRAINT `inv_equipos_familia_id_fkey` FOREIGN KEY (`familia_id`) REFERENCES `inv_familias` (`id`),
  CONSTRAINT `inv_equipos_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_equipos_estado_check` CHECK ((estado IN ('disponible', 'asignado', 'danado', 'en_reparacion', 'baja')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_materiales` (
  `id` VARCHAR(64) NOT NULL,
  `familia_id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `unidad_medida` VARCHAR(255) NOT NULL DEFAULT 'pieza',
  `cantidad_actual` DECIMAL(16,4) NOT NULL DEFAULT 0,
  `minimo` DECIMAL(16,4) NOT NULL DEFAULT 0,
  `maximo` DECIMAL(16,4) NULL DEFAULT NULL,
  `costo_unitario` DECIMAL(16,4) NOT NULL DEFAULT 0,
  `ultimo_costo` DECIMAL(16,4) NULL DEFAULT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `marca` VARCHAR(255) NULL DEFAULT NULL,
  `garantia_meses` INT NULL DEFAULT NULL,
  `descripcion` TEXT NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_materiales_familia_id_fkey` FOREIGN KEY (`familia_id`) REFERENCES `inv_familias` (`id`),
  CONSTRAINT `inv_materiales_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_auditoria_items` (
  `id` VARCHAR(64) NOT NULL,
  `auditoria_id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `equipo_id` VARCHAR(64) NULL DEFAULT NULL,
  `material_id` VARCHAR(64) NULL DEFAULT NULL,
  `encontrado` TINYINT(1) NULL DEFAULT NULL,
  `condicion` VARCHAR(40) NULL DEFAULT NULL,
  `cantidad_esperada` DECIMAL(16,4) NULL DEFAULT NULL,
  `cantidad_contada` DECIMAL(16,4) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `verificado_por` VARCHAR(255) NULL DEFAULT NULL,
  `fecha_verificado` DATETIME(3) NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `foto_url` TEXT NULL DEFAULT NULL,
  `reconteo` TINYINT(1) NOT NULL DEFAULT 0,
  `nota_reconteo` TEXT NULL DEFAULT NULL,
  `resolucion` TEXT NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `inv_auditoria_items_auditoria_idx` (`auditoria_id`),
  CONSTRAINT `inv_auditoria_items_auditoria_id_fkey` FOREIGN KEY (`auditoria_id`) REFERENCES `inv_auditorias` (`id`),
  CONSTRAINT `inv_auditoria_items_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`),
  CONSTRAINT `inv_auditoria_items_material_id_fkey` FOREIGN KEY (`material_id`) REFERENCES `inv_materiales` (`id`),
  CONSTRAINT `inv_auditoria_items_condicion_check` CHECK ((condicion IN ('bien', 'danado', 'perdido'))),
  CONSTRAINT `inv_auditoria_items_tipo_check` CHECK ((tipo IN ('equipo', 'material')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_bitacora` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `usuario_id` CHAR(36) NULL DEFAULT NULL,
  `usuario_nombre` VARCHAR(255) NULL DEFAULT NULL,
  `tabla` VARCHAR(255) NOT NULL,
  `registro_id` VARCHAR(64) NULL DEFAULT NULL,
  `accion` VARCHAR(255) NOT NULL,
  `antes` JSON NULL DEFAULT NULL,
  `despues` JSON NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `inv_bitacora_fecha_idx` (`fecha` DESC),
  KEY `inv_bitacora_intento_borrado_idx` (`accion`, `fecha`),
  KEY `inv_bitacora_tabla_registro_idx` (`tabla`, `registro_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_cargos_perdida` (
  `id` VARCHAR(64) NOT NULL,
  `equipo_id` VARCHAR(64) NULL DEFAULT NULL,
  `usuario_afectado` VARCHAR(255) NULL DEFAULT NULL,
  `valor_calculado` DECIMAL(16,2) NOT NULL,
  `valor_cobrado` DECIMAL(16,2) NOT NULL,
  `motivo` TEXT NULL DEFAULT NULL,
  `autorizado_por` VARCHAR(255) NULL DEFAULT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `notas` TEXT NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_cargos_perdida_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_equipos_movimientos` (
  `id` VARCHAR(64) NOT NULL,
  `equipo_id` VARCHAR(64) NOT NULL,
  `fecha` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `tipo` VARCHAR(40) NOT NULL,
  `ubicacion_anterior_id` VARCHAR(64) NULL DEFAULT NULL,
  `ubicacion_nueva_id` VARCHAR(64) NULL DEFAULT NULL,
  `usuario_anterior` VARCHAR(255) NULL DEFAULT NULL,
  `usuario_nuevo` VARCHAR(255) NULL DEFAULT NULL,
  `estado_anterior` VARCHAR(255) NULL DEFAULT NULL,
  `estado_nuevo` VARCHAR(255) NULL DEFAULT NULL,
  `motivo` TEXT NULL DEFAULT NULL,
  `registrado_por` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_equipos_movimientos_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`),
  CONSTRAINT `inv_equipos_movimientos_ubicacion_anterior_id_fkey` FOREIGN KEY (`ubicacion_anterior_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_equipos_movimientos_ubicacion_nueva_id_fkey` FOREIGN KEY (`ubicacion_nueva_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_equipos_movimientos_tipo_check` CHECK ((tipo IN ('asignacion', 'reasignacion', 'cambio_estado', 'baja')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_mantenimientos_programados` (
  `id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `equipo_id` VARCHAR(64) NULL DEFAULT NULL,
  `frecuencia_meses` INT NOT NULL,
  `proxima_fecha` DATE NOT NULL,
  `responsable` VARCHAR(255) NULL DEFAULT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_mantenimientos_programados_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`),
  CONSTRAINT `inv_mantenimientos_programados_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_mantenimientos_historial` (
  `id` VARCHAR(64) NOT NULL,
  `programado_id` VARCHAR(64) NULL DEFAULT NULL,
  `fecha_realizado` DATE NOT NULL,
  `realizado_por` VARCHAR(255) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_mantenimientos_historial_programado_id_fkey` FOREIGN KEY (`programado_id`) REFERENCES `inv_mantenimientos_programados` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_proveedores` (
  `id` VARCHAR(64) NOT NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `contacto` VARCHAR(255) NULL DEFAULT NULL,
  `telefono` VARCHAR(255) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_materiales_entradas` (
  `id` VARCHAR(64) NOT NULL,
  `material_id` VARCHAR(64) NOT NULL,
  `fecha` DATE NOT NULL DEFAULT (CURDATE()),
  `cantidad` DECIMAL(16,4) NOT NULL,
  `costo_unitario` DECIMAL(16,4) NULL DEFAULT NULL,
  `proveedor` VARCHAR(255) NULL DEFAULT NULL,
  `factura_url` TEXT NULL DEFAULT NULL,
  `quien_recibio` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `proveedor_id` VARCHAR(64) NULL DEFAULT NULL,
  `compra_ref` VARCHAR(190) NULL DEFAULT NULL,
  `numero_factura` VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `inv_materiales_entradas_compra_ref_uq` (`compra_ref`),
  CONSTRAINT `inv_materiales_entradas_material_id_fkey` FOREIGN KEY (`material_id`) REFERENCES `inv_materiales` (`id`),
  CONSTRAINT `inv_materiales_entradas_proveedor_id_fkey` FOREIGN KEY (`proveedor_id`) REFERENCES `inv_proveedores` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_materiales_salidas` (
  `id` VARCHAR(64) NOT NULL,
  `material_id` VARCHAR(64) NOT NULL,
  `fecha` DATE NOT NULL DEFAULT (CURDATE()),
  `cantidad` DECIMAL(16,4) NOT NULL,
  `motivo` TEXT NULL DEFAULT NULL,
  `ubicacion_destino_id` VARCHAR(64) NULL DEFAULT NULL,
  `quien_solicito` VARCHAR(255) NULL DEFAULT NULL,
  `quien_entrego` VARCHAR(255) NULL DEFAULT NULL,
  `responsable` VARCHAR(255) NULL DEFAULT NULL,
  `evidencia_url` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `tipo` VARCHAR(40) NOT NULL DEFAULT 'consumo',
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_materiales_salidas_material_id_fkey` FOREIGN KEY (`material_id`) REFERENCES `inv_materiales` (`id`),
  CONSTRAINT `inv_materiales_salidas_ubicacion_destino_id_fkey` FOREIGN KEY (`ubicacion_destino_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_materiales_salidas_tipo_check` CHECK ((tipo IN ('consumo', 'traslado')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_responsivas` (
  `id` VARCHAR(64) NOT NULL,
  `equipo_id` VARCHAR(64) NOT NULL,
  `folio` VARCHAR(64) NOT NULL,
  `fecha` DATE NOT NULL DEFAULT (CURDATE()),
  `tipo` VARCHAR(40) NOT NULL DEFAULT 'entrega',
  `responsable` VARCHAR(255) NULL DEFAULT NULL,
  `puesto` VARCHAR(255) NULL DEFAULT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `entregado_por` VARCHAR(255) NULL DEFAULT NULL,
  `autorizado_por` VARCHAR(255) NULL DEFAULT NULL,
  `estado_equipo` VARCHAR(40) NULL DEFAULT NULL,
  `foto_url` TEXT NULL DEFAULT NULL,
  `documento_url` TEXT NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `inv_responsivas_equipo_idx` (`equipo_id`, `fecha` DESC),
  CONSTRAINT `inv_responsivas_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`),
  CONSTRAINT `inv_responsivas_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_responsivas_estado_equipo_check` CHECK ((estado_equipo IN ('disponible', 'asignado', 'danado', 'en_reparacion', 'baja'))),
  CONSTRAINT `inv_responsivas_tipo_check` CHECK ((tipo IN ('entrega', 'devolucion')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `profiles` (
  `id` CHAR(36) NOT NULL,
  `username` VARCHAR(64) NOT NULL,
  `display_name` VARCHAR(255) NOT NULL,
  `role` VARCHAR(32) NOT NULL DEFAULT 'solicitante',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `participante_id` VARCHAR(64) NULL DEFAULT NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `password_hash` VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  `token_valido_desde` DATETIME(3) NULL DEFAULT NULL,
  `ultimo_login_at` DATETIME(3) NULL DEFAULT NULL,
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `profiles_username_key` (`username`),
  KEY `profiles_activo_idx` (`activo`),
  CONSTRAINT `profiles_participante_id_fkey` FOREIGN KEY (`participante_id`) REFERENCES `cmp_participantes` (`id`),
  CONSTRAINT `profiles_role_check` CHECK (`role` IN ('admin', 'capturista', 'solicitante', 'adquisiciones', 'mantenimiento', 'finanzas', 'tesoreria', 'talento'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_solicitudes` (
  `id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(40) NOT NULL,
  `subtipo` VARCHAR(40) NOT NULL,
  `familia_id` VARCHAR(64) NULL DEFAULT NULL,
  `ubicacion_id` VARCHAR(64) NULL DEFAULT NULL,
  `solicitante_nombre` VARCHAR(255) NOT NULL,
  `creado_por` CHAR(36) NULL DEFAULT NULL,
  `descripcion` TEXT NOT NULL,
  `cantidad` DECIMAL(16,4) NOT NULL DEFAULT 1,
  `estado` VARCHAR(40) NOT NULL DEFAULT 'pendiente',
  `equipo_id` VARCHAR(64) NULL DEFAULT NULL,
  `material_id` VARCHAR(64) NULL DEFAULT NULL,
  `fecha_solicitud` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `fecha_estimada` DATE NULL DEFAULT NULL,
  `fecha_cierre` DATETIME(3) NULL DEFAULT NULL,
  `atendido_por` VARCHAR(255) NULL DEFAULT NULL,
  `notas` TEXT NULL DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_solicitudes_creado_por_fkey` FOREIGN KEY (`creado_por`) REFERENCES `profiles` (`id`),
  CONSTRAINT `inv_solicitudes_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`),
  CONSTRAINT `inv_solicitudes_familia_id_fkey` FOREIGN KEY (`familia_id`) REFERENCES `inv_familias` (`id`),
  CONSTRAINT `inv_solicitudes_material_id_fkey` FOREIGN KEY (`material_id`) REFERENCES `inv_materiales` (`id`),
  CONSTRAINT `inv_solicitudes_ubicacion_id_fkey` FOREIGN KEY (`ubicacion_id`) REFERENCES `inv_ubicaciones` (`id`),
  CONSTRAINT `inv_solicitudes_estado_check` CHECK ((estado IN ('pendiente', 'asignado', 'pendiente_compra', 'completada', 'cancelada'))),
  CONSTRAINT `inv_solicitudes_subtipo_check` CHECK ((subtipo IN ('equipo_nuevo', 'reparacion', 'material'))),
  CONSTRAINT `inv_solicitudes_tipo_check` CHECK ((tipo IN ('sistemas', 'mantenimiento')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inv_valuacion_snapshots` (
  `id` VARCHAR(64) NOT NULL,
  `label` VARCHAR(255) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `tipo` VARCHAR(40) NOT NULL,
  `valor_total` DECIMAL(16,2) NOT NULL,
  `detalle_json` JSON NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `inv_valuacion_snapshots_tipo_check` CHECK ((tipo IN ('sistemas', 'mantenimiento', 'total')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ======================================================================================================================
-- Migración m002_auth_y_soporte.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m003_semillas.sql
-- ======================================================================================================================
-- m003: datos semilla (ubicaciones, familias, categorías, catálogo de productos, configuración de compras...).
-- Semillas iniciales (portadas del estado final de Postgres). Idempotente (ON DUPLICATE KEY UPDATE pk = pk).

-- inv_ubicaciones: 29 filas
INSERT INTO `inv_ubicaciones` (`id`, `nombre`, `tipo`, `activo`, `lat`, `lng`) VALUES
('of-medios-digitales', 'Medios digitales', 'oficina', 1, NULL, NULL),
('of-talento', 'Talento', 'oficina', 1, NULL, NULL),
('of-compras', 'Compras', 'oficina', 1, NULL, NULL),
('of-ecommerce', 'E-commerce', 'oficina', 1, NULL, NULL),
('of-imagen-marca', 'Imagen y Marca', 'oficina', 1, NULL, NULL),
('of-desarrollo-ti', 'Desarrollo TI', 'oficina', 1, NULL, NULL),
('of-soporte-infraestructura', 'Soporte e infraestructura de redes', 'oficina', 1, NULL, NULL),
('of-operaciones-oficina', 'Operaciones oficina', 'oficina', 1, NULL, NULL),
('of-dga', 'Dirección General Adjunta', 'oficina', 1, NULL, NULL),
('of-ceos', 'CEOs', 'oficina', 1, NULL, NULL),
('of-mantenimiento', 'Mantenimiento', 'oficina', 1, NULL, NULL),
('of-adquisiciones', 'Adquisiciones (stock maestro)', 'oficina', 1, NULL, NULL),
('suc-apartado-1', 'Apartado 1', 'sucursal', 1, 19.4382, -99.1298),
('suc-apartado-2', 'Apartado 2', 'sucursal', 1, 19.4379, -99.1301),
('suc-bolivia', 'Bolivia', 'sucursal', 1, 19.4379, -99.1325),
('suc-brasil-1', 'Brasil 1', 'sucursal', 1, 19.4394, -99.1330),
('suc-brasil-3', 'Brasil 3', 'sucursal', 1, 19.4389, -99.1332),
('suc-corregidora', 'Corregidora', 'sucursal', 1, 19.4318, -99.1288),
('suc-correo-mayor-1', 'Correo Mayor 1', 'sucursal', 1, 19.4335, -99.1297),
('suc-correo-mayor-2', 'Correo Mayor 2', 'sucursal', 1, 19.4328, -99.1296),
('suc-ramon-corona-1', 'Ramón Corona 1', 'sucursal', 1, 19.4260, -99.1306),
('suc-ramon-corona-2', 'Ramón Corona 2', 'sucursal', 1, 19.4257, -99.1308),
('suc-san-pablo-1', 'San Pablo 1', 'sucursal', 1, 19.4266, -99.1281),
('suc-san-pablo-2', 'San Pablo 2', 'sucursal', 1, 19.4263, -99.1277),
('cedis-sp-piso-1', 'Cedis San Pablo piso 1', 'cedis', 1, 19.4264, -99.1272),
('cedis-sp-piso-2', 'Cedis San Pablo piso 2', 'cedis', 1, 19.4264, -99.1272),
('cedis-sp-piso-3', 'Cedis San Pablo piso 3', 'cedis', 1, 19.4264, -99.1272),
('cedis-sp-piso-4', 'Cedis San Pablo piso 4', 'cedis', 1, 19.4264, -99.1272),
('cedis-texcoco', 'Cedis Texcoco', 'cedis', 1, 19.5160, -98.8830)
ON DUPLICATE KEY UPDATE `id` = `id`;

-- cmp_categorias: 8 filas
INSERT INTO `cmp_categorias` (`id`, `nombre`, `destino_inventario`, `orden`, `activo`) VALUES
('cat-papeleria', 'PAPELERÍA', 'ninguno', 1, 1),
('cat-tecnologia', 'TECNOLOGÍA', 'ti', 2, 1),
('cat-limpieza', 'LIMPIEZA', 'ninguno', 3, 1),
('cat-herramienta', 'HERRAMIENTA', 'mantenimiento', 4, 1),
('cat-mobiliario', 'MOBILIARIO Y EQUIPO', 'mantenimiento', 5, 1),
('cat-empaque', 'EMPAQUE Y EMBALAJE', 'ninguno', 6, 1),
('cat-consumibles', 'CONSUMIBLES DE OPERACIÓN', 'ninguno', 7, 1),
('cat-ferreteria', 'FERRETERÍA Y PLOMERÍA', 'mantenimiento', 8, 1)
ON DUPLICATE KEY UPDATE `id` = `id`;

-- cmp_catalogo: 118 filas
INSERT INTO `cmp_catalogo` (`id`, `categoria_id`, `producto`, `unidad`, `proveedor_sugerido`, `costo_referencia`, `activo`) VALUES
('prod-001', 'cat-papeleria', 'Caja cubrehojas', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-002', 'cat-papeleria', 'Caja hojas blancas', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-003', 'cat-papeleria', 'Carpetas gruesas', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-004', 'cat-papeleria', 'Hoja verde Limón', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-005', 'cat-papeleria', 'Lapices', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-006', 'cat-papeleria', 'Libreta cuadro chico', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-007', 'cat-papeleria', 'Marcador fosforescente', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-008', 'cat-papeleria', 'Plumones', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-009', 'cat-tecnologia', 'Celular', 'pieza', NULL, NULL, 1),
('prod-010', 'cat-tecnologia', 'Celulares motog 35', 'pieza', 'Telefonía celular', NULL, 1),
('prod-011', 'cat-tecnologia', 'Tambores', 'pieza', 'Xpresstoner', NULL, 1),
('prod-012', 'cat-tecnologia', 'Toner', 'pieza', 'Xpresstoner', NULL, 1),
('prod-013', 'cat-limpieza', 'Aromatizante en Aerosol', 'pieza', NULL, NULL, 1),
('prod-014', 'cat-limpieza', 'Atomizadores', 'pieza', NULL, NULL, 1),
('prod-015', 'cat-limpieza', 'Bote de Basura', 'pieza', NULL, NULL, 1),
('prod-016', 'cat-limpieza', 'Concentrado de fabuloso', 'pieza', NULL, NULL, 1),
('prod-017', 'cat-limpieza', 'Galones de 20L', 'pieza', NULL, NULL, 1),
('prod-018', 'cat-limpieza', 'Glade plug', 'pieza', NULL, NULL, 1),
('prod-019', 'cat-limpieza', 'Recogedor de metal', 'pieza', NULL, NULL, 1),
('prod-020', 'cat-limpieza', 'Trapeador de microfibra', 'pieza', NULL, NULL, 1),
('prod-021', 'cat-limpieza', 'Trapo de microfibra', 'pieza', NULL, NULL, 1),
('prod-022', 'cat-herramienta', 'Disco de lija con perforación', 'pieza', 'Truper', NULL, 1),
('prod-023', 'cat-herramienta', 'Escaleras', 'pieza', 'Truper', NULL, 1),
('prod-024', 'cat-herramienta', 'Flexómetro', 'pieza', 'Truper', NULL, 1),
('prod-025', 'cat-herramienta', 'Navaja abatible 6´', 'pieza', 'Truper', NULL, 1),
('prod-026', 'cat-herramienta', 'Puntas de atornillador', 'pieza', 'Casa Marcus', NULL, 1),
('prod-027', 'cat-mobiliario', 'Lona para montacargas', 'pieza', 'Plásticos Milenium', NULL, 1),
('prod-028', 'cat-mobiliario', 'Mesas', 'pieza', 'Uline', NULL, 1),
('prod-029', 'cat-mobiliario', 'Sillas', 'pieza', 'Uline', NULL, 1),
('prod-030', 'cat-mobiliario', 'Sillas con colchón', 'pieza', 'Office depot', NULL, 1),
('prod-031', 'cat-mobiliario', 'Sillas de oficina', 'pieza', NULL, NULL, 1),
('prod-032', 'cat-empaque', 'Bolsa brisada 40x60', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-033', 'cat-empaque', 'Bolsa brisada 50x70', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-034', 'cat-empaque', 'Bolsa Brisada 60/90', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-035', 'cat-empaque', 'Bolsa brisada 60x90', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-036', 'cat-empaque', 'Camiseta #6', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-037', 'cat-empaque', 'Camiseta #7', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-038', 'cat-empaque', 'Cinta "fragil"', 'pieza', 'Ever Tape', NULL, 1),
('prod-039', 'cat-empaque', 'Cinta de empaque fragil', 'pieza', NULL, NULL, 1),
('prod-040', 'cat-empaque', 'Papel burbuja', 'pieza', 'Papeleria marchand', NULL, 1)
ON DUPLICATE KEY UPDATE `id` = `id`;
INSERT INTO `cmp_catalogo` (`id`, `categoria_id`, `producto`, `unidad`, `proveedor_sugerido`, `costo_referencia`, `activo`) VALUES
('prod-041', 'cat-empaque', 'Papel Craft', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-042', 'cat-empaque', 'Playo', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-043', 'cat-empaque', 'Rafia', 'pieza', 'Bolsas Roldan Reyes', NULL, 1),
('prod-044', 'cat-consumibles', 'Aditivos para el tráiler', 'pieza', NULL, NULL, 1),
('prod-045', 'cat-consumibles', 'Cinta antiderrapante', 'pieza', 'Truper', NULL, 1),
('prod-046', 'cat-consumibles', 'Cinta doble cara con esponja', 'pieza', 'Marchand papelería', NULL, 1),
('prod-047', 'cat-consumibles', 'Etiqueta termica Chica', 'pieza', 'Toner Ale Technology', NULL, 1),
('prod-048', 'cat-consumibles', 'Etiqueta térmica Grande', 'pieza', 'Toner Ale Technology', NULL, 1),
('prod-049', 'cat-consumibles', 'Ganchos', 'pieza', 'Sandy El monedero', NULL, 1),
('prod-050', 'cat-consumibles', 'Masking', 'pieza', 'Papeleria marchand', NULL, 1),
('prod-051', 'cat-consumibles', 'Rollo para miniprinter', 'pieza', 'Toner Ale Technology', NULL, 1),
('prod-052', 'cat-ferreteria', '"T" de 4 pulgadas', 'pieza', NULL, NULL, 1),
('prod-053', 'cat-ferreteria', 'Cable 4 awg condulac', 'pieza', 'Demiluz', NULL, 1),
('prod-054', 'cat-ferreteria', 'Chapas', 'pieza', 'El gran tlapalero', NULL, 1),
('prod-055', 'cat-ferreteria', 'Codos de 4 pulgadas', 'pieza', NULL, NULL, 1),
('prod-056', 'cat-ferreteria', 'Comex 100 total', 'pieza', 'Comex', NULL, 1),
('prod-057', 'cat-ferreteria', 'Conector de 1/2 pdg', 'pieza', 'Demiluz', NULL, 1),
('prod-058', 'cat-ferreteria', 'Coples de 4 pulgadas', 'pieza', NULL, NULL, 1),
('prod-059', 'cat-ferreteria', 'Herraje para baño', 'pieza', 'Casa cravioto', NULL, 1),
('prod-060', 'cat-ferreteria', 'Multiconectores', 'pieza', 'Steren', NULL, 1),
('prod-061', 'cat-ferreteria', 'Pegamento grande para PVC', 'pieza', NULL, NULL, 1),
('prod-062', 'cat-ferreteria', 'Pijas', 'pieza', 'Jireh Tornillos', NULL, 1),
('prod-063', 'cat-ferreteria', 'Polyform Solvente', 'pieza', 'Comex', NULL, 1),
('prod-064', 'cat-ferreteria', 'Reductor de 8 pulgadas a 4', 'pieza', NULL, NULL, 1),
('prod-065', 'cat-ferreteria', 'Rollos de cable duplex calibre 16', 'pieza', 'Electrica el 45', NULL, 1),
('prod-066', 'cat-ferreteria', 'Rondana Especial', 'pieza', 'Tornillos Jesus Mária del Centro', NULL, 1),
('prod-067', 'cat-ferreteria', 'Rondana plana Galvanisa', 'pieza', 'Tornillos Jesus Mária del Centro', NULL, 1),
('prod-068', 'cat-ferreteria', 'Tapa de Baño', 'pieza', 'Casa craviotto', NULL, 1),
('prod-069', 'cat-ferreteria', 'Thinner', 'pieza', 'Comex', NULL, 1),
('prod-070', 'cat-ferreteria', 'Tornillo', 'pieza', 'Tornillos Jesus Mária del Centro', NULL, 1),
('prod-071', 'cat-ferreteria', 'Tubos de 4 pulgadas', 'pieza', NULL, NULL, 1),
('prod-072', 'cat-empaque', 'PLAYO (Kg)', 'pieza', NULL, NULL, 1),
('prod-073', 'cat-ferreteria', 'Gabinete de Luz', 'pieza', NULL, NULL, 1),
('prod-074', 'cat-tecnologia', 'Cargador para telefono', 'pieza', NULL, NULL, 1),
('prod-075', 'cat-papeleria', 'Dedales', 'pieza', NULL, NULL, 1),
('prod-076', 'cat-herramienta', 'Botas', 'pieza', NULL, NULL, 1),
('prod-077', 'cat-mobiliario', 'Maquina de Nieve', 'pieza', NULL, NULL, 1),
('prod-078', 'cat-consumibles', 'Pilas', 'pieza', NULL, NULL, 1),
('prod-079', 'cat-tecnologia', 'Monitor', 'pieza', NULL, NULL, 1),
('prod-080', 'cat-tecnologia', 'Soporte de pantalla', 'pieza', NULL, NULL, 1)
ON DUPLICATE KEY UPDATE `id` = `id`;
INSERT INTO `cmp_catalogo` (`id`, `categoria_id`, `producto`, `unidad`, `proveedor_sugerido`, `costo_referencia`, `activo`) VALUES
('prod-081', 'cat-tecnologia', 'Adaptadores', 'pieza', NULL, NULL, 1),
('prod-082', 'cat-tecnologia', 'Bluetho', 'pieza', NULL, NULL, 1),
('prod-083', 'cat-consumibles', 'Velcro', 'pieza', NULL, NULL, 1),
('prod-084', 'cat-tecnologia', 'Switch', 'pieza', NULL, NULL, 1),
('prod-085', 'cat-mobiliario', 'Sillas Periqueras', 'pieza', NULL, NULL, 1),
('prod-086', 'cat-consumibles', 'Gift card', 'pieza', NULL, NULL, 1),
('prod-087', 'cat-consumibles', 'Liquido para maquinas de nieve', 'pieza', NULL, NULL, 1),
('prod-088', 'cat-ferreteria', 'Tubo de acrílico', 'pieza', NULL, NULL, 1),
('prod-089', 'cat-mobiliario', 'Silla plegable', 'pieza', NULL, NULL, 1),
('prod-090', 'cat-ferreteria', 'Vidrio', 'pieza', NULL, NULL, 1),
('prod-091', 'cat-ferreteria', 'Candado', 'pieza', NULL, NULL, 1),
('prod-092', 'cat-ferreteria', 'Lamparas', 'pieza', NULL, NULL, 1),
('prod-093', 'cat-tecnologia', 'Juego de teclado y mouse', 'pieza', NULL, NULL, 1),
('prod-094', 'cat-tecnologia', 'Mouse inhalambrico', 'pieza', NULL, NULL, 1),
('prod-095', 'cat-papeleria', 'Boligrafos', 'pieza', NULL, NULL, 1),
('prod-096', 'cat-papeleria', 'Protector de hojas', 'pieza', NULL, NULL, 1),
('prod-097', 'cat-papeleria', 'Carpeta', 'pieza', NULL, NULL, 1),
('prod-098', 'cat-papeleria', 'Fotobond', 'pieza', NULL, NULL, 1),
('prod-099', 'cat-papeleria', 'Marcatexto', 'pieza', NULL, NULL, 1),
('prod-100', 'cat-papeleria', 'Engrapodara', 'pieza', NULL, NULL, 1),
('prod-101', 'cat-papeleria', 'Quita grapas', 'pieza', NULL, NULL, 1),
('prod-102', 'cat-papeleria', 'Cutter', 'pieza', NULL, NULL, 1),
('prod-103', 'cat-tecnologia', 'Tambor', 'pieza', NULL, NULL, 1),
('prod-104', 'cat-papeleria', 'Cajas de pluma', 'pieza', NULL, NULL, 1),
('prod-105', 'cat-papeleria', 'Caja de tachuelas', 'pieza', NULL, NULL, 1),
('prod-106', 'cat-papeleria', 'Paquete de cubre hoja', 'pieza', NULL, NULL, 1),
('prod-107', 'cat-papeleria', 'Paquete de cuter', 'pieza', NULL, NULL, 1),
('prod-108', 'cat-papeleria', 'Caja de carpetas para archivar', 'pieza', NULL, NULL, 1),
('prod-109', 'cat-papeleria', 'Cajas de plumones', 'pieza', NULL, NULL, 1),
('prod-110', 'cat-papeleria', 'Caja de grapas', 'pieza', NULL, NULL, 1),
('prod-111', 'cat-tecnologia', 'Acces point', 'pieza', NULL, NULL, 1),
('prod-112', 'cat-tecnologia', 'Impresora blanco y negro', 'pieza', NULL, NULL, 1),
('prod-113', 'cat-tecnologia', 'Disco purple', 'pieza', NULL, NULL, 1),
('prod-114', 'cat-tecnologia', 'Pc completa', 'pieza', NULL, NULL, 1),
('prod-115', 'cat-tecnologia', 'Kit de teclado y mouse', 'pieza', NULL, NULL, 1),
('prod-116', 'cat-tecnologia', 'Laptop', 'pieza', NULL, NULL, 1),
('prod-117', 'cat-tecnologia', 'Telefono celular', 'pieza', NULL, NULL, 1),
('prod-118', 'cat-tecnologia', 'Internet inalambrico', 'pieza', NULL, NULL, 1)
ON DUPLICATE KEY UPDATE `id` = `id`;

-- cmp_config: 17 filas
INSERT INTO `cmp_config` (`clave`, `valor`, `descripcion`) VALUES
('umbral_cotizacion_simple', '2000', 'EJEMPLO por confirmar con Finanzas. Hasta este monto (MXN) basta 1 cotización; por encima, mínimo "cotizaciones_minimas" o excepción documentada.'),
('cotizaciones_minimas', '3', 'Cotizaciones mínimas cuando el monto rebasa umbral_cotizacion_simple (o excepción documentada: urgencia / proveedor único).'),
('copias_respaldo', '[]', 'Lista de correos que reciben copia de respaldo de los correos (sin ligas de aprobación). Ej.: ["auditoria@empresa.mx"].'),
('tolerancia_diferencia_pct', '0', 'Tolerancia (%) entre el monto real comprado y el autorizado antes de exigir re-aprobación o justificación.'),
('dias_expira_token', '15', 'Vigencia (días) de las ligas de aprobación por correo.'),
('url_base', '""', 'URL pública de la app sin diagonal final (ej. https://inventarios.grupovizcarra.mx). Se usa para las ligas de los correos.'),
('correo_remitente_nombre', '"Compras Grupo Vizcarra"', 'Nombre que ve el destinatario como remitente de los correos de Compras.'),
('correo_responder_a', '""', 'Dirección a la que llegan las respuestas (ej. compras@su-dominio.mx). Vacío = sin Reply-To.'),
('correo_dominios_permitidos', '[]', 'Dominios o correos a los que el emisor SÍ puede enviar (ej. ["su-dominio.mx"]). Vacío = el emisor no envía a nadie (a propósito). Las copias de respaldo siempre se permiten.'),
('correo_max_antiguedad_horas', '72', 'Un correo pendiente más viejo que esto (horas) NO se envía: pasa a error "Vencido".'),
('correo_max_intentos', '5', 'Máximo de intentos de envío por correo antes de dejarlo en error.'),
('correo_limite_diario', '400', 'EJEMPLO. Tope de correos que el emisor puede reclamar por día (zona America/Mexico_City). Debe ser menor que la cuota de Google Workspace / del proveedor.'),
('iva_pct', '16', 'Tasa de IVA (%) para normalizar cotizaciones sin IVA incluido y poder compararlas con las que sí lo traen.'),
('cotizador_pesos', '{"precio":40,"credito":10,"entrega":10,"garantia":15,"respaldo":15,"condiciones":5,"calificacion":5}', 'Pesos (suman 100) del puntaje del cotizador: precio, garantía, entrega, crédito, respaldo de marca, condiciones y calificación del proveedor.'),
('alerta_borrado_ventana_minutos', '5', 'Minutos durante los cuales los intentos de borrado del mismo usuario en la misma tabla se agrupan en UN solo correo de alerta a Dirección (todos quedan en bitácora). 0 = una alerta por transacción.'),
('umbral_direccion', '50000', 'Aviso a Dirección: por encima de este monto (MXN) Dirección recibe un correo informativo (sin botones) cuando la compra se envía a autorización. Dirección NO aprueba: la autoriza Finanzas.'),
('umbral_ceo', '100000', 'EN DESUSO desde 022 (los CEOs ya no participan en la autorización). Se conserva por compatibilidad con el historial; ningún flujo lo usa.')
ON DUPLICATE KEY UPDATE `clave` = `clave`;

-- cmp_emisor_control: 1 filas
INSERT INTO `cmp_emisor_control` (`id`, `fallos_ventana_inicio`, `fallos_n`, `fallos_total`, `ultimo_fallo_at`) VALUES
(1, NULL, 0, 0, NULL)
ON DUPLICATE KEY UPDATE `id` = `id`;

-- inv_familias: 18 filas
INSERT INTO `inv_familias` (`id`, `tipo`, `nombre`, `icono`, `orden`, `depreciacion_inicial_pct`, `vida_util_meses`, `valor_residual_pct`, `modo_inventario`) VALUES
('fam-refaccion', 'mantenimiento', 'Refacción', 'refaccion', 3, 0.15, 48, 0.10, 'cantidad'),
('fam-material', 'mantenimiento', 'Material', 'material', 4, 0.15, 48, 0.10, 'cantidad'),
('fam-consumible', 'mantenimiento', 'Consumible', 'consumible', 5, 0.15, 48, 0.10, 'cantidad'),
('fam-celulares', 'sistemas', 'Celulares', 'celular', 1, 0.20, 36, 0.10, 'serializado'),
('fam-tablets', 'sistemas', 'Tablets', 'tablet', 13, 0.20, 36, 0.10, 'serializado'),
('fam-laptops', 'sistemas', 'Laptops', 'laptop', 3, 0.15, 48, 0.10, 'serializado'),
('fam-pc', 'sistemas', 'PC de escritorio', 'pc', 4, 0.15, 48, 0.10, 'serializado'),
('fam-monitores', 'sistemas', 'Monitores / Pantallas', 'monitor', 5, 0.15, 48, 0.10, 'serializado'),
('fam-impresoras', 'sistemas', 'Impresoras', 'impresora', 6, 0.15, 48, 0.10, 'serializado'),
('fam-impresoras-tickets', 'sistemas', 'Impresoras de tickets', 'impresora-tickets', 7, 0.15, 48, 0.10, 'serializado'),
('fam-radios', 'sistemas', 'Radios', 'radio', 2, 0.15, 60, 0.10, 'serializado'),
('fam-camaras', 'sistemas', 'Cámaras', 'camara', 8, 0.15, 60, 0.10, 'serializado'),
('fam-audifonos', 'sistemas', 'Audífonos', 'audifono', 9, 0.25, 24, 0.10, 'serializado'),
('fam-mouse', 'sistemas', 'Mouse', 'mouse', 10, 0.25, 24, 0.10, 'serializado'),
('fam-teclados', 'sistemas', 'Teclados', 'teclado', 11, 0.25, 24, 0.10, 'serializado'),
('fam-cables', 'sistemas', 'Cables y accesorios', 'cable', 12, 0.25, 24, 0.10, 'serializado'),
('fam-herramienta', 'mantenimiento', 'Herramienta', 'herramienta', 1, 0.10, 60, 0.15, 'serializado'),
('fam-equipo-mtto', 'mantenimiento', 'Equipo', 'equipo', 2, 0.10, 60, 0.15, 'serializado')
ON DUPLICATE KEY UPDATE `id` = `id`;

-- ======================================================================================================================
-- Migración m005_limite_tasa.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m101_inventario_auditoria_foto.sql
-- ======================================================================================================================
-- m101 (B1 Inventario): la evidencia fotográfica de una auditoría se guarda como imagen comprimida en data URL (el conteo público
-- no puede subir a Storage). auditoria_publica_marcar acepta hasta 600,000 caracteres; un TEXT de MySQL solo guarda 65,535 bytes
-- (una foto típica de ~60-100 KB no cabría). MEDIUMTEXT guarda hasta 16 MB. Idempotente (volver a correrlo no cambia nada).
ALTER TABLE `inv_auditoria_items` MODIFY `foto_url` MEDIUMTEXT NULL DEFAULT NULL;

-- ======================================================================================================================
-- Migración m102_texto_largo.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m202_compras_proveedores.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m204_compras_compra_menor.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m205_compras_tres_cotizaciones.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m103_inv_ubicaciones_arbol.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m104_inv_responsable_directorio.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m105_inv_cargos_perdida_cobro.sql
-- ======================================================================================================================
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

-- ======================================================================================================================
-- Migración m106_inv_tipo_articulo.sql
-- ======================================================================================================================
-- m106: «Tipo» de artículo en Mantenimiento (Taladro, Caladora, Escalera, Cable…), un nivel debajo de la familia. Texto libre y opcional
-- (la pantalla sugiere una lista y deduce el tipo del nombre). Va en las dos tablas: herramienta/equipo se llevan por pieza (inv_equipos) y
-- refacción/material/consumible por cantidad (inv_materiales). No es dato de compra: lo pueden poner y corregir quienes operan el inventario.
-- Subconjunto común MySQL 8.0 / MariaDB 10.6. Los ALTER no son re-ejecutables: los controla la tabla `migrations` de Laravel (o el instalador SQL).

ALTER TABLE `inv_equipos` ADD COLUMN `tipo_articulo` VARCHAR(80) NULL DEFAULT NULL;
ALTER TABLE `inv_materiales` ADD COLUMN `tipo_articulo` VARCHAR(80) NULL DEFAULT NULL;

-- ======================================================================================================================
-- Registro de lo aplicado en la tabla `migrations` de Laravel (igual que lo hace php artisan migrate; no duplica)
-- ======================================================================================================================
INSERT INTO `migrations` (`migration`, `batch`)
SELECT `v`.`m`, 1 FROM (SELECT '2026_10_01_000001_m001_esquema' AS `m`
  UNION ALL SELECT '2026_10_01_000002_m002_auth_y_soporte' AS `m`
  UNION ALL SELECT '2026_10_01_000003_m003_semillas' AS `m`
  UNION ALL SELECT '2026_10_01_000005_m005_limite_tasa' AS `m`
  UNION ALL SELECT '2026_10_01_000006_m101_inventario_auditoria_foto' AS `m`
  UNION ALL SELECT '2026_10_01_000007_m102_texto_largo' AS `m`
  UNION ALL SELECT '2026_10_01_000009_m202_compras_proveedores' AS `m`
  UNION ALL SELECT '2026_10_01_000011_m204_compras_compra_menor' AS `m`
  UNION ALL SELECT '2026_10_01_000012_m205_compras_tres_cotizaciones' AS `m`
  UNION ALL SELECT '2026_10_01_000013_m103_inv_ubicaciones_arbol' AS `m`
  UNION ALL SELECT '2026_10_01_000014_m104_inv_responsable_directorio' AS `m`
  UNION ALL SELECT '2026_10_01_000015_m105_inv_cargos_perdida_cobro' AS `m`
  UNION ALL SELECT '2026_10_01_000016_m106_inv_tipo_articulo' AS `m`) AS `v`
WHERE NOT EXISTS (SELECT 1 FROM `migrations` AS `x` WHERE `x`.`migration` = `v`.`m`);

-- ======================================================================================================================
-- FIN PARTE A
-- ======================================================================================================================

-- ======================================================================================================================
-- INICIO PARTE B - TRIGGERS (opcional; ver instrucciones al inicio del archivo)
-- ======================================================================================================================

-- ======================================================================================================================
-- Migración m004_triggers.sql
-- ======================================================================================================================
-- m004_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS (OPCIONAL: la API ya impide todo esto).
--   * trg_bd_<tabla>: BEFORE DELETE en TODAS las tablas de datos -> nada se borra jamás (ni desde phpMyAdmin).
--   * trg_au_<tabla>: BEFORE UPDATE en las tablas append-only (cmp_aprobaciones, cmp_dinero, cmp_historial, inv_bitacora).
-- Antes del SIGNAL cada trigger inserta en inv_intentos_borrado_log (MyISAM, NO transaccional): el SIGNAL revierte los INSERT de
-- InnoDB de la misma sentencia, pero no los de MyISAM, así el intento queda registrado; php artisan dga:intentos-borrado lo pasa a
-- inv_bitacora y avisa a Dirección. TRUNCATE no tiene trigger en MySQL: se cubre usando para la web un usuario de BD sin DROP.
-- Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y avisa (se instalan después con php artisan dga:triggers).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_bd_inv_ubicaciones`$$
CREATE TRIGGER `trg_bd_inv_ubicaciones` BEFORE DELETE ON `inv_ubicaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_ubicaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'tipo', OLD.`tipo`, 'activo', OLD.`activo`, 'lat', OLD.`lat`, 'lng', OLD.`lng`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_participantes`$$
CREATE TRIGGER `trg_bd_cmp_participantes` BEFORE DELETE ON `cmp_participantes` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_participantes', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'correo', OLD.`correo`, 'area', OLD.`area`, 'ubicacion_id', OLD.`ubicacion_id`, 'puesto', OLD.`puesto`, 'roles', OLD.`roles`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'motivo_baja', OLD.`motivo_baja`, 'baja_por', OLD.`baja_por`, 'baja_at', OLD.`baja_at`, 'tope_aprobacion', OLD.`tope_aprobacion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_requisiciones`$$
CREATE TRIGGER `trg_bd_cmp_requisiciones` BEFORE DELETE ON `cmp_requisiciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_requisiciones', CAST(OLD.`folio` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('folio', OLD.`folio`, 'solicitante_id', OLD.`solicitante_id`, 'solicitante_nombre', OLD.`solicitante_nombre`, 'solicitante_correo', OLD.`solicitante_correo`, 'area', OLD.`area`, 'ubicaciones', OLD.`ubicaciones`, 'para_quien', OLD.`para_quien`, 'urgencia', OLD.`urgencia`, 'fecha_requerida', OLD.`fecha_requerida`, 'estado', OLD.`estado`, 'proveedores_sugeridos', OLD.`proveedores_sugeridos`, 'notas', OLD.`notas`, 'monto_autorizado', OLD.`monto_autorizado`, 'proveedor_elegido', OLD.`proveedor_elegido`, 'forma_pago', OLD.`forma_pago`, 'requiere_direccion', OLD.`requiere_direccion`, 'familia_gasto', OLD.`familia_gasto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'receptor_efectivo', OLD.`receptor_efectivo`, 'excepcion_cotizaciones', OLD.`excepcion_cotizaciones`, 'justificacion_diferencia', OLD.`justificacion_diferencia`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'requiere_ceo', OLD.`requiere_ceo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_aprobaciones`$$
CREATE TRIGGER `trg_bd_cmp_aprobaciones` BEFORE DELETE ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_aprobaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'nivel', OLD.`nivel`, 'decision', OLD.`decision`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'aprobador_correo', OLD.`aprobador_correo`, 'via', OLD.`via`, 'comentario', OLD.`comentario`, 'monto', OLD.`monto`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_aprobaciones`$$
CREATE TRIGGER `trg_au_cmp_aprobaciones` BEFORE UPDATE ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_aprobaciones', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'nivel', OLD.`nivel`, 'decision', OLD.`decision`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'aprobador_correo', OLD.`aprobador_correo`, 'via', OLD.`via`, 'comentario', OLD.`comentario`, 'monto', OLD.`monto`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_aprobaciones es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_categorias`$$
CREATE TRIGGER `trg_bd_cmp_categorias` BEFORE DELETE ON `cmp_categorias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_categorias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'destino_inventario', OLD.`destino_inventario`, 'orden', OLD.`orden`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_catalogo`$$
CREATE TRIGGER `trg_bd_cmp_catalogo` BEFORE DELETE ON `cmp_catalogo` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_catalogo', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'categoria_id', OLD.`categoria_id`, 'producto', OLD.`producto`, 'unidad', OLD.`unidad`, 'proveedor_sugerido', OLD.`proveedor_sugerido`, 'costo_referencia', OLD.`costo_referencia`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_partidas`$$
CREATE TRIGGER `trg_bd_cmp_partidas` BEFORE DELETE ON `cmp_partidas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_partidas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'num', OLD.`num`, 'categoria_id', OLD.`categoria_id`, 'producto', OLD.`producto`, 'cantidad', OLD.`cantidad`, 'descripcion', OLD.`descripcion`, 'modelo_marca', OLD.`modelo_marca`, 'comentario', OLD.`comentario`, 'imagen_url', OLD.`imagen_url`, 'distribucion', OLD.`distribucion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_compras`$$
CREATE TRIGGER `trg_bd_cmp_compras` BEFORE DELETE ON `cmp_compras` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_compras', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'partida_id', OLD.`partida_id`, 'cantidad_comprada', OLD.`cantidad_comprada`, 'costo_unitario_real', OLD.`costo_unitario_real`, 'proveedor', OLD.`proveedor`, 'numero_factura', OLD.`numero_factura`, 'ticket_url', OLD.`ticket_url`, 'fecha', OLD.`fecha`, 'registrado_por', OLD.`registrado_por`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_config`$$
CREATE TRIGGER `trg_bd_cmp_config` BEFORE DELETE ON `cmp_config` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_config', CAST(OLD.`clave` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('clave', OLD.`clave`, 'valor', OLD.`valor`, 'descripcion', OLD.`descripcion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_cotizaciones`$$
CREATE TRIGGER `trg_bd_cmp_cotizaciones` BEFORE DELETE ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_cotizaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'proveedor', OLD.`proveedor`, 'contacto', OLD.`contacto`, 'telefono', OLD.`telefono`, 'direccion', OLD.`direccion`, 'tiempo_entrega_dias', OLD.`tiempo_entrega_dias`, 'calidad', OLD.`calidad`, 'condiciones', OLD.`condiciones`, 'archivo_url', OLD.`archivo_url`, 'elegida', OLD.`elegida`, 'justificacion', OLD.`justificacion`, 'registrado_por', OLD.`registrado_por`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'descuento_monto', OLD.`descuento_monto`, 'flete', OLD.`flete`, 'iva_incluido', OLD.`iva_incluido`, 'garantia_meses', OLD.`garantia_meses`, 'garantia_responsable', OLD.`garantia_responsable`, 'dias_credito', OLD.`dias_credito`, 'anticipo_pct', OLD.`anticipo_pct`, 'distribuidor_autorizado', OLD.`distribuidor_autorizado`, 'soporte_tecnico', OLD.`soporte_tecnico`, 'vigencia_hasta', OLD.`vigencia_hasta`, 'acepta_devoluciones', OLD.`acepta_devoluciones`, 'calificacion_proveedor', OLD.`calificacion_proveedor`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_cotizacion_items`$$
CREATE TRIGGER `trg_bd_cmp_cotizacion_items` BEFORE DELETE ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_cotizacion_items', CONCAT_WS(':', OLD.`cotizacion_id`, OLD.`partida_id`), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('cotizacion_id', OLD.`cotizacion_id`, 'partida_id', OLD.`partida_id`, 'precio_unitario', OLD.`precio_unitario`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_dinero`$$
CREATE TRIGGER `trg_bd_cmp_dinero` BEFORE DELETE ON `cmp_dinero` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_dinero', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'monto', OLD.`monto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'familia_gasto', OLD.`familia_gasto`, 'receptor', OLD.`receptor`, 'archivo_url', OLD.`archivo_url`, 'notas', OLD.`notas`, 'registrado_por', OLD.`registrado_por`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_dinero`$$
CREATE TRIGGER `trg_au_cmp_dinero` BEFORE UPDATE ON `cmp_dinero` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_dinero', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'monto', OLD.`monto`, 'folio_caja_chica', OLD.`folio_caja_chica`, 'familia_gasto', OLD.`familia_gasto`, 'receptor', OLD.`receptor`, 'archivo_url', OLD.`archivo_url`, 'notas', OLD.`notas`, 'registrado_por', OLD.`registrado_por`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_dinero es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_emisor_claves`$$
CREATE TRIGGER `trg_bd_cmp_emisor_claves` BEFORE DELETE ON `cmp_emisor_claves` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_emisor_claves', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'descripcion', OLD.`descripcion`, 'activo', OLD.`activo`, 'created_at', OLD.`created_at`, 'rotada_at', OLD.`rotada_at`, 'revocada_at', OLD.`revocada_at`, 'ultimo_uso_at', OLD.`ultimo_uso_at`, 'ventana_inicio', OLD.`ventana_inicio`, 'ventana_n', OLD.`ventana_n`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_emisor_control`$$
CREATE TRIGGER `trg_bd_cmp_emisor_control` BEFORE DELETE ON `cmp_emisor_control` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_emisor_control', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fallos_ventana_inicio', OLD.`fallos_ventana_inicio`, 'fallos_n', OLD.`fallos_n`, 'fallos_total', OLD.`fallos_total`, 'ultimo_fallo_at', OLD.`ultimo_fallo_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_historial`$$
CREATE TRIGGER `trg_bd_cmp_historial` BEFORE DELETE ON `cmp_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_historial', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'de_estado', OLD.`de_estado`, 'a_estado', OLD.`a_estado`, 'usuario', OLD.`usuario`, 'comentario', OLD.`comentario`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_cmp_historial`$$
CREATE TRIGGER `trg_au_cmp_historial` BEFORE UPDATE ON `cmp_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_historial', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'de_estado', OLD.`de_estado`, 'a_estado', OLD.`a_estado`, 'usuario', OLD.`usuario`, 'comentario', OLD.`comentario`, 'fecha', OLD.`fecha`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La tabla cmp_historial es inmutable: solo se agregan registros nuevos (no se modifican ni se borran).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_notificaciones`$$
CREATE TRIGGER `trg_bd_cmp_notificaciones` BEFORE DELETE ON `cmp_notificaciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_notificaciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'para_correo', OLD.`para_correo`, 'para_nombre', OLD.`para_nombre`, 'asunto', OLD.`asunto`, 'cuerpo_html', OLD.`cuerpo_html`, 'tipo', OLD.`tipo`, 'requisicion_id', OLD.`requisicion_id`, 'estado', OLD.`estado`, 'error', OLD.`error`, 'enviado_at', OLD.`enviado_at`, 'created_at', OLD.`created_at`, 'intentos', OLD.`intentos`, 'reclamado_at', OLD.`reclamado_at`, 'emisor', OLD.`emisor`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_recepciones`$$
CREATE TRIGGER `trg_bd_cmp_recepciones` BEFORE DELETE ON `cmp_recepciones` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_recepciones', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'folio', OLD.`folio`, 'partida_id', OLD.`partida_id`, 'destino', OLD.`destino`, 'cantidad', OLD.`cantidad`, 'estado', OLD.`estado`, 'datos', OLD.`datos`, 'confirmado_por', OLD.`confirmado_por`, 'fecha_confirmacion', OLD.`fecha_confirmacion`, 'equipo_ids', OLD.`equipo_ids`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_cmp_tokens`$$
CREATE TRIGGER `trg_bd_cmp_tokens` BEFORE DELETE ON `cmp_tokens` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_tokens', CAST(OLD.`token` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('folio', OLD.`folio`, 'tipo', OLD.`tipo`, 'nivel', OLD.`nivel`, 'aprobador_correo', OLD.`aprobador_correo`, 'aprobador_nombre', OLD.`aprobador_nombre`, 'usado_at', OLD.`usado_at`, 'expira_at', OLD.`expira_at`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditoria`$$
CREATE TRIGGER `trg_bd_inv_auditoria` BEFORE DELETE ON `inv_auditoria` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditoria', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario', OLD.`usuario`, 'accion', OLD.`accion`, 'entidad', OLD.`entidad`, 'entidad_id', OLD.`entidad_id`, 'detalle', OLD.`detalle`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditorias`$$
CREATE TRIGGER `trg_bd_inv_auditorias` BEFORE DELETE ON `inv_auditorias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditorias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'ubicacion_id', OLD.`ubicacion_id`, 'tipo', OLD.`tipo`, 'fecha_inicio', OLD.`fecha_inicio`, 'fecha_cierre', OLD.`fecha_cierre`, 'realizada_por', OLD.`realizada_por`, 'estado', OLD.`estado`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'modalidad', OLD.`modalidad`, 'auditor_nombre', OLD.`auditor_nombre`, 'auditor_correo', OLD.`auditor_correo`, 'fecha_programada', OLD.`fecha_programada`, 'alcance', OLD.`alcance`, 'sorpresa', OLD.`sorpresa`, 'fecha_envio', OLD.`fecha_envio`, 'verificada_por', OLD.`verificada_por`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_familias`$$
CREATE TRIGGER `trg_bd_inv_familias` BEFORE DELETE ON `inv_familias` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_familias', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'tipo', OLD.`tipo`, 'nombre', OLD.`nombre`, 'icono', OLD.`icono`, 'orden', OLD.`orden`, 'depreciacion_inicial_pct', OLD.`depreciacion_inicial_pct`, 'vida_util_meses', OLD.`vida_util_meses`, 'valor_residual_pct', OLD.`valor_residual_pct`, 'modo_inventario', OLD.`modo_inventario`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_equipos`$$
CREATE TRIGGER `trg_bd_inv_equipos` BEFORE DELETE ON `inv_equipos` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_equipos', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'familia_id', OLD.`familia_id`, 'modelo', OLD.`modelo`, 'numero_serie', OLD.`numero_serie`, 'foto_url', OLD.`foto_url`, 'ubicacion_id', OLD.`ubicacion_id`, 'area_departamento', OLD.`area_departamento`, 'usuario_asignado', OLD.`usuario_asignado`, 'puesto', OLD.`puesto`, 'fecha_asignacion', OLD.`fecha_asignacion`, 'proveedor', OLD.`proveedor`, 'fecha_compra', OLD.`fecha_compra`, 'numero_factura', OLD.`numero_factura`, 'costo_total', OLD.`costo_total`, 'factura_url', OLD.`factura_url`, 'estado', OLD.`estado`, 'qr_code', OLD.`qr_code`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'marca', OLD.`marca`, 'garantia_meses', OLD.`garantia_meses`, 'responsiva_url', OLD.`responsiva_url`, 'compra_ref', OLD.`compra_ref`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales`$$
CREATE TRIGGER `trg_bd_inv_materiales` BEFORE DELETE ON `inv_materiales` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'familia_id', OLD.`familia_id`, 'nombre', OLD.`nombre`, 'unidad_medida', OLD.`unidad_medida`, 'cantidad_actual', OLD.`cantidad_actual`, 'minimo', OLD.`minimo`, 'maximo', OLD.`maximo`, 'costo_unitario', OLD.`costo_unitario`, 'ultimo_costo', OLD.`ultimo_costo`, 'ubicacion_id', OLD.`ubicacion_id`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`, 'marca', OLD.`marca`, 'garantia_meses', OLD.`garantia_meses`, 'descripcion', OLD.`descripcion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_auditoria_items`$$
CREATE TRIGGER `trg_bd_inv_auditoria_items` BEFORE DELETE ON `inv_auditoria_items` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_auditoria_items', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'auditoria_id', OLD.`auditoria_id`, 'tipo', OLD.`tipo`, 'equipo_id', OLD.`equipo_id`, 'material_id', OLD.`material_id`, 'encontrado', OLD.`encontrado`, 'condicion', OLD.`condicion`, 'cantidad_esperada', OLD.`cantidad_esperada`, 'cantidad_contada', OLD.`cantidad_contada`, 'notas', OLD.`notas`, 'verificado_por', OLD.`verificado_por`, 'fecha_verificado', OLD.`fecha_verificado`, 'created_at', OLD.`created_at`, 'foto_url', OLD.`foto_url`, 'reconteo', OLD.`reconteo`, 'nota_reconteo', OLD.`nota_reconteo`, 'resolucion', OLD.`resolucion`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_bitacora`$$
CREATE TRIGGER `trg_bd_inv_bitacora` BEFORE DELETE ON `inv_bitacora` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_bitacora', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario_id', OLD.`usuario_id`, 'usuario_nombre', OLD.`usuario_nombre`, 'tabla', OLD.`tabla`, 'registro_id', OLD.`registro_id`, 'accion', OLD.`accion`, 'antes', OLD.`antes`, 'despues', OLD.`despues`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_au_inv_bitacora`$$
CREATE TRIGGER `trg_au_inv_bitacora` BEFORE UPDATE ON `inv_bitacora` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_bitacora', CAST(OLD.`id` AS CHAR), 'UPDATE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'fecha', OLD.`fecha`, 'usuario_id', OLD.`usuario_id`, 'usuario_nombre', OLD.`usuario_nombre`, 'tabla', OLD.`tabla`, 'registro_id', OLD.`registro_id`, 'accion', OLD.`accion`, 'antes', OLD.`antes`, 'despues', OLD.`despues`) AS CHAR));
  SIGNAL SQLSTATE '45002' SET MESSAGE_TEXT = 'La bitácora es de solo escritura: no se puede modificar ni borrar.';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_cargos_perdida`$$
CREATE TRIGGER `trg_bd_inv_cargos_perdida` BEFORE DELETE ON `inv_cargos_perdida` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_cargos_perdida', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'usuario_afectado', OLD.`usuario_afectado`, 'valor_calculado', OLD.`valor_calculado`, 'valor_cobrado', OLD.`valor_cobrado`, 'motivo', OLD.`motivo`, 'autorizado_por', OLD.`autorizado_por`, 'fecha', OLD.`fecha`, 'notas', OLD.`notas`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_equipos_movimientos`$$
CREATE TRIGGER `trg_bd_inv_equipos_movimientos` BEFORE DELETE ON `inv_equipos_movimientos` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_equipos_movimientos', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'fecha', OLD.`fecha`, 'tipo', OLD.`tipo`, 'ubicacion_anterior_id', OLD.`ubicacion_anterior_id`, 'ubicacion_nueva_id', OLD.`ubicacion_nueva_id`, 'usuario_anterior', OLD.`usuario_anterior`, 'usuario_nuevo', OLD.`usuario_nuevo`, 'estado_anterior', OLD.`estado_anterior`, 'estado_nuevo', OLD.`estado_nuevo`, 'motivo', OLD.`motivo`, 'registrado_por', OLD.`registrado_por`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_mantenimientos_programados`$$
CREATE TRIGGER `trg_bd_inv_mantenimientos_programados` BEFORE DELETE ON `inv_mantenimientos_programados` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_mantenimientos_programados', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'ubicacion_id', OLD.`ubicacion_id`, 'equipo_id', OLD.`equipo_id`, 'frecuencia_meses', OLD.`frecuencia_meses`, 'proxima_fecha', OLD.`proxima_fecha`, 'responsable', OLD.`responsable`, 'activo', OLD.`activo`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_mantenimientos_historial`$$
CREATE TRIGGER `trg_bd_inv_mantenimientos_historial` BEFORE DELETE ON `inv_mantenimientos_historial` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_mantenimientos_historial', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'programado_id', OLD.`programado_id`, 'fecha_realizado', OLD.`fecha_realizado`, 'realizado_por', OLD.`realizado_por`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_proveedores`$$
CREATE TRIGGER `trg_bd_inv_proveedores` BEFORE DELETE ON `inv_proveedores` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_proveedores', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre', OLD.`nombre`, 'contacto', OLD.`contacto`, 'telefono', OLD.`telefono`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`, 'activo', OLD.`activo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales_entradas`$$
CREATE TRIGGER `trg_bd_inv_materiales_entradas` BEFORE DELETE ON `inv_materiales_entradas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales_entradas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'material_id', OLD.`material_id`, 'fecha', OLD.`fecha`, 'cantidad', OLD.`cantidad`, 'costo_unitario', OLD.`costo_unitario`, 'proveedor', OLD.`proveedor`, 'factura_url', OLD.`factura_url`, 'quien_recibio', OLD.`quien_recibio`, 'created_at', OLD.`created_at`, 'proveedor_id', OLD.`proveedor_id`, 'compra_ref', OLD.`compra_ref`, 'numero_factura', OLD.`numero_factura`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_materiales_salidas`$$
CREATE TRIGGER `trg_bd_inv_materiales_salidas` BEFORE DELETE ON `inv_materiales_salidas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_materiales_salidas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'material_id', OLD.`material_id`, 'fecha', OLD.`fecha`, 'cantidad', OLD.`cantidad`, 'motivo', OLD.`motivo`, 'ubicacion_destino_id', OLD.`ubicacion_destino_id`, 'quien_solicito', OLD.`quien_solicito`, 'quien_entrego', OLD.`quien_entrego`, 'responsable', OLD.`responsable`, 'evidencia_url', OLD.`evidencia_url`, 'created_at', OLD.`created_at`, 'tipo', OLD.`tipo`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_responsivas`$$
CREATE TRIGGER `trg_bd_inv_responsivas` BEFORE DELETE ON `inv_responsivas` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_responsivas', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'equipo_id', OLD.`equipo_id`, 'folio', OLD.`folio`, 'fecha', OLD.`fecha`, 'tipo', OLD.`tipo`, 'responsable', OLD.`responsable`, 'puesto', OLD.`puesto`, 'ubicacion_id', OLD.`ubicacion_id`, 'entregado_por', OLD.`entregado_por`, 'autorizado_por', OLD.`autorizado_por`, 'estado_equipo', OLD.`estado_equipo`, 'foto_url', OLD.`foto_url`, 'documento_url', OLD.`documento_url`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_profiles`$$
CREATE TRIGGER `trg_bd_profiles` BEFORE DELETE ON `profiles` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'profiles', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'username', OLD.`username`, 'display_name', OLD.`display_name`, 'role', OLD.`role`, 'created_at', OLD.`created_at`, 'participante_id', OLD.`participante_id`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_solicitudes`$$
CREATE TRIGGER `trg_bd_inv_solicitudes` BEFORE DELETE ON `inv_solicitudes` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_solicitudes', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'tipo', OLD.`tipo`, 'subtipo', OLD.`subtipo`, 'familia_id', OLD.`familia_id`, 'ubicacion_id', OLD.`ubicacion_id`, 'solicitante_nombre', OLD.`solicitante_nombre`, 'creado_por', OLD.`creado_por`, 'descripcion', OLD.`descripcion`, 'cantidad', OLD.`cantidad`, 'estado', OLD.`estado`, 'equipo_id', OLD.`equipo_id`, 'material_id', OLD.`material_id`, 'fecha_solicitud', OLD.`fecha_solicitud`, 'fecha_estimada', OLD.`fecha_estimada`, 'fecha_cierre', OLD.`fecha_cierre`, 'atendido_por', OLD.`atendido_por`, 'notas', OLD.`notas`, 'created_at', OLD.`created_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DROP TRIGGER IF EXISTS `trg_bd_inv_valuacion_snapshots`$$
CREATE TRIGGER `trg_bd_inv_valuacion_snapshots` BEFORE DELETE ON `inv_valuacion_snapshots` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'inv_valuacion_snapshots', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'label', OLD.`label`, 'created_at', OLD.`created_at`, 'tipo', OLD.`tipo`, 'valor_total', OLD.`valor_total`, 'detalle_json', OLD.`detalle_json`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DELIMITER ;

-- ======================================================================================================================
-- Migración m201_compras_triggers.sql
-- ======================================================================================================================
-- m201_compras_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS para las reglas de Compras (OPCIONAL: la API ya las aplica
-- con los guards de app/Dga/Domain/Compras/Guards; estos triggers son la segunda barrera si alguien escribe directo en la base).
-- Solo reglas que NO dependen de quién opera ni de cmp_config (esas viven en PHP):
--   * cmp_aprobaciones: solo nivel finanzas, solo en autorización o tras la compra (diferencia), comentario obligatorio al rechazar/ajustar.
--   * cmp_tokens: de una liga solo se puede estampar usado_at, una vez.
--   * cmp_requisiciones: folio, token, solicitante y fecha de creación inmutables; solo transiciones de estado legales.
--   * cmp_partidas, cmp_cotizaciones, cmp_cotizacion_items: solo se tocan mientras la requisición está en «recibida» o «en_cotizacion».
-- Los mensajes (SIGNAL admite 128 caracteres) son los de Postgres cuando caben; la API devuelve siempre el texto completo original.
-- Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y continúa (php artisan dga:triggers los instala después).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_cmp_aprobaciones_bi`$$
CREATE TRIGGER `trg_cmp_aprobaciones_bi` BEFORE INSERT ON `cmp_aprobaciones` FOR EACH ROW
BEGIN
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Requisición no encontrada.';
  END IF;
  IF v_estado NOT IN ('en_autorizacion', 'comprada') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se registran aprobaciones en autorización o para autorizar una diferencia tras la compra.';
  END IF;
  IF NEW.`nivel` <> 'finanzas' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo Finanzas decide: Dirección recibe un aviso informativo y los CEOs ya no participan en la autorización.';
  END IF;
  IF NEW.`decision` IN ('rechazada', 'ajuste') AND TRIM(COALESCE(NEW.`comentario`, '')) = '' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El comentario es obligatorio al rechazar o pedir ajuste.';
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_tokens_bu`$$
CREATE TRIGGER `trg_cmp_tokens_bu` BEFORE UPDATE ON `cmp_tokens` FOR EACH ROW
BEGIN
  IF OLD.`usado_at` IS NOT NULL
     OR NOT (NEW.`token` <=> OLD.`token` AND NEW.`folio` <=> OLD.`folio` AND NEW.`tipo` <=> OLD.`tipo` AND NEW.`nivel` <=> OLD.`nivel`
             AND NEW.`aprobador_correo` <=> OLD.`aprobador_correo` AND NEW.`aprobador_nombre` <=> OLD.`aprobador_nombre`
             AND NEW.`expira_at` <=> OLD.`expira_at` AND NEW.`created_at` <=> OLD.`created_at`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los tokens de aprobación no se modifican.';
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_requisiciones_bu`$$
CREATE TRIGGER `trg_cmp_requisiciones_bu` BEFORE UPDATE ON `cmp_requisiciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  IF NOT (NEW.`folio` <=> OLD.`folio` AND NEW.`token` <=> OLD.`token` AND NEW.`created_at` <=> OLD.`created_at`
          AND NEW.`solicitante_id` <=> OLD.`solicitante_id` AND NEW.`solicitante_nombre` <=> OLD.`solicitante_nombre`
          AND NEW.`solicitante_correo` <=> OLD.`solicitante_correo`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El folio, el token, el solicitante y la fecha de creación no se pueden modificar.';
  END IF;
  IF NEW.`estado` <> OLD.`estado` THEN
    IF NOT (
      (OLD.`estado` = 'recibida' AND NEW.`estado` IN ('en_cotizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'en_cotizacion' AND NEW.`estado` IN ('en_autorizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'en_autorizacion' AND NEW.`estado` IN ('autorizada', 'rechazada', 'en_cotizacion', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'autorizada' AND NEW.`estado` IN ('fondeada', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'fondeada' AND NEW.`estado` IN ('comprada', 'en_espera', 'cancelada'))
      OR (OLD.`estado` = 'comprada' AND NEW.`estado` IN ('entregada', 'cancelada'))
      OR (OLD.`estado` = 'en_espera' AND NEW.`estado` IN ('recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada', 'fondeada', 'cancelada', 'rechazada'))
    ) THEN
      SET v_msg = LEFT(CONCAT('Transición de estado no permitida: ', OLD.`estado`, ' → ', NEW.`estado`, '.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
    END IF;
  END IF;
END$$

-- Congelamiento de partidas, cotizaciones y precios al salir de cotización (cmp_bloquear_si_autorizada)
DROP TRIGGER IF EXISTS `trg_cmp_partidas_bi`$$
CREATE TRIGGER `trg_cmp_partidas_bi` BEFORE INSERT ON `cmp_partidas` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_partidas_bu`$$
CREATE TRIGGER `trg_cmp_partidas_bu` BEFORE UPDATE ON `cmp_partidas` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizaciones_bi`$$
CREATE TRIGGER `trg_cmp_cotizaciones_bi` BEFORE INSERT ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizaciones_bu`$$
CREATE TRIGGER `trg_cmp_cotizaciones_bu` BEFORE UPDATE ON `cmp_cotizaciones` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_estado VARCHAR(40);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = NEW.`folio`);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', NEW.`folio`, ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', NEW.`folio`, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizacion_items_bi`$$
CREATE TRIGGER `trg_cmp_cotizacion_items_bi` BEFORE INSERT ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_folio VARCHAR(64);
  DECLARE v_estado VARCHAR(40);
  SET v_folio = (SELECT `folio` FROM `cmp_cotizaciones` WHERE `id` = NEW.`cotizacion_id`);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = v_folio);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', COALESCE(v_folio, '<NULL>'), ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', v_folio, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DROP TRIGGER IF EXISTS `trg_cmp_cotizacion_items_bu`$$
CREATE TRIGGER `trg_cmp_cotizacion_items_bu` BEFORE UPDATE ON `cmp_cotizacion_items` FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);
  DECLARE v_folio VARCHAR(64);
  DECLARE v_estado VARCHAR(40);
  SET v_folio = (SELECT `folio` FROM `cmp_cotizaciones` WHERE `id` = NEW.`cotizacion_id`);
  SET v_estado = (SELECT `estado` FROM `cmp_requisiciones` WHERE `folio` = v_folio);
  IF v_estado IS NULL THEN
    SET v_msg = LEFT(CONCAT('Requisición ', COALESCE(v_folio, '<NULL>'), ' no encontrada.'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_estado NOT IN ('recibida', 'en_cotizacion') THEN
    SET v_msg = LEFT(CONCAT('La requisición ', v_folio, ' ya no admite cambios en partidas ni cotizaciones (estado: ', v_estado, ').'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

DELIMITER ;

-- ======================================================================================================================
-- Migración m203_compras_proveedores_triggers.sql
-- ======================================================================================================================
-- m203_compras_proveedores_triggers: defensa en profundidad A NIVEL DE BASE DE DATOS para el catálogo de proveedores (OPCIONAL).
--   * trg_bd_cmp_proveedores: BEFORE DELETE -> nada se borra jamás (ni desde phpMyAdmin); un proveedor se da de baja (activo = 0 con motivo).
--     (la CLABE NO se copia al registro del intento: el log y el aviso a Dirección no deben cargar datos bancarios).
-- Mismo patrón que m004_triggers.sql: el intento queda en inv_intentos_borrado_log (MyISAM) y php artisan dga:intentos-borrado lo pasa a la
-- bitácora y avisa a Dirección. Si el hosting no permite triggers (error 1419/1227), php artisan migrate lo omite y avisa
-- (se instala después con php artisan dga:triggers).

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_bd_cmp_proveedores`$$
CREATE TRIGGER `trg_bd_cmp_proveedores` BEFORE DELETE ON `cmp_proveedores` FOR EACH ROW
BEGIN
  INSERT INTO `inv_intentos_borrado_log` (`fecha`, `tabla`, `registro_id`, `accion`, `actor_id`, `actor_nombre`, `actor_rol`, `via`, `db_usuario`, `antes_json`)
  VALUES (UTC_TIMESTAMP(3), 'cmp_proveedores', CAST(OLD.`id` AS CHAR), 'DELETE', @actor_id, @actor_nombre, @actor_rol, @actor_via, CURRENT_USER(), CAST(JSON_OBJECT('id', OLD.`id`, 'nombre_comercial', OLD.`nombre_comercial`, 'razon_social', OLD.`razon_social`, 'tipo', OLD.`tipo`, 'forma_pago', OLD.`forma_pago`, 'rfc', OLD.`rfc`, 'direccion_fiscal', OLD.`direccion_fiscal`, 'cp', OLD.`cp`, 'notas', OLD.`notas`, 'activo', OLD.`activo`, 'motivo_baja', OLD.`motivo_baja`, 'creado_por', OLD.`creado_por`, 'actualizado_por', OLD.`actualizado_por`, 'created_at', OLD.`created_at`, 'updated_at', OLD.`updated_at`) AS CHAR));
  SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT = 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).';
END$$

DELIMITER ;

-- ======================================================================================================================
-- Registro de lo aplicado en la tabla `migrations` de Laravel (igual que lo hace php artisan migrate; no duplica)
-- ======================================================================================================================
INSERT INTO `migrations` (`migration`, `batch`)
SELECT `v`.`m`, 1 FROM (SELECT '2026_10_01_000004_m004_triggers' AS `m`
  UNION ALL SELECT '2026_10_01_000008_m201_compras_triggers' AS `m`
  UNION ALL SELECT '2026_10_01_000010_m203_compras_proveedores_triggers' AS `m`) AS `v`
WHERE NOT EXISTS (SELECT 1 FROM `migrations` AS `x` WHERE `x`.`migration` = `v`.`m`);

-- ======================================================================================================================
-- FIN PARTE B
-- ======================================================================================================================

