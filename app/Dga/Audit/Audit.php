<?php
declare(strict_types=1);

namespace Dga\Audit;

use Dga\Clock;
use Dga\Ctx;
use Dga\Db;
use Dga\Schema\Tabla;

/**
 * Contexto de auditoría y bitácora.
 *  1) Variables de sesión MySQL @actor_id, @actor_nombre, @actor_rol, @actor_via: las fija la API antes de cada escritura y las
 *     limpia al terminar; las leen los triggers de BD (intentos de borrado, y los de bitácora si B1 decide usar triggers).
 *  2) Bitácora de altas y cambios (inv_bitacora) escrita desde PHP por Writer (no depende de poder crear triggers).
 */
final class Audit
{
    /** Tablas que NO generan fila de bitácora al escribir (la propia bitácora, la bandeja de correos y las del emisor). */
    private const SIN_BITACORA = ['inv_bitacora', 'cmp_notificaciones', 'cmp_emisor_claves', 'cmp_emisor_control',
        'inv_intentos_borrado_log', 'auth_intentos', 'auth_revocados', 'migrations'];
    /** Tablas donde solo se registran los UPDATE (profiles: cambios de rol/nombre; el alta es del CLI). */
    private const SOLO_UPDATE = ['profiles'];

    public static function fijarActor(Db $db, Ctx $ctx): void
    {
        $db->ejecutar(
            'SET @actor_id = ?, @actor_nombre = ?, @actor_rol = ?, @actor_via = ?',
            [$ctx->actorId, $ctx->actorNombre, $ctx->rol, $ctx->via]
        );
    }

    public static function limpiarActor(Db $db): void
    {
        $db->ejecutar('SET @actor_id = NULL, @actor_nombre = NULL, @actor_rol = NULL, @actor_via = NULL');
    }

    /**
     * Quita campos sensibles antes de guardar un JSON en la bitácora (token|secret|password|hash), igual que bitacora_limpiar().
     * Además, una imagen/archivo EN LÍNEA (data URL de más de 1,000 caracteres: fotos de auditoría o de requisición, hasta 600,000
     * caracteres) no se copia a la bitácora —se anota su tipo y tamaño—: cada cambio de una fila con foto escribiría ~1 MB dos veces
     * (antes y después) y la bitácora, que nunca se purga, crecería sin control. La foto sigue completa en su propia fila.
     */
    public static function limpiar(array $fila): array
    {
        $r = [];
        foreach ($fila as $k => $v) {
            if (preg_match('/(token|secret|password|hash)/i', (string) $k)) {
                continue;
            }
            if (is_string($v) && strlen($v) > 1000 && str_starts_with($v, 'data:')) {
                $mime = preg_match('#^data:([a-z0-9.+/-]{1,60})[;,]#i', $v, $m) === 1 ? $m[1] : 'archivo';
                $v = '[archivo en línea omitido de la bitácora: ' . $mime . ', ' . mb_strlen($v) . ' caracteres]';
            }
            $r[$k] = $v;
        }
        return $r;
    }

    /** Identificador legible del registro: id, folio, clave, o la PK compuesta unida con «:». @param array<string,mixed> $fila */
    public static function idRegistro(Tabla $t, array $fila): ?string
    {
        foreach (['id', 'folio', 'clave'] as $c) {
            if (isset($fila[$c]) && !is_array($fila[$c])) {
                return (string) $fila[$c];
            }
        }
        $partes = [];
        foreach ($t->pk as $c) {
            if (isset($fila[$c])) {
                $partes[] = (string) $fila[$c];
            }
        }
        return $partes ? implode(':', $partes) : null;
    }

    /**
     * Registra un INSERT/UPDATE en inv_bitacora (misma forma que el trigger bitacora_trigger de Postgres).
     * @param array<string,mixed>|null $viejo
     * @param array<string,mixed> $nuevo
     */
    public static function bitacoraEscritura(Ctx $ctx, Tabla $t, string $op, ?array $viejo, array $nuevo): void
    {
        if (!(bool) $ctx->cfg->get('bitacora.en_php', true)) {
            return;
        }
        if (in_array($t->nombre, self::SIN_BITACORA, true) || ($op === 'insert' && in_array($t->nombre, self::SOLO_UPDATE, true))) {
            return;
        }
        if ($op === 'update' && $viejo !== null && $viejo == $nuevo) {
            return;   // UPDATE sin cambios reales: no se registra
        }
        self::escribir(
            $ctx,
            $t->nombre,
            self::idRegistro($t, $nuevo),
            strtoupper($op),
            $viejo !== null ? self::limpiar($viejo) : null,
            self::limpiar($nuevo)
        );
    }

    /**
     * Inserta una fila en inv_bitacora.
     * @param array<string,mixed>|null $antes
     * @param array<string,mixed>|null $despues
     */
    public static function escribir(Ctx $ctx, string $tabla, ?string $registroId, string $accion, ?array $antes, ?array $despues, ?string $nombre = null): void
    {
        $ctx->db->ejecutar(
            'INSERT INTO inv_bitacora (fecha, usuario_id, usuario_nombre, tabla, registro_id, accion, antes, despues) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                Clock::sql(),
                $ctx->actorId,
                $nombre ?? $ctx->actorNombre ?? 'Sistema',
                $tabla,
                $registroId,
                $accion,
                $antes !== null ? json_encode($antes, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR) : null,
                $despues !== null ? json_encode($despues, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR) : null,
            ]
        );
    }
}
