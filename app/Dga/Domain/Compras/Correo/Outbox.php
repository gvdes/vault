<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

use Dga\Clock;
use Dga\Db;
use Dga\Domain\Compras\Cfg;
use Dga\Support\Ids;

/**
 * Bandeja de salida de correos (cmp_notificaciones). Equivale a cmp_encolar() de Postgres: SOLO inserta filas `pendiente`;
 * el envío por SMTP lo hace el emisor (cron) leyendo esas filas. Contrato con el emisor (no cambiar sin coordinar):
 *   - columnas de cmp_notificaciones y estados pendiente|enviando|enviado|error|simulado;
 *   - `tipo`: autorizacion_finanzas, aviso_direccion, aviso_excepcion_cotizaciones, alerta_seguridad, confirmacion_solicitante, nueva_requisicion, estado_solicitante,
 *     estado_comprador, tesoreria_fondos (solo efectivo), pago_pendiente (transferencia o tarjeta, a Cuentas por pagar), recepcion_pendiente… Los que empiezan por «autorizacion» llevan ligas de un solo uso: NO se copian
 *     a las copias de respaldo y la API no los muestra ni siquiera a admin.
 */
final class Outbox
{
    /**
     * Encola un correo (y, si cmp_config «copias_respaldo» trae direcciones, una copia de los que NO llevan ligas de aprobación).
     * Devuelve el id del correo principal ('' si el destinatario viene vacío: no se encola nada).
     *
     * @param array<string,mixed> $extra opcional: `id` (fija el id del principal), `created_at` (ISO; por omisión Clock::ahora()),
     *                                   `copias` (false = no enviar copias de respaldo)
     */
    public static function encolar(Db $db, string $paraCorreo, ?string $paraNombre, string $asunto, string $html, string $tipo, ?string $folio = null, array $extra = []): string
    {
        if (trim($paraCorreo) === '') {
            return '';
        }
        $creado = isset($extra['created_at']) ? \Dga\Schema\Tipos::fechaHora($extra['created_at']) : Clock::sql();
        $id = self::insertar($db, isset($extra['id']) ? (string) $extra['id'] : null, $paraCorreo, $paraNombre, $asunto, $html, $tipo, $folio, $creado);
        if (!str_starts_with($tipo, 'autorizacion') && ($extra['copias'] ?? true) !== false) {
            foreach (Cfg::lista($db, 'copias_respaldo') as $copia) {
                if (!is_string($copia) || trim($copia) === '' || strcasecmp($copia, $paraCorreo) === 0) {
                    continue;
                }
                self::insertar($db, null, $copia, 'Copia de respaldo', '[Copia] ' . $asunto, $html, $tipo, $folio, $creado);
            }
        }
        return $id;
    }

    private static function insertar(Db $db, ?string $id, string $correo, ?string $nombre, string $asunto, string $html, string $tipo, ?string $folio, string $creado): string
    {
        // Cuando el id lo genera el sistema (milisegundos + aleatorio) se reintenta si choca con otro del mismo instante.
        for ($i = 0; $i < 5; $i++) {
            $nuevo = $id ?? Ids::nuevo();
            try {
                $db->ejecutar(
                    'INSERT INTO cmp_notificaciones (id, para_correo, para_nombre, asunto, cuerpo_html, tipo, requisicion_id, estado, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [$nuevo, $correo, $nombre, $asunto, $html, $tipo, $folio, 'pendiente', $creado]
                );
                return $nuevo;
            } catch (\PDOException $e) {
                if ($id !== null || (int) ($e->errorInfo[1] ?? 0) !== 1062) {
                    throw $e;
                }
            }
        }
        throw new \RuntimeException('No se pudo generar un identificador único para el correo.');
    }
}
