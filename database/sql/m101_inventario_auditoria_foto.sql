-- m101 (B1 Inventario): la evidencia fotográfica de una auditoría se guarda como imagen comprimida en data URL (el conteo público
-- no puede subir a Storage). auditoria_publica_marcar acepta hasta 600,000 caracteres; un TEXT de MySQL solo guarda 65,535 bytes
-- (una foto típica de ~60-100 KB no cabría). MEDIUMTEXT guarda hasta 16 MB. Idempotente (volver a correrlo no cambia nada).
ALTER TABLE `inv_auditoria_items` MODIFY `foto_url` MEDIUMTEXT NULL DEFAULT NULL;
