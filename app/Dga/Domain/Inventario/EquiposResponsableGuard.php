<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Writer;

/**
 * Responsable del equipo ligado al Directorio (m104). `usuario_asignado` sigue siendo el nombre MOSTRADO (foto del nombre al asignar); la
 * fuente de verdad es `responsable_id` (FK a cmp_participantes):
 *   - si hay responsable_id, la persona existe y está ACTIVA (se revisa al asignar o cambiar de responsable: editar las notas de un equipo
 *     cuyo responsable ya causó baja no se bloquea);
 *   - al asignar se sincroniza `usuario_asignado` con el nombre del Directorio y `puesto` con el del Directorio si viene vacío;
 *   - estado «asignado» exige responsable_id O `usuario_asignado` (texto de equipos anteriores: siguen siendo válidos hasta vincularse);
 *   - un equipo «disponible» no tiene responsable (la devolución lo deja nulo).
 * El candado de baja de la persona vive en ParticipantesBajaGuard.
 */
final class EquiposResponsableGuard extends BaseGuard
{
    public const MSG_SIN_RESPONSABLE = 'Un equipo asignado necesita responsable: elige a la persona del Directorio (o, si es un equipo anterior, escribe su nombre).';

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        return $this->revisar($ctx, null, $fila);
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        return $this->revisar($ctx, $viejo, $nuevo);
    }

    /** @param array<string,mixed>|null $viejo @param array<string,mixed> $n @return array<string,mixed> */
    private function revisar(Ctx $ctx, ?array $viejo, array $n): array
    {
        $rid = self::texto($n['responsable_id'] ?? null);
        if (array_key_exists('responsable_id', $n)) {
            $n['responsable_id'] = $rid;
        }
        $ridViejo = $viejo === null ? null : self::texto($viejo['responsable_id'] ?? null);
        $cambioResp = $rid !== null && ($ridViejo === null || strcasecmp($rid, $ridViejo) !== 0);
        $cambioTexto = $viejo === null ? array_key_exists('usuario_asignado', $n) : Comparar::distinto($viejo['usuario_asignado'] ?? null, $n['usuario_asignado'] ?? null);

        if ($rid !== null && ($cambioResp || $cambioTexto)) {
            $p = Writer::leer($ctx, 'cmp_participantes', ['id' => $rid]);
            if ($p === null) {
                throw ApiError::regla('El responsable no existe en el Directorio: elige a una persona de la lista o dala de alta primero.');
            }
            if ($cambioResp && $p['activo'] !== true) {
                throw ApiError::regla('«' . $p['nombre'] . '» está dada de baja en el Directorio: elige a una persona activa como responsable.');
            }
            $n['responsable_id'] = $p['id'];
            $n['usuario_asignado'] = $p['nombre'];   // el nombre mostrado es el del Directorio
            if (trim((string) ($n['puesto'] ?? '')) === '' && trim((string) ($p['puesto'] ?? '')) !== '') {
                $n['puesto'] = $p['puesto'];
            }
        }

        $estado = (string) ($n['estado'] ?? 'disponible');
        $cambioEstado = $viejo === null || ($viejo['estado'] ?? null) !== $estado;
        if ($estado === 'asignado' && $rid === null && trim((string) ($n['usuario_asignado'] ?? '')) === ''
            && ($cambioEstado || $cambioResp || $cambioTexto || ($ridViejo !== null))) {
            throw ApiError::regla(self::MSG_SIN_RESPONSABLE);
        }
        if ($estado === 'disponible' && $rid !== null && ($cambioEstado || $cambioResp)) {
            throw ApiError::regla('Un equipo disponible no tiene responsable: quita a la persona (devolución) o cambia el estado.');
        }
        return $n;
    }

    private static function texto(mixed $v): ?string
    {
        $t = trim((string) ($v ?? ''));
        return $t === '' ? null : $t;
    }
}
