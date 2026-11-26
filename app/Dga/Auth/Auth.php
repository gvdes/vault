<?php
declare(strict_types=1);

namespace Dga\Auth;

use Dga\Clock;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Log;

/**
 * Autenticación propia (reemplaza a Supabase Auth): usuario + contraseña (bcrypt) -> JWT HS256 de 8 h.
 * Anti fuerza bruta por usuario+IP (5 fallos en 15 min => bloqueo temporal), mensajes genéricos y tiempo constante
 * (siempre se ejecuta password_verify, aunque el usuario no exista o esté bloqueado).
 */
final class Auth
{
    /** Hash bcrypt (costo 10) de una contraseña aleatoria descartada: se verifica contra él cuando el usuario no existe. */
    private const HASH_FALSO = '$2y$10$H54TrGGTpDFOka4Ts80B/u/kNUFQaqxaEfkVpubpPbfoprtHlNAMi';

    public const MSG_CREDENCIALES = 'Usuario o contraseña incorrectos.';
    public const MSG_BLOQUEO = 'Demasiados intentos fallidos. Espere unos minutos e intente de nuevo.';

    /**
     * @return array{access_token:string,token_type:string,expires_in:int,user:array<string,mixed>}
     * @throws ApiError 400 pedido mal formado, 401 credenciales, 429 bloqueo temporal
     */
    public static function login(Db $db, Config $cfg, string $username, string $password, string $ip): array
    {
        $usuario = strtolower(trim($username));
        if ($usuario === '' || strlen($usuario) > 64 || $password === '' || strlen($password) > 1024) {
            throw ApiError::pedidoInvalido('Indique usuario y contraseña.');
        }
        $ahora = Clock::ahora();
        $maxFallos = (int) $cfg->get('limites.login_max_fallos', 5);
        $ventana = (int) $cfg->get('limites.login_ventana_min', 15) * 60;
        $maxIp = (int) $cfg->get('limites.login_max_fallos_ip', 30);
        $desde = Clock::sql($ahora->modify("-$ventana seconds"));

        // ¿Bloqueado? Fallos de este usuario desde esta IP en la ventana (después del último acierto) o demasiados desde la IP.
        $ultimoOk = $db->valor('SELECT MAX(creado_at) FROM auth_intentos WHERE username = ? AND ip = ? AND exitoso = 1', [$usuario, $ip]);
        $inicio = ($ultimoOk !== null && (string) $ultimoOk > $desde) ? (string) $ultimoOk : $desde;
        $fallosUsuario = (int) $db->valor('SELECT COUNT(*) FROM auth_intentos WHERE username = ? AND ip = ? AND exitoso = 0 AND creado_at > ?', [$usuario, $ip, $inicio]);
        $fallosIp = (int) $db->valor('SELECT COUNT(*) FROM auth_intentos WHERE ip = ? AND exitoso = 0 AND creado_at > ?', [$ip, $desde]);
        $bloqueado = $fallosUsuario >= $maxFallos || $fallosIp >= $maxIp;

        $fila = $db->uno('SELECT id, username, display_name, role, participante_id, activo, password_hash FROM profiles WHERE username = ?', [$usuario]);
        $hash = ($fila !== null && is_string($fila['password_hash']) && $fila['password_hash'] !== '') ? $fila['password_hash'] : self::HASH_FALSO;
        $correcta = strlen($password) <= 72 ? password_verify($password, $hash) : false;

        if ($bloqueado) {
            $retry = max(60, $ventana);
            $primero = $db->valor('SELECT MIN(creado_at) FROM auth_intentos WHERE username = ? AND ip = ? AND exitoso = 0 AND creado_at > ?', [$usuario, $ip, $inicio]);
            if ($primero !== null) {
                $retry = max(1, (int) strtotime((string) $primero . ' UTC') + $ventana - $ahora->getTimestamp());
            }
            Log::aviso('Login bloqueado por intentos fallidos', ['usuario' => $usuario, 'ip' => $ip]);
            throw new ApiError(429, self::MSG_BLOQUEO, 'too_many_attempts', (string) $retry);
        }

        if ($fila === null || !$correcta || (int) $fila['activo'] !== 1) {
            $db->ejecutar('INSERT INTO auth_intentos (username, ip, exitoso, creado_at) VALUES (?, ?, 0, ?)', [$usuario, $ip, Clock::sql($ahora)]);
            throw new ApiError(401, self::MSG_CREDENCIALES, 'invalid_credentials');
        }

        $db->ejecutar('INSERT INTO auth_intentos (username, ip, exitoso, creado_at) VALUES (?, ?, 1, ?)', [$usuario, $ip, Clock::sql($ahora)]);
        $db->ejecutar('UPDATE profiles SET ultimo_login_at = ? WHERE id = ?', [Clock::sql($ahora), $fila['id']]);
        self::purgarViejos($db, $ahora);

        return self::emitir($cfg, $fila, $ahora, $ahora->getTimestamp());
    }

