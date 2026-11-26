-- ======================================================================================================================
-- Plataforma DGA - SEMILLA DE PARTICIPANTES (PLANTILLA SIN DATOS REALES) para MySQL / MariaDB
-- ======================================================================================================================
-- Qué es: la lista de personas del directorio de Compras (aprobadores de Finanzas, Tesorería, Dirección...) y los ajustes de
-- correo de `cmp_config`. Los correos de abajo son DE EJEMPLO (@ejemplo.mx). NO los use tal cual en producción.
--
-- Cómo usarla:
--   1. Copie este archivo con otro nombre FUERA del paquete que se comparte (p. ej. semilla_participantes_REAL.sql) y
--      sustituya los datos de ejemplo por los reales. NO suba el archivo con correos reales a repositorios ni a public_html.
--   2. En phpMyAdmin: seleccione la base -> Importar -> elija el archivo (codificación utf-8). O por SSH:
--        mysql -u USUARIO -p BASE < semilla_participantes_REAL.sql
--   3. Ligue a cada usuario de Finanzas con su participante (ver el final de este archivo y DEPLOY_HOSTINGER.md de backend-laravel).
--
-- Reglas del directorio (las valida la aplicación y la base):
--   * `id`   texto único y estable (se usa para ligar usuarios). No lo cambie después.
--   * `roles` arreglo JSON con valores de: solicitante, comprador, finanzas, tesoreria, cuentas_por_pagar, direccion, ceo,
--             talento, auditor, infraestructura, mantenimiento. (cuentas_por_pagar recibe el aviso de pago pendiente de las compras
--             por transferencia o tarjeta; tesoreria solo las de efectivo.) («ceo» está en desuso: los CEOs ya no participan en la autorización.)
--   * `tope_aprobacion` monto máximo (MXN, inclusive) que ese aprobador de Finanzas puede autorizar; NULL = sin tope (cualquier monto).
--   * Regla vigente: aprueba solo Finanzas; basta UN aprobador cuyo tope cubra el monto. Dirección solo recibe un aviso informativo.
--   * `correo` es único (sin distinguir mayúsculas). `activo` = 1 para participar.
--
-- Es IDEMPOTENTE: se puede correr varias veces. Si el id (o el correo) ya existe, actualiza nombre, área, puesto, roles y tope
-- (NO toca `activo`: quien se dio de baja no se reactiva solo). Cuidado: volver a correrla restablece el tope a lo que diga aquí.
-- ======================================================================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `cmp_participantes` (`id`, `nombre`, `correo`, `area`, `puesto`, `roles`, `activo`, `tope_aprobacion`) VALUES
('fin-aprobador-1', 'Aprobador Finanzas 1 (ejemplo)', 'aprobador1@ejemplo.mx', 'Finanzas', 'Gerente de Finanzas', '["finanzas"]', 1, NULL),
('fin-aprobador-2', 'Aprobador Finanzas 2 (ejemplo)', 'aprobador2@ejemplo.mx', 'Finanzas', 'Analista de Finanzas', '["finanzas"]', 1, 10000.00),
('tesoreria-1', 'Tesorería (ejemplo)', 'tesoreria@ejemplo.mx', 'Tesorería', 'Tesorero', '["tesoreria"]', 1, NULL),
('cuentas-por-pagar-1', 'Cuentas por pagar (ejemplo)', 'cuentas.por.pagar@ejemplo.mx', 'Cuentas por pagar', 'Analista de Cuentas por pagar', '["cuentas_por_pagar"]', 1, NULL),
('comprador-1', 'Compras (ejemplo)', 'compras@ejemplo.mx', 'Adquisiciones', 'Comprador', '["comprador"]', 1, NULL),
('direccion-1', 'Dirección General (ejemplo)', 'direccion@ejemplo.mx', 'Dirección', 'Director', '["direccion"]', 1, NULL),
('talento-1', 'Talento (ejemplo)', 'talento@ejemplo.mx', 'Recursos Humanos', 'Líder de Talento', '["talento"]', 1, NULL)
ON DUPLICATE KEY UPDATE
  `nombre` = VALUES(`nombre`),
  `area` = VALUES(`area`),
  `puesto` = VALUES(`puesto`),
  `roles` = VALUES(`roles`),
  `tope_aprobacion` = VALUES(`tope_aprobacion`);

-- Ajustes de correo y de ligas (cmp_config.valor es JSON: texto entre comillas dobles, o arreglo).
-- correo_dominios_permitidos: SIN esto el emisor de correos NO envía a nadie (a propósito). Acepta dominios o direcciones completas.
UPDATE `cmp_config` SET `valor` = JSON_ARRAY('ejemplo.mx') WHERE `clave` = 'correo_dominios_permitidos';
-- url_base: dirección pública final de la plataforma, con https y SIN diagonal final. Las ligas de los correos se arman con ella.
UPDATE `cmp_config` SET `valor` = JSON_QUOTE('https://dga.ejemplo.mx') WHERE `clave` = 'url_base';
-- Opcionales (quite el «-- » para usarlos):
-- UPDATE `cmp_config` SET `valor` = JSON_QUOTE('compras@ejemplo.mx') WHERE `clave` = 'correo_responder_a';
-- UPDATE `cmp_config` SET `valor` = JSON_QUOTE('Compras Grupo Vizcarra') WHERE `clave` = 'correo_remitente_nombre';
-- UPDATE `cmp_config` SET `valor` = JSON_ARRAY('auditoria@ejemplo.mx') WHERE `clave` = 'copias_respaldo';

-- Verificación (debe mostrar los participantes y los ajustes):
SELECT `id`, `nombre`, `correo`, `roles`, `tope_aprobacion`, `activo` FROM `cmp_participantes` ORDER BY `id`;
SELECT `clave`, `valor` FROM `cmp_config` WHERE `clave` IN ('url_base', 'correo_dominios_permitidos');

-- ======================================================================================================================
-- DESPUÉS de correr esta semilla: ligar cada usuario de Finanzas con su participante.
-- Sin la liga, un usuario con rol «finanzas» NO puede aprobar dentro de la app (solo por la liga de su correo).
-- Se hace con php artisan dga:usuario (SSH, o un cron de una sola vez), NO con SQL:
--     php artisan dga:usuario ligar-participante finanzas1 fin-aprobador-1
--     php artisan dga:usuario ligar-participante finanzas2 fin-aprobador-2
-- (o al crear la cuenta:  php artisan dga:usuario crear finanzas1 --nombre="..." --rol=finanzas --participante=fin-aprobador-1 --generar)
-- Cada usuario debe cerrar sesión y volver a entrar. Para quitar una liga:  php artisan dga:usuario ligar-participante finanzas1 -
-- ======================================================================================================================
