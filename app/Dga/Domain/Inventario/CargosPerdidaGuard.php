<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Clock;
use Dga\Ctx;
use Dga\Db;
use Dga\Domain\Compras\Correo\Outbox;
use Dga\Domain\Compras\Correo\Plantillas;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Writer;

/**
 * Cargos por pérdida de equipo (inv_cargos_perdida; m105). Reglas del servidor:
 *   - `valor_calculado` NO se edita después de creado (lo calcula la depreciación al registrar el cargo);
 *   - `valor_cobrado` lo cambia solo admin o talento (la bitácora guarda el antes y el después);
 *   - `estado_cobro` (pendiente | descontado_finiquito | pagado | condonado | recuperado) lo cambia solo talento o admin; condonado y recuperado
 *     exigen `motivo_resolucion`; al cambiar de estado el servidor fija `fecha_resolucion` y `resuelto_por` (no los manda el cliente);
 *     volver a «pendiente» (reabrir) es de admin; quien registra el cargo (capturista, mantenimiento) siempre lo crea «pendiente»;
 *   - `participante_id` (la persona del Directorio) debe existir; una vez puesto no se cambia; sincroniza `usuario_afectado` si viene vacío;
 *   - AVISO: al crear un cargo con participante_id el SERVIDOR encola UN correo informativo `aviso_baja_equipos_no_devueltos` a los participantes
 *     ACTIVOS con rol talento o direccion (una vez por persona y baja; ver avisar()).
 * Nada se borra. No depende del módulo de Compras (solo usa la bandeja de salida cmp_notificaciones).
 */