    /**
     * Renueva la sesión: con un token VÁLIDO (firma, vigencia, no revocado, usuario activo y emitido después del último cambio de
     * seguridad) emite uno nuevo con otro `jti` y otra vigencia (jwt.ttl). El rol se relee de la base. Diseño:
     *  - El token anterior NO se revoca de golpe: queda revocado a los `jwt.refresh_gracia` segundos (60 por omisión), para que dos
     *    pestañas o una petición en vuelo con el token viejo no fallen. Pasada la gracia deja de servir aunque no haya expirado.
     *  - La sesión tiene un tope absoluto (`jwt.refresh_max`, 7 días por omisión, 0 = sin tope) contado desde el LOGIN original
     *    (claim `ses`, que la renovación hereda): un token robado no se puede renovar para siempre.
     *  - Un token expirado, revocado, manipulado, de un usuario desactivado o anterior a un cambio de contraseña/rol NO se renueva.
     * @return array{access_token:string,token_type:string,expires_in:int,user:array<string,mixed>}
     * @throws ApiError 401
     */
    public static function refrescar(Db $db, Config $cfg, string $token): array
    {
        [$claims, $f] = self::validar($db, $cfg, $token);
        $ahora = Clock::ahora();
        $ses = (int) ($claims['ses'] ?? $claims['iat'] ?? 0);
        $max = (int) $cfg->get('jwt.refresh_max', 604800);
        if ($max > 0 && $ahora->getTimestamp() - $ses > $max) {
            throw ApiError::noAutenticado('La sesión llegó a su duración máxima: vuelva a iniciar sesión.', 'session_too_old');
        }
        $gracia = max(0, (int) $cfg->get('jwt.refresh_gracia', 60));
        $db->ejecutar(
            'INSERT INTO auth_revocados (jti, usuario_id, expira_at, revocado_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE revocado_at = LEAST(revocado_at, VALUES(revocado_at))',
            [$claims['jti'], $claims['sub'], Clock::sql(new \DateTimeImmutable('@' . (int) $claims['exp'])), Clock::sql($ahora->modify("+$gracia seconds"))]
        );
        return self::emitir($cfg, $f, $ahora, $ses);
    }

    /**
     * @param array<string,mixed> $fila perfil (id, role, ...)
     * @return array{access_token:string,token_type:string,expires_in:int,user:array<string,mixed>}
     */
    private static function emitir(Config $cfg, array $fila, \DateTimeImmutable $ahora, int $inicioSesion): array
    {
        $ttl = (int) $cfg->get('jwt.ttl', 28800);
        $claims = [
            'iss' => (string) $cfg->get('jwt.emisor', 'dga'),
            'sub' => $fila['id'],
            'role' => $fila['role'],
            'jti' => bin2hex(random_bytes(16)),
            'iat' => $ahora->getTimestamp(),
            'ims' => (int) $ahora->format('Uv'),   // emisión en milisegundos: precisión para «token_valido_desde»
            'ses' => $inicioSesion,                // inicio de la sesión (login original); las renovaciones lo conservan
            'exp' => $ahora->getTimestamp() + $ttl,
        ];
        return [
            'access_token' => Jwt::firmar($claims, (string) $cfg->get('jwt.secret', '')),
            'token_type' => 'bearer',
            'expires_in' => $ttl,
            'user' => self::usuarioPublico($fila),
        ];
    }

