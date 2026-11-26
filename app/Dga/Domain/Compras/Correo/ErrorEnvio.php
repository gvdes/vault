<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

/**
 * Error de envío ya CLASIFICADO para que el emisor decida qué hacer. Lo arma Transporte a partir de las excepciones de
 * Symfony Mailer (el protocolo SMTP lo habla Symfony; aquí solo se traduce el resultado):
 *   permanente = true  -> 5xx o dato inválido: reintentar no sirve.
 *   permanente = false -> 4xx, tiempo agotado o conexión caída: se puede reintentar.
 *   conexion   = true  -> falla de CONEXIÓN o de CONFIGURACIÓN (no conecta, TLS, usuario/clave, remitente rechazado): no es culpa
 *                         del correo; el emisor suspende la corrida y libera el lote sin gastar el intento.
 * fase: validacion | conexion | tls | ehlo | auth | mail | rcpt | data | fin | conexion_perdida
 */
final class ErrorEnvio extends \RuntimeException
{
    public function __construct(
        string $mensaje,
        public readonly string $fase = 'desconocida',
        public readonly ?int $codigoSmtp = null,
        public readonly bool $permanente = false,
        public readonly bool $conexion = false,
    ) {
        // La excepción original de Symfony NO se encadena: su transcripción SMTP (getDebug) incluye las credenciales en base64.
        parent::__construct($mensaje, $codigoSmtp ?? 0);
    }

    public function esTemporal(): bool
    {
        return !$this->permanente;
    }
}
