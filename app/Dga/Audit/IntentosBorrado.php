<?php
declare(strict_types=1);

namespace Dga\Audit;

use Dga\Clock;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Log;
use Dga\Support\Ids;

/**
 * Intentos de borrado (migración 021): se DETECTAN, se REGISTRAN en inv_bitacora y se AVISAN a Dirección; nada se borra nunca.
 * Dos orígenes:
 *   1) HTTP: la API recibe un DELETE (405) -> registrarHttp()
 *   2) Base de datos: un DELETE/UPDATE prohibido llega a un trigger BEFORE (m004_triggers.sql); como el SIGNAL revierte los
 *      INSERT transaccionales del propio trigger, el trigger escribe ANTES en inv_intentos_borrado_log (MyISAM, no
 *      transaccional) y php artisan dga:intentos-borrado llama a procesarLog() para pasarlos a bitácora + correo.
 */
final class IntentosBorrado
{
    /**
     * Registra un DELETE recibido por HTTP. Devuelve cuántos avisos se encolaron.
     * Un anónimo NO se registra (la ruta ya responde 401): si pudiera, cualquiera en internet inundaría la bitácora de Dirección.
     */
    public static function registrarHttp(Ctx $ctx, string $tabla, ?string $registroId, string $via = 'http'): int
    {
        if ($ctx->esAnon()) {
            return 0;
        }
        return self::registrar($ctx->db, $ctx->cfg, [
            'tabla' => $tabla,
            'registro_id' => $registroId,
            'accion' => 'DELETE',
            'actor_id' => $ctx->actorId,
            'actor_nombre' => $ctx->actorNombre,
            'actor_rol' => $ctx->rol,
            'via' => $via,
            'ip' => $ctx->ip,
            'antes' => null,
        ]);
    }

    /**
     * Pasa a bitácora (y avisa) las filas pendientes de inv_intentos_borrado_log. Idempotente: cada fila se «reclama» con un
     * UPDATE condicionado antes de procesarla. Devuelve cuántas procesó.
     */
    public static function procesarLog(Db $db, Config $cfg): int
    {
        $n = 0;
        $filas = $db->todos('SELECT * FROM inv_intentos_borrado_log WHERE procesado = 0 ORDER BY id LIMIT 500');
        foreach ($filas as $f) {
            if ($db->afectadas('UPDATE inv_intentos_borrado_log SET procesado = 1, procesado_at = ? WHERE id = ? AND procesado = 0', [Clock::sql(), $f['id']]) !== 1) {
                continue;   // otro proceso la tomó
            }
            try {
                self::registrar($db, $cfg, [
                    'tabla' => (string) $f['tabla'],
                    'registro_id' => $f['registro_id'],
                    'accion' => (string) $f['accion'],
                    'actor_id' => $f['actor_id'],
                    'actor_nombre' => $f['actor_nombre'],
                    'actor_rol' => $f['actor_rol'],
                    'via' => 'trigger:' . ($f['via'] ?? 'bd'),
                    'ip' => null,
                    'antes' => is_string($f['antes_json']) ? json_decode($f['antes_json'], true) : null,
                    'db_usuario' => $f['db_usuario'],
                    'fecha' => (string) $f['fecha'],
                ]);
                $n++;
            } catch (\Throwable $e) {
                $db->ejecutar('UPDATE inv_intentos_borrado_log SET procesado = 0, procesado_at = NULL WHERE id = ?', [$f['id']]);
                Log::error('No se pudo procesar un intento de borrado', ['id' => $f['id'], 'error' => $e->getMessage()]);
                break;
            }
        }
        return $n;
    }