final class CargosPerdidaGuard extends BaseGuard
{
    public const ESTADOS = ['pendiente', 'descontado_finiquito', 'pagado', 'condonado', 'recuperado'];
    public const TIPO_AVISO = 'aviso_baja_equipos_no_devueltos';
    private const CON_MOTIVO = ['condonado', 'recuperado'];

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $fila = $this->normalizar($fila);
        $estado = $fila['estado_cobro'] ?? 'pendiente';
        $fila['estado_cobro'] = $estado;
        $puedeResolver = $this->puedeResolver($ctx);
        if ($estado !== 'pendiente') {
            if (!$puedeResolver) {
                throw ApiError::regla('El cargo se registra como pendiente: el estado del cobro lo cambian Talento o Dirección.');
            }
            $fila = $this->resolver($ctx, $fila);
        } else {
            $fila['fecha_resolucion'] = null;
            $fila['resuelto_por'] = null;
        }
        $this->ligarPersona($ctx, $fila);
        $fila = $this->completarNombre($ctx, $fila);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $nuevo = $this->normalizar($nuevo);
        if (Comparar::distinto($viejo['valor_calculado'] ?? null, $nuevo['valor_calculado'] ?? null)) {
            throw ApiError::regla('El valor calculado del cargo no se edita: lo fija la depreciación al registrarlo. Ajusta el valor cobrado (con su motivo).');
        }
        $puedeResolver = $this->puedeResolver($ctx);
        if (Comparar::distinto($viejo['valor_cobrado'] ?? null, $nuevo['valor_cobrado'] ?? null) && !$puedeResolver) {
            throw ApiError::regla('El valor cobrado solo lo ajustan Talento o Dirección.');
        }
        if (($viejo['participante_id'] ?? null) !== null && strcasecmp((string) $viejo['participante_id'], (string) ($nuevo['participante_id'] ?? '')) !== 0) {
            throw ApiError::regla('No se puede cambiar la persona de un cargo ya registrado.');
        }
        if (($viejo['participante_id'] ?? null) === null && ($nuevo['participante_id'] ?? null) !== null) {
            if (!$puedeResolver) {
                throw ApiError::regla('Solo Talento o Dirección ligan un cargo anterior a una persona del Directorio.');
            }
            $this->ligarPersona($ctx, $nuevo);
        }
        $cambiaEstado = ($viejo['estado_cobro'] ?? 'pendiente') !== ($nuevo['estado_cobro'] ?? 'pendiente');
        if ($cambiaEstado) {
            if (!$puedeResolver) {
                throw ApiError::regla('El estado del cobro solo lo cambian Talento o Dirección.');
            }
            if (($nuevo['estado_cobro'] ?? '') === 'pendiente') {
                if (!$ctx->tieneRol('admin', 'sistema') && $ctx->actorId !== null) {
                    throw ApiError::regla('Solo Dirección reabre un cargo ya resuelto (volverlo a pendiente).');
                }
                $nuevo['fecha_resolucion'] = null;
                $nuevo['resuelto_por'] = null;
            } else {
                $nuevo = $this->resolver($ctx, $nuevo);
            }
        } else {
            foreach (['fecha_resolucion', 'resuelto_por'] as $c) {
                if (Comparar::distinto($viejo[$c] ?? null, $nuevo[$c] ?? null)) {
                    throw ApiError::regla('La fecha y quién resolvió el cobro los fija el servidor al cambiar el estado: no se editan.');
                }
            }
            if (Comparar::distinto($viejo['motivo_resolucion'] ?? null, $nuevo['motivo_resolucion'] ?? null) && !$puedeResolver) {
                throw ApiError::regla('El motivo de resolución solo lo escriben Talento o Dirección.');
            }
            if (in_array($nuevo['estado_cobro'] ?? '', self::CON_MOTIVO, true) && ($nuevo['motivo_resolucion'] ?? null) === null) {
                throw ApiError::regla('Un cargo condonado o recuperado necesita el motivo de la resolución.');
            }
        }
        return $nuevo;
    }

    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void
    {
        if ($op === 'insert' && ($nuevo['participante_id'] ?? null) !== null) {
            $this->avisar($ctx, $nuevo);
        }
    }

    // ------------------------------------------------------------------------------------------------------------------ reglas

    private function puedeResolver(Ctx $ctx): bool
    {
        return $ctx->actorId === null || $ctx->tieneRol('admin', 'talento');
    }

    /** Valida el estado de cobro nuevo, exige motivo si corresponde y fija quién y cuándo. @param array<string,mixed> $f @return array<string,mixed> */
    private function resolver(Ctx $ctx, array $f): array
    {
        $estado = (string) ($f['estado_cobro'] ?? '');
        if (!in_array($estado, self::ESTADOS, true)) {
            throw ApiError::regla('Estado de cobro no válido: usa pendiente, descontado_finiquito, pagado, condonado o recuperado.');
        }
        if (in_array($estado, self::CON_MOTIVO, true) && ($f['motivo_resolucion'] ?? null) === null) {
            throw ApiError::regla('Para marcar el cargo como ' . ($estado === 'condonado' ? 'condonado' : 'recuperado') . ' escribe el motivo de la resolución.');
        }
        $f['fecha_resolucion'] = Clock::iso();
        $f['resuelto_por'] = $ctx->actorNombre ?? 'Sistema';
        return $f;
    }

    /** @param array<string,mixed> $f */
    private function ligarPersona(Ctx $ctx, array $f): void
    {
        $pid = $f['participante_id'] ?? null;
        if ($pid === null) {
            return;
        }
        $p = Writer::leer($ctx, 'cmp_participantes', ['id' => $pid]);
        if ($p === null) {
            throw ApiError::regla('La persona del cargo no existe en el Directorio.');
        }
        $eq = ($f['equipo_id'] ?? null) !== null ? Writer::leer($ctx, 'inv_equipos', ['id' => $f['equipo_id']]) : null;
        if ($eq !== null && ($eq['responsable_id'] ?? null) !== null && strcasecmp((string) $eq['responsable_id'], (string) $p['id']) !== 0) {
            throw ApiError::regla('El equipo está a cargo de otra persona del Directorio: el cargo debe ser de su responsable.');
        }
    }

    /** Si hay persona ligada, el nombre mostrado (`usuario_afectado`) sale del Directorio cuando viene vacío. @param array<string,mixed> $f @return array<string,mixed> */
    private function completarNombre(Ctx $ctx, array $f): array
    {
        if (($f['participante_id'] ?? null) !== null && trim((string) ($f['usuario_afectado'] ?? '')) === '') {
            $p = Writer::leer($ctx, 'cmp_participantes', ['id' => $f['participante_id']]);
            $f['usuario_afectado'] = $p['nombre'] ?? null;
        }
        return $f;
    }

    /** @param array<string,mixed> $f @return array<string,mixed> */
    private function normalizar(array $f): array
    {
        foreach (['participante_id', 'motivo_resolucion', 'resuelto_por'] as $c) {
            if (array_key_exists($c, $f) && is_string($f[$c])) {
                $t = trim($f[$c]);
                $f[$c] = $t === '' ? null : $t;
            }
        }
        return $f;
    }

    // ------------------------------------------------------------------------------------------------------------------ aviso por correo

    /**
     * Encola UN correo informativo por destinatario (participantes ACTIVOS con rol talento o direccion, una sola vez por persona aunque tenga los dos
     * roles) cuando se registra el PRIMER cargo de una baja: los demás cargos de la misma baja no repiten el aviso. «La misma baja» = los cargos de la
     * persona posteriores a su última baja registrada (último paso de activo a inactivo en la bitácora, o su `baja_at`); si la persona se reactiva y
     * vuelve a dejar equipos sin devolver, es otra baja y avisa otra vez. Sin ligas ni botones y sin datos bancarios.
     * @param array<string,mixed> $cargo
     */
    private function avisar(Ctx $ctx, array $cargo): void
    {
        $db = $ctx->db;
        $pid = (string) $cargo['participante_id'];
        $p = $db->uno('SELECT id, nombre, puesto, baja_at FROM cmp_participantes WHERE id = ?', [$pid]);
        if ($p === null) {
            return;
        }
        $desde = $this->inicioDeLaBaja($db, $p);
        $previos = (int) $db->valor('SELECT COUNT(*) FROM inv_cargos_perdida WHERE participante_id = ? AND id <> ? AND fecha > ?', [$pid, $cargo['id'], $desde]);
        if ($previos > 0) {
            return;   // otro cargo de la misma baja ya avisó
        }
        $equipos = [];
        $total = '0';
        foreach ($db->todos(
            'SELECT c.id, c.valor_calculado, c.notas, e.numero_serie, e.modelo, e.marca, e.id AS equipo_id, f.nombre AS familia
               FROM inv_cargos_perdida c
               LEFT JOIN inv_equipos e ON e.id = c.equipo_id
               LEFT JOIN inv_familias f ON f.id = e.familia_id
              WHERE c.participante_id = ? AND c.fecha > ?
              ORDER BY c.fecha, c.id',
            [$pid, $desde]
        ) as $c) {
            $desc = trim(implode(' ', array_filter([(string) ($c['familia'] ?? ''), (string) ($c['marca'] ?? ''), (string) ($c['modelo'] ?? '')], static fn ($x) => $x !== '')));
            $equipos[] = [
                'equipo' => $desc !== '' ? $desc : ($c['equipo_id'] !== null ? (string) $c['equipo_id'] : 'Equipo sin identificar'),
                'serie' => trim((string) ($c['numero_serie'] ?? '')) !== '' ? (string) $c['numero_serie'] : '—',
                'valor' => number_format((float) $c['valor_calculado'], 2, '.', ','),
            ];
            $total = (string) ((float) $total + (float) $c['valor_calculado']);
        }
        if ($equipos === []) {
            return;
        }
        $totalTxt = number_format((float) $total, 2, '.', ',');
        $registro = $ctx->actorNombre ?? 'Sistema';
        $asunto = 'Baja con equipo(s) no devuelto(s): ' . $p['nombre'] . ' · $' . $totalTxt . ' MXN';
        $vistos = [];
        foreach ($db->todos("SELECT nombre, correo FROM cmp_participantes WHERE activo = 1 AND TRIM(correo) <> '' AND (JSON_CONTAINS(roles, '\"talento\"') OR JSON_CONTAINS(roles, '\"direccion\"')) ORDER BY nombre, id") as $d) {
            $k = mb_strtolower(trim((string) $d['correo']), 'UTF-8');
            if (isset($vistos[$k])) {
                continue;
            }
            $vistos[$k] = true;
            $html = Plantillas::avisoBajaEquiposHtml((string) $d['nombre'], (string) $p['nombre'], (string) ($p['puesto'] ?? ''), $equipos, $totalTxt, $registro);
            Outbox::encolar($db, (string) $d['correo'], (string) $d['nombre'], $asunto, $html, self::TIPO_AVISO);
        }
    }

    /** Instante (SQL, UTC) desde el que cuentan los cargos de la baja actual: la última baja de la persona, o el inicio de los tiempos. @param array<string,mixed> $p */
    private function inicioDeLaBaja(Db $db, array $p): string
    {
        $candidatos = [];
        $b = $db->valor(
            "SELECT MAX(fecha) FROM inv_bitacora WHERE tabla = 'cmp_participantes' AND registro_id = ? AND accion = 'UPDATE'
                AND JSON_UNQUOTE(JSON_EXTRACT(antes, '$.activo')) IN ('true', '1') AND JSON_UNQUOTE(JSON_EXTRACT(despues, '$.activo')) IN ('false', '0')",
            [$p['id']]
        );
        if (is_string($b) && $b !== '') {
            $candidatos[] = $b;
        }
        if (is_string($p['baja_at'] ?? null) && $p['baja_at'] !== '') {
            $candidatos[] = $p['baja_at'];
        }
        return $candidatos === [] ? '1970-01-02 00:00:00.000' : max($candidatos);
    }
}
