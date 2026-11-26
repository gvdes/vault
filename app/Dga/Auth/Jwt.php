<?php
declare(strict_types=1);

namespace Dga\Auth;

use Dga\Errors\ApiError;

/** JWT HS256 mínimo (sin dependencias). Solo acepta alg=HS256; compara la firma en tiempo constante. */
final class Jwt
{
    /** @param array<string,mixed> $claims */
    public static function firmar(array $claims, string $secreto): string
    {
        self::exigirSecretoValido($secreto);
        $h = self::b64(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $p = self::b64(json_encode($claims, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES));
        $s = self::b64(hash_hmac('sha256', "$h.$p", $secreto, true));
        return "$h.$p.$s";
    }

    /**
     * @return array<string,mixed> claims validados (firma, alg y vigencia)
     * @throws ApiError 401 si el token es inválido o expiró
     */
    public static function verificar(string $token, string $secreto, int $ahora): array
    {
        self::exigirSecretoValido($secreto);
        $partes = explode('.', $token);
        if (count($partes) !== 3 || strlen($token) > 4096) {
            throw ApiError::noAutenticado('JWT inválido.', 'PGRST301');
        }
        [$h, $p, $s] = $partes;
        $cab = json_decode((string) self::desb64($h), true);
        if (!is_array($cab) || ($cab['alg'] ?? null) !== 'HS256') {
            throw ApiError::noAutenticado('JWT inválido.', 'PGRST301');
        }
        $esperada = self::b64(hash_hmac('sha256', "$h.$p", $secreto, true));
        if (!hash_equals($esperada, $s)) {
            throw ApiError::noAutenticado('JWT inválido.', 'PGRST301');
        }
        $claims = json_decode((string) self::desb64($p), true);
        if (!is_array($claims)) {
            throw ApiError::noAutenticado('JWT inválido.', 'PGRST301');
        }
        if (!isset($claims['exp']) || !is_int($claims['exp']) || $claims['exp'] <= $ahora) {
            throw ApiError::noAutenticado('JWT expirado.', 'PGRST303');
        }
        if (!isset($claims['sub']) || !is_string($claims['sub']) || !isset($claims['jti']) || !is_string($claims['jti'])) {
            throw ApiError::noAutenticado('JWT inválido.', 'PGRST301');
        }
        return $claims;
    }

    /** Falla cerrado: sin secreto, con uno corto o con el texto de ejemplo de config.example.php (CAMBIAR…) no se firma ni se acepta nada. */
    private static function exigirSecretoValido(string $secreto): void
    {
        if (strlen($secreto) < 32 || str_starts_with($secreto, 'CAMBIAR')) {
            throw new \RuntimeException('jwt.secret debe tener al menos 32 caracteres y no puede ser el valor de ejemplo (CAMBIAR…).');
        }
    }

    private static function b64(string $d): string
    {
        return rtrim(strtr(base64_encode($d), '+/', '-_'), '=');
    }

    private static function desb64(string $d): string|false
    {
        return base64_decode(strtr($d, '-_', '+/'), true);
    }
}