    /**
     * Escribe la bitácora y encola el aviso (máximo un correo por usuario+tabla dentro de la ventana
     * `alerta_borrado_ventana_minutos` de cmp_config, 5 por omisión; 0 = uno por intento).
     * @param array<string,mixed> $d
     */
    private static function registrar(Db $db, Config $cfg, array $d): int
    {
        $accion = strtoupper((string) $d['accion']) === 'UPDATE' ? 'intento_modificar' : 'intento_borrado';
        $nombre = ($d['actor_nombre'] ?? null) !== null && $d['actor_nombre'] !== '' ? (string) $d['actor_nombre'] : 'Sistema (sin sesión)';
        $rol = ($d['actor_rol'] ?? null) !== null ? (string) $d['actor_rol'] : 'sin sesión';
        $ahora = Clock::ahora();
        $ventana = max(0.0, self::cfgNum($db, 'alerta_borrado_ventana_minutos', 5.0));

        $ya = $ventana > 0 && $db->valor(
            'SELECT 1 FROM inv_bitacora WHERE accion = ? AND tabla = ? AND usuario_id <=> ? AND fecha >= ? LIMIT 1',
            [$accion, $d['tabla'], $d['actor_id'], Clock::sql($ahora->modify('-' . (int) round($ventana * 60) . ' seconds'))]
        ) !== null;

        $avisados = 0;
        if (!$ya) {
            try {
                $avisados = self::alertarDireccion($db, $d, $nombre, $rol, $accion, $ahora);
            } catch (\Throwable $e) {
                Log::error('No se pudo encolar el aviso de intento de borrado', ['error' => $e->getMessage()]);
            }
        }

        $antes = is_array($d['antes'] ?? null) ? Audit::limpiar($d['antes']) : null;
        $despues = array_filter([
            'rol' => $rol,
            'motivo' => $accion === 'intento_borrado' ? 'DELETE cancelado: en esta plataforma nada se borra' : 'UPDATE cancelado: la tabla es de solo inserción',
            'avisados' => $avisados,
            'agrupado' => $ya,
            'via' => $d['via'] ?? null,
            'db_usuario' => $d['db_usuario'] ?? null,
            'ip' => $d['ip'] ?? null,
        ], static fn ($v) => $v !== null);
        $db->ejecutar(
            'INSERT INTO inv_bitacora (fecha, usuario_id, usuario_nombre, tabla, registro_id, accion, antes, despues) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                isset($d['fecha']) ? Clock::sql(new \DateTimeImmutable((string) $d['fecha'] . ' UTC')) : Clock::sql($ahora),
                $d['actor_id'], $nombre, $d['tabla'], $d['registro_id'], $accion,
                $antes !== null ? json_encode($antes, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR) : null,
                json_encode($despues, JSON_UNESCAPED_UNICODE),
            ]
        );
        return $avisados;
    }

    /** @param array<string,mixed> $d */
    private static function alertarDireccion(Db $db, array $d, string $nombre, string $rol, string $accion, \DateTimeImmutable $ahora): int
    {
        $esc = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $base = self::cfgTexto($db, 'url_base', '');
        $cuando = $ahora->setTimezone(new \DateTimeZone('America/Mexico_City'))->format('d/m/Y H:i') . ' (hora de México)';
        $queHizo = $accion === 'intento_borrado' ? 'borrar' : 'modificar un registro de solo inserción en';
        $asunto = 'ALERTA: intento de ' . ($accion === 'intento_borrado' ? 'borrar un registro' : 'modificar un registro protegido') . ' de ' . $d['tabla'] . ' por ' . $nombre;
        $html = '<p><b>Alerta de seguridad.</b> Alguien intentó <b>' . $queHizo . '</b> un registro. '
            . '<b>El registro NO cambió</b>: en esta plataforma nada se borra (solo baja, cancelación o desactivación con motivo).</p>'
            . '<table role="presentation" style="border-collapse:collapse;font-size:13px;margin:6px 0">'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Quién</td><td><b>' . $esc($nombre) . '</b></td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Rol</td><td>' . $esc($rol) . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Tabla</td><td>' . $esc((string) $d['tabla']) . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Registro</td><td>' . $esc((string) ($d['registro_id'] ?? '(sin identificador)')) . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Cuándo</td><td>' . $esc($cuando) . '</td></tr></table>'
            . '<p style="font-size:12px;color:#6b7280">Cada intento queda en la Bitácora. Si varios ocurren seguidos, este es el único correo.'
            . ($base !== '' ? ' Bitácora: <a href="' . $esc($base) . '/bitacora">' . $esc($base) . '/bitacora</a>.' : '') . '</p>';

        $n = 0;
        $dest = $db->todos("SELECT nombre, correo FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"direccion\"') AND TRIM(correo) <> ''");
        foreach ($dest as $p) {
            $db->ejecutar(
                'INSERT INTO cmp_notificaciones (id, para_correo, para_nombre, asunto, cuerpo_html, tipo, requisicion_id, estado, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)',
                [Ids::nuevo(), $p['correo'], $p['nombre'], $asunto, $html, 'alerta_seguridad', 'pendiente', Clock::sql($ahora)]
            );
            $n++;
        }
        return $n;
    }

    private static function cfgNum(Db $db, string $clave, float $def): float
    {
        $v = $db->valor('SELECT valor FROM cmp_config WHERE clave = ?', [$clave]);
        if ($v === null) {
            return $def;
        }
        $x = json_decode((string) $v, true);
        return is_numeric($x) ? (float) $x : $def;
    }

    private static function cfgTexto(Db $db, string $clave, string $def): string
    {
        $v = $db->valor('SELECT valor FROM cmp_config WHERE clave = ?', [$clave]);
        $x = $v === null ? null : json_decode((string) $v, true);
        return is_string($x) ? $x : $def;
    }
}
