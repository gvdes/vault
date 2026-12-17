<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Candado de la baja de personal (m104): una persona del Directorio NO pasa de activo a inactivo mientras tenga equipos a su nombre
 * (inv_equipos.responsable_id) en un estado distinto de «baja» y «disponible» (asignados, en reparación o dañados) sin devolución ni cargo
 * por pérdida registrados. Sin excepciones para ningún rol con sesión (incluido admin); los procesos sin sesión (CLI, cron) no tienen
 * restricción. Los equipos que solo tienen el nombre como texto (legado, sin responsable_id) no bloquean: para eso existe el panel de
 * vinculación. Quien no tiene equipos se da de baja como siempre.
 */
final class ParticipantesBajaGuard extends BaseGuard
{
    /** Cuántos equipos se nombran en el mensaje antes de «y N más». */
    private const LISTA_CORTA = 5;

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if ($ctx->actorId === null || ($viejo['activo'] ?? false) !== true || ($nuevo['activo'] ?? true) !== false) {
            return $nuevo;
        }
        $filas = $ctx->db->todos(
            "SELECT e.id, e.numero_serie, e.modelo, e.marca, f.nombre AS familia
               FROM inv_equipos e LEFT JOIN inv_familias f ON f.id = e.familia_id
              WHERE e.responsable_id = ? AND e.estado NOT IN ('baja', 'disponible')
              ORDER BY e.id",
            [$viejo['id']]
        );
        if ($filas === []) {
            return $nuevo;
        }
        $nombres = [];
        foreach (array_slice($filas, 0, self::LISTA_CORTA) as $e) {
            $desc = trim(implode(' ', array_filter([(string) ($e['familia'] ?? ''), (string) ($e['marca'] ?? ''), (string) ($e['modelo'] ?? '')], static fn ($x) => $x !== '')));
            $serie = trim((string) ($e['numero_serie'] ?? ''));
            $nombres[] = ($desc !== '' ? $desc : (string) $e['id']) . ($serie !== '' ? " (serie {$serie})" : " (id {$e['id']})");
        }
        $n = count($filas);
        $lista = implode(', ', $nombres) . ($n > self::LISTA_CORTA ? ' y ' . ($n - self::LISTA_CORTA) . ' más' : '');
        throw ApiError::regla('No se puede dar de baja a ' . $viejo['nombre'] . ': tiene ' . $n . ' equipo(s) asignado(s) sin devolución ni cargo registrado (' . $lista . '). Registra la devolución o el cargo por pérdida primero.');
    }
}
