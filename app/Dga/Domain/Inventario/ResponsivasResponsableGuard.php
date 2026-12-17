<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Writer;

/**
 * inv_responsivas.responsable_id (m104): la persona del Directorio que firma la responsiva. Debe existir; para una ENTREGA debe estar activa
 * (una devolución puede registrarse aunque la persona ya haya causado baja: p. ej. el equipo aparece después). Se sincroniza el nombre mostrado
 * (`responsable`) con el del Directorio y `puesto` si viene vacío.
 */
final class ResponsivasResponsableGuard extends BaseGuard
{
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
        $rid = trim((string) ($n['responsable_id'] ?? ''));
        if (array_key_exists('responsable_id', $n)) {
            $n['responsable_id'] = $rid === '' ? null : $rid;
        }
        if ($rid === '') {
            return $n;
        }
        $ridViejo = $viejo === null ? '' : trim((string) ($viejo['responsable_id'] ?? ''));
        if ($viejo !== null && strcasecmp($rid, $ridViejo) === 0 && !Comparar::distinto($viejo['responsable'] ?? null, $n['responsable'] ?? null)) {
            return $n;
        }
        $p = Writer::leer($ctx, 'cmp_participantes', ['id' => $rid]);
        if ($p === null) {
            throw ApiError::regla('El responsable no existe en el Directorio: elige a una persona de la lista o dala de alta primero.');
        }
        if (($n['tipo'] ?? 'entrega') === 'entrega' && $p['activo'] !== true && ($viejo === null || strcasecmp($rid, $ridViejo) !== 0)) {
            throw ApiError::regla('«' . $p['nombre'] . '» está dada de baja en el Directorio: la responsiva de entrega debe ser de una persona activa.');
        }
        $n['responsable_id'] = $p['id'];
        $n['responsable'] = $p['nombre'];
        if (trim((string) ($n['puesto'] ?? '')) === '' && trim((string) ($p['puesto'] ?? '')) !== '') {
            $n['puesto'] = $p['puesto'];
        }
        return $n;
    }
}
