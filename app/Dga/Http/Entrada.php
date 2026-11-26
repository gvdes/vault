<?php
declare(strict_types=1);

namespace Dga\Http;

use Dga\Config;
use Dga\Errors\ApiError;
use Illuminate\Http\Request as LaravelRequest;

/**
 * La petición HTTP tal como la necesita el motor (Rest, Storage, Auth): cabeceras en minúsculas, IP del cliente, cuerpo JSON crudo
 * y cadena de consulta CRUDA. La consulta se parsea a mano porque PHP (y `$request->query()`) mezclan nombres con puntos y pierden
 * las claves repetidas que usa PostgREST (`col=gt.1&col=lt.5`, `or=(...)`, `not.`...).
 */
final class Entrada
{
    /**
     * @param list<array{0:string,1:string}> $query pares clave/valor en orden, con repetidos
     * @param array<string,string> $cabeceras nombres en minúsculas
     */
    public function __construct(
        public readonly string $metodo,
        public readonly string $ruta,
        public readonly array $query,
        public readonly array $cabeceras,
        public readonly string $ip,
        private readonly LaravelRequest $laravel,
        private readonly int $maxCuerpo,
        public readonly bool $https = false,
    ) {
    }

    /** Arma la entrada a partir de la petición de Laravel (una sola vez por petición: queda en los atributos). */
    public static function desde(LaravelRequest $r, Config $cfg): self
    {
        $guardada = $r->attributes->get('dga.entrada');
        if ($guardada instanceof self) {
            return $guardada;
        }
        $server = $r->server;
        $path = (string) parse_url((string) $server->get('REQUEST_URI', '/'), PHP_URL_PATH);
        $pos = strpos($path, '/api/');
        $ruta = $pos === false ? ($path === '/api' ? '/' : $path) : substr($path, $pos + 4);

        $query = [];
        $qs = (string) $server->get('QUERY_STRING', '');
        if (strlen($qs) > 65536) {
            throw new ApiError(414, 'La consulta es demasiado larga.', 'PGRST100');
        }
        foreach (explode('&', $qs) as $par) {
            if ($par === '') {
                continue;
            }
            $kv = explode('=', $par, 2);
            $query[] = [urldecode($kv[0]), urldecode($kv[1] ?? '')];
        }

        $cab = [];
        foreach ($r->headers->all() as $n => $valores) {
            $cab[strtolower((string) $n)] = (string) ($valores[0] ?? '');
        }

        $ip = (string) $server->get('REMOTE_ADDR', '0.0.0.0');
        $confiar = (bool) $cfg->get('app.confiar_proxy', false);
        if ($confiar && isset($cab['x-forwarded-for'])) {
            // Un proxy de confianza AÑADE la IP del cliente al final de X-Forwarded-For; lo anterior lo puede escribir el propio cliente
            // (para saltarse el límite de tasa). Por eso se toma la ÚLTIMA dirección válida, no la primera.
            $lista = array_map('trim', explode(',', $cab['x-forwarded-for']));
            $ultima = end($lista);
            if (is_string($ultima) && filter_var($ultima, FILTER_VALIDATE_IP)) {
                $ip = $ultima;
            }
        }
        $https = self::esHttps($r, $confiar);

        $e = new self(
            strtoupper((string) $server->get('REQUEST_METHOD', 'GET')),
            $ruta === '' ? '/' : $ruta,
            $query,
            $cab,
            $ip,
            $r,
            (int) $cfg->get('limites.max_cuerpo', 2097152),
            $https
        );
        $r->attributes->set('dga.entrada', $e);
        return $e;
    }

    /** ¿La petición llegó por HTTPS (directo o, con proxy de confianza, por X-Forwarded-Proto)? */
    public static function esHttps(LaravelRequest $r, bool $confiarProxy): bool
    {
        $server = $r->server;
        $h = $server->get('HTTPS');
        return ($h !== null && $h !== '' && strtolower((string) $h) !== 'off')
            || (int) $server->get('SERVER_PORT', 0) === 443
            || ($confiarProxy && strtolower(trim(explode(',', (string) $r->headers->get('x-forwarded-proto', ''))[0])) === 'https');
    }

    public function cab(string $n): ?string
    {
        return $this->cabeceras[strtolower($n)] ?? null;
    }

    /** Primer valor de un parámetro de consulta, o null. */
    public function param(string $clave): ?string
    {
        foreach ($this->query as [$k, $v]) {
            if ($k === $clave) {
                return $v;
            }
        }
        return null;
    }

    public function token(): ?string
    {
        $a = $this->cab('authorization');
        if ($a === null || $a === '') {
            return null;
        }
        if (!preg_match('/^Bearer\s+(\S+)$/i', $a, $m)) {
            throw ApiError::noAutenticado('Cabecera Authorization inválida.', 'PGRST301');
        }
        return $m[1];
    }

    public function cuerpoCrudo(): string
    {
        $len = (int) ($this->cab('content-length') ?? 0);
        if ($len > $this->maxCuerpo) {
            throw new ApiError(413, 'El cuerpo de la petición es demasiado grande.', 'PGRST413');
        }
        $datos = $this->laravel->getContent();
        if (strlen((string) $datos) > $this->maxCuerpo) {
            throw new ApiError(413, 'El cuerpo de la petición es demasiado grande.', 'PGRST413');
        }
        return (string) $datos;
    }

    /**
     * Cuerpo JSON decodificado (objetos como stdClass para conservar «{}»). Vacío -> null. Profundidad máx. 32.
     * @throws ApiError 400 si no es JSON válido
     */
    public function json(): mixed
    {
        $crudo = $this->cuerpoCrudo();
        if (trim($crudo) === '') {
            return null;
        }
        try {
            return json_decode($crudo, false, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw ApiError::pedidoInvalido('El cuerpo no es JSON válido.', 'PGRST102');
        }
    }
}
