<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Candado de serie única (010 §5: índice inv_equipos_numero_serie_uq sobre lower(btrim(numero_serie)), exento si está vacío o
 * empieza por PENDIENTE-). El índice real vive en la BD (columna generada numero_serie_uq); este guard solo adelanta el MISMO
 * mensaje que muestra el front para que, aun sin pasar por su validación, el usuario vea un texto claro (409, código 23505).
 */
final class EquiposSerieGuard extends BaseGuard
{
    public static function normalizada(?string $serie): ?string
    {
        if ($serie === null) {
            return null;
        }
        $n = trim($serie, ' ');
        if ($n === '' || str_starts_with(mb_strtoupper($n), 'PENDIENTE-')) {
            return null;   // no cuenta para la unicidad
        }
        return mb_strtolower($n);
    }

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $this->revisar($ctx, $fila['numero_serie'] ?? null, null);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $antes = self::normalizada(isset($viejo['numero_serie']) ? (string) $viejo['numero_serie'] : null);
        $ahora = self::normalizada(isset($nuevo['numero_serie']) ? (string) $nuevo['numero_serie'] : null);
        if ($ahora !== null && $ahora !== $antes) {
            $this->revisar($ctx, (string) $nuevo['numero_serie'], (string) $viejo['id']);
        }
        return $nuevo;
    }

    private function revisar(Ctx $ctx, mixed $serie, ?string $propioId): void
    {
        $n = self::normalizada($serie === null ? null : (string) $serie);
        if ($n === null) {
            return;
        }
        $otro = $ctx->db->valor(
            'SELECT id FROM inv_equipos WHERE numero_serie_uq = ? AND id <> ? LIMIT 1',
            [$n, $propioId ?? '']
        );
        if ($otro !== null) {
            throw ApiError::conflicto('La serie "' . trim((string) $serie, ' ') . '" ya está registrada en otro equipo. Cada pieza debe tener un número de serie único.');
        }
    }
}
