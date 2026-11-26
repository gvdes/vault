<?php
declare(strict_types=1);

namespace Dga\Guards;

use Dga\Ctx;

/**
 * Guard de tabla: el equivalente PHP de los triggers de negocio de Postgres (BEFORE/AFTER INSERT/UPDATE).
 * Se registra con Guards::registrar('tabla', new MiGuard()) en app/Dga/Domain/<Modulo>/registro.php.
 *
 * Las filas llegan en REPRESENTACIÓN DE API (la misma que devuelve el REST): bool, int, float (DECIMAL), arreglos asociativos
 * (JSON/arreglos), fechas ISO-8601 UTC con «Z», DATE como 'AAAA-MM-DD'. Para sumas de dinero exactas use Dga\Support\Dec.
 * Todo corre dentro de la transacción de la petición/RPC: lanzar ApiError (p. ej. ApiError::regla('mensaje')) revierte todo.
 * Para escribir en OTRAS tablas desde un guard use Writer (así sus guards también se aplican).
 */
interface TableGuard
{
    /**
     * Antes de insertar. Puede devolver la fila modificada (valores por omisión, normalización) o lanzar ApiError.
     * @param array<string,mixed> $fila
     * @return array<string,mixed>
     */
    public function beforeInsert(Ctx $ctx, array $fila): array;

    /**
     * Antes de actualizar. $viejo = fila actual; $nuevo = fila resultante. Devuelve $nuevo (posiblemente ajustada) o lanza ApiError.
     * @param array<string,mixed> $viejo
     * @param array<string,mixed> $nuevo
     * @return array<string,mixed>
     */
    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array;

    /**
     * Después de escribir (ya dentro de la transacción): para efectos en otras tablas (historial, bitácora, cola de correos...).
     * @param string $op 'insert'|'update'
     * @param array<string,mixed>|null $viejo null en insert
     * @param array<string,mixed> $nuevo fila tal como quedó guardada
     */
    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void;
}
