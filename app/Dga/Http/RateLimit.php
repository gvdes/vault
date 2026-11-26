<?php
declare(strict_types=1);

namespace Dga\Http;

use Dga\Clock;
use Dga\Config;
use Dga\Db;
use Dga\Errors\ApiError;

/**
 * Límite de tasa por IP (ventana fija) para lo que el servicio expone SIN sesión: las RPC públicas (formulario de compras,
 * conteo de auditorías, consulta por QR/liga con token…) y las lecturas anónimas de REST/archivos. Sin llave «anon» y con el
 * servicio abierto a internet, es la barrera contra inundaciones y contra el correo masivo (cmp_crear_requisicion encola correos).
 *
 *  - Se cuenta ANTES de abrir la transacción de la petición (autocommit): un intento rechazado por una regla de negocio y revertido
 *    sigue contando; si no, un atacante pediría errores gratis.
 *  - Contadores en `auth_limite_tasa` (m005), clave = sha256(grupo | ventana | IP). IPv6 se agrupa por /64. Se purgan solos.
 *  - Al pasarse: 429 con `Retry-After` (segundos hasta que acabe la ventana) y mensaje en español.
 *  - Los límites que no afectan a usuarios con sesión (identificados, con bitácora) no se aplican a quien inició sesión.
 *
 * Configuración (config/dga.php, variables DGA_TASA_*, todo opcional):
 *   limites.tasa.activo      bool   (por omisión true; false lo apaga: solo pruebas)
 *   limites.tasa.por_defecto [max, ventana_seg]   RPC pública sin regla propia (300 por minuto y por IP)
 *   limites.tasa.por_rpc     ['nombre_rpc' => [max, ventana_seg], …]   reglas propias (se mezclan con las de fábrica, ver POR_RPC)
 *   limites.tasa.global      ['nombre_rpc' => [max, ventana_seg], …]   tope entre TODAS las IP (botnets; solo cmp_crear_requisicion)
 *   limites.tasa.rest_anon   [max, ventana_seg]   lecturas anónimas de REST y archivos (600 por minuto y por IP)
 */
final class RateLimit
{
    private const POR_DEFECTO = [300, 60];
    private const REST_ANON = [600, 60];
    /** Reglas de fábrica por RPC pública: [máximo de llamadas, ventana en segundos] por IP. */
    private const POR_RPC = [
        'cmp_crear_requisicion' => [30, 600],     // además del tope de 10 / 10 min por solicitante (regla de negocio)
        'cmp_aprobar_por_token' => [60, 600],
        'cmp_confirmar_recibido' => [60, 600],
        'trasladar_material' => [60, 600],
        'auditoria_publica_marcar' => [1200, 600],   // un conteo grande marca cientos de renglones (cada uno con foto)
        'auditoria_publica_enviar' => [60, 600],
    ];
    private const GLOBAL = [
        'cmp_crear_requisicion' => [300, 3600],
    ];

    /** @return array{0:int,1:int}|null */
    private static function regla(mixed $v): ?array
    {
        if (is_array($v) && count($v) === 2 && is_numeric($v[0] ?? null) && is_numeric($v[1] ?? null) && (int) $v[0] > 0 && (int) $v[1] > 0) {
            return [(int) $v[0], (int) $v[1]];
        }
        return null;
    }

    public static function activo(Config $cfg): bool
    {
        return (bool) $cfg->get('limites.tasa.activo', true);
    }

    /** Comprueba y cuenta una llamada a la RPC pública `$nombre` desde `$ip`. @throws ApiError 429 */
    public static function exigirRpc(Db $db, Config $cfg, string $nombre, string $ip): void
    {
        if (!self::activo($cfg)) {
            return;
        }
        $propias = $cfg->get('limites.tasa.por_rpc', []);
        $regla = self::regla(is_array($propias) ? ($propias[$nombre] ?? null) : null)
            ?? self::regla(self::POR_RPC[$nombre] ?? null)
            ?? self::regla($cfg->get('limites.tasa.por_defecto')) ?? self::POR_DEFECTO;
        self::contar($db, "rpc:$nombre", $ip, $regla[0], $regla[1]);
        $globales = $cfg->get('limites.tasa.global');
        $g = self::regla(is_array($globales) ? ($globales[$nombre] ?? null) : (self::GLOBAL[$nombre] ?? null));
        if ($g !== null) {
            self::contar($db, "global:$nombre", '*', $g[0], $g[1]);
        }
    }

    /** Lecturas anónimas de REST y de archivos. @throws ApiError 429 */
    public static function exigirAnonimo(Db $db, Config $cfg, string $ip): void
    {
        if (!self::activo($cfg)) {
            return;
        }
        $r = self::regla($cfg->get('limites.tasa.rest_anon')) ?? self::REST_ANON;
        self::contar($db, 'anon', $ip, $r[0], $r[1]);
    }

    /** IPv4 tal cual; IPv6 reducida a su /64 (quien tiene un IPv6 controla todo el /64). */
    public static function normalizarIp(string $ip): string
    {
        if (!str_contains($ip, ':')) {
            return $ip;
        }
        $bin = @inet_pton($ip);
        if ($bin === false || strlen($bin) !== 16) {
            return $ip;
        }
        return bin2hex(substr($bin, 0, 8)) . '::/64';
    }

    private static function contar(Db $db, string $grupo, string $ip, int $max, int $ventana): void
    {
        $ts = Clock::ahora()->getTimestamp();
        $numero = intdiv($ts, $ventana);
        $clave = hash('sha256', $grupo . '|' . $ventana . '|' . self::normalizarIp($ip));
        $db->ejecutar(
            'INSERT INTO auth_limite_tasa (clave, ventana, grupo, n, expira_at) VALUES (?, ?, ?, 1, ?) ON DUPLICATE KEY UPDATE n = n + 1',
            [$clave, $numero, $grupo, Clock::sql(new \DateTimeImmutable('@' . (($numero + 1) * $ventana + 60)))]
        );
        $n = (int) $db->valor('SELECT n FROM auth_limite_tasa WHERE clave = ? AND ventana = ?', [$clave, $numero]);
        if ($n > $max) {
            $espera = max(1, ($numero + 1) * $ventana - $ts);
            throw new ApiError(429, 'Demasiadas solicitudes desde su conexión. Espere unos minutos e intente de nuevo.', 'too_many_requests', (string) $espera);
        }
        if (random_int(1, 100) === 1) {
            try {
                $db->ejecutar('DELETE FROM auth_limite_tasa WHERE expira_at < ?', [Clock::sql()]);
            } catch (\Throwable) {
                // usuario de BD sin DELETE: no pasa nada (la tabla es pequeña)
            }
        }
    }
}