    /**
     * Valida el token y devuelve el contexto del usuario. El rol y el estado «activo» se leen SIEMPRE de la base
     * (desactivar a alguien o cambiarle el rol surte efecto de inmediato, sin esperar a que expire su token).
     * @throws ApiError 401
     */
    public static function desdeToken(Db $db, Config $cfg, string $token, ?string $ip = null): Ctx
    {
        [, $f] = self::validar($db, $cfg, $token);
        return new Ctx($db, $cfg, (string) $f['id'], (string) $f['display_name'], (string) $f['role'], $f['participante_id'] !== null ? (string) $f['participante_id'] : null, 'api', $ip);
    }

    /**
     * Todas las comprobaciones de un token: firma/alg/vigencia, no revocado (la revocación puede tener fecha futura: «gracia» de
     * una renovación), usuario existente y activo, y emitido después del último cambio de seguridad.
     * @return array{0:array<string,mixed>,1:array<string,mixed>} [claims, fila de profiles]
     * @throws ApiError 401
     */
    private static function validar(Db $db, Config $cfg, string $token): array
    {
        $ahora = Clock::ahora();
        $claims = Jwt::verificar($token, (string) $cfg->get('jwt.secret', ''), $ahora->getTimestamp());
        if ($db->valor('SELECT 1 FROM auth_revocados WHERE jti = ? AND revocado_at <= ?', [$claims['jti'], Clock::sql($ahora)]) !== null) {
            throw ApiError::noAutenticado('Sesión cerrada.', 'PGRST301');
        }
        $f = $db->uno('SELECT id, username, display_name, role, participante_id, activo, token_valido_desde FROM profiles WHERE id = ?', [$claims['sub']]);
        if ($f === null || (int) $f['activo'] !== 1) {
            throw ApiError::noAutenticado('Usuario inactivo o inexistente.', 'PGRST301');
        }
        if ($f['token_valido_desde'] !== null) {
            // Los tokens emitidos ANTES de la última acción de seguridad (cambio de contraseña/rol, desactivación) ya no valen.
            $minimoMs = (int) (new \DateTimeImmutable((string) $f['token_valido_desde'] . ' UTC'))->format('Uv');
            $emitidoMs = (int) ($claims['ims'] ?? ((int) ($claims['iat'] ?? 0) * 1000));
            if ($emitidoMs < $minimoMs) {
                throw ApiError::noAutenticado('Sesión invalidada: vuelva a iniciar sesión.', 'PGRST301');
            }
        }
        return [$claims, $f];
    }

    /** Revoca el jti del token (logout): deja de valer aunque no haya expirado. */
    public static function revocar(Db $db, Config $cfg, string $token): void
    {
        $claims = Jwt::verificar($token, (string) $cfg->get('jwt.secret', ''), Clock::ahora()->getTimestamp());
        $db->ejecutar(
            'INSERT INTO auth_revocados (jti, usuario_id, expira_at, revocado_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE revocado_at = LEAST(revocado_at, VALUES(revocado_at))',
            [$claims['jti'], $claims['sub'], Clock::sql((new \DateTimeImmutable('@' . (int) $claims['exp']))), Clock::sql()]
        );
    }

    /** @param array<string,mixed> $f @return array<string,mixed> */
    public static function usuarioPublico(array $f): array
    {
        return [
            'id' => $f['id'],
            'username' => $f['username'],
            'display_name' => $f['display_name'],
            'role' => $f['role'],
            'participante_id' => $f['participante_id'] ?? null,
        ];
    }

    /** Limpieza ocasional (≈2 % de los logins) de intentos antiguos y tokens revocados ya expirados. Mejor esfuerzo. */
    private static function purgarViejos(Db $db, \DateTimeImmutable $ahora): void
    {
        if (random_int(1, 50) !== 1) {
            return;
        }
        try {
            $db->ejecutar('DELETE FROM auth_intentos WHERE creado_at < ?', [Clock::sql($ahora->modify('-2 days'))]);
            $db->ejecutar('DELETE FROM auth_revocados WHERE expira_at < ?', [Clock::sql($ahora)]);
        } catch (\Throwable) {
            // sin DELETE (usuario de BD endurecido): no pasa nada
        }
    }
}
