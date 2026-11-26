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
