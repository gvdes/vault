<?php
declare(strict_types=1);

namespace Dga;

/** Configuración del motor: envuelve config('dga') de Laravel (ver config/dga.php y .env). Acceso con puntos: get('limites.max_filas'). */
final class Config
{
    private static ?Config $actual = null;

    /** @param array<string,mixed> $datos */
    public function __construct(private array $datos)
    {
    }

    /** Configuración vigente (se arma una vez por proceso a partir de config('dga')). */
    public static function actual(): self
    {
        if (self::$actual === null) {
            $datos = config('dga');
            if (!is_array($datos)) {
                throw new \RuntimeException('Falta la configuración dga (config/dga.php).');
            }
            // Datos de la conexión (sin la contraseña): los usa la caché del esquema y los diagnósticos.
            $c = (array) config('database.connections.mysql', []);
            $datos['db'] = ['host' => $c['host'] ?? null, 'port' => $c['port'] ?? null, 'name' => $c['database'] ?? null, 'user' => $c['username'] ?? null];
            self::$actual = new self($datos);
        }
        return self::$actual;
    }

    /** Descarta la instancia (pruebas y cambios de configuración en el mismo proceso). */
    public static function olvidar(): void
    {
        self::$actual = null;
    }

    public function get(string $clave, mixed $defecto = null): mixed
    {
        $v = $this->datos;
        foreach (explode('.', $clave) as $p) {
            if (!is_array($v) || !array_key_exists($p, $v)) {
                return $defecto;
            }
            $v = $v[$p];
        }
        return $v;
    }

    public function esProduccion(): bool
    {
        return (string) $this->get('app.entorno', 'produccion') === 'produccion';
    }
}
