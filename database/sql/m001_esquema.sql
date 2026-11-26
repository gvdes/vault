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
