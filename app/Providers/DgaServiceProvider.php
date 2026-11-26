<?php
declare(strict_types=1);

namespace App\Providers;

use Dga\Config;
use Dga\Rpc\Ejemplos;
use Dga\Support\Env;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\ServiceProvider;

/**
 * Arranque del motor Dga (lo que hacía src/bootstrap.php): ajustes de la plataforma (config/dga.php + .env, con la vía de
 * pruebas DGA_CONFIG_OVERRIDE), CORS y log derivados de ellos, y registro de los módulos de dominio (guards y RPC de
 * Inventario y Compras, el gancho `bootstrap_extra` de pruebas y las RPC de ejemplo).
 */
final class DgaServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->aplicarOverrideDePruebas();
        $this->derivarConfiguracion();
    }

    public function boot(): void
    {
        mb_internal_encoding('UTF-8');
        // Las trazas de excepción no deben llevar argumentos (podrían incluir contraseñas o tokens en el log).
        @ini_set('zend.exception_ignore_args', '1');
        // Nada se borra: migrate:fresh / refresh / reset / rollback y db:wipe quedan prohibidos (en pruebas se descartan bases enteras).
        DB::prohibitDestructiveCommands(true);
        $this->cargarModulos();
    }

    /**
     * SOLO PARA PRUEBAS: si DGA_CONFIG_OVERRIDE apunta a un archivo PHP que devuelve un arreglo, se mezcla en profundidad sobre
     * config('dga'). Una sección `db` (host, port, name, user, pass) sustituye la conexión `mysql` de Laravel.
     */
    private function aplicarOverrideDePruebas(): void
    {
        $ruta = getenv('DGA_CONFIG_OVERRIDE');
        if (!is_string($ruta) || $ruta === '' || !is_file($ruta)) {
            return;
        }
        $extra = require $ruta;
        if (!is_array($extra)) {
            throw new \RuntimeException("DGA_CONFIG_OVERRIDE ($ruta) debe devolver un arreglo.");
        }
        if (is_array($extra['db'] ?? null)) {
            $db = $extra['db'];
            foreach (['host' => 'host', 'port' => 'port', 'name' => 'database', 'user' => 'username', 'pass' => 'password'] as $de => $a) {
                if (array_key_exists($de, $db)) {
                    config(["database.connections.mysql.$a" => $db[$de]]);
                }
            }
            unset($extra['db']);
        }
        config(['dga' => Env::mezclar((array) config('dga'), $extra)]);
        Config::olvidar();
    }

    /** CORS (config/cors.php) y canal de log salen de los ajustes DGA_*. */
    private function derivarConfiguracion(): void
    {
        // Lista EXACTA de orígenes. Se dan como patrones anclados (no como allowed_origins): con un único origen en la lista, la
        // librería de CORS lo devolvería SIEMPRE en Access-Control-Allow-Origin aunque el origen de la petición sea otro; con patrones
        // solo se refleja el origen que coincide por completo (y se añade Vary: Origin). Con «*» se permite cualquiera (solo pruebas).
        $origenes = array_values(array_filter((array) config('dga.cors.origenes', []), 'is_string'));
        if (in_array('*', $origenes, true)) {
            config(['cors.allowed_origins' => ['*'], 'cors.allowed_origins_patterns' => []]);
        } else {
            config([
                'cors.allowed_origins' => [],
                'cors.allowed_origins_patterns' => array_map(static fn (string $o): string => '#^' . preg_quote($o, '#') . '\z#', $origenes),
            ]);
        }
        $dir = rtrim((string) config('dga.log.dir', ''), '/\\');
        if ($dir !== '') {
            config(['logging.channels.dga.path' => $dir . '/app.log']);
        }
    }

    private function cargarModulos(): void
    {
        foreach (glob(app_path('Dga/Domain/*/registro.php')) ?: [] as $archivo) {
            require_once $archivo;
        }
        $extra = config('dga.bootstrap_extra');
        if (is_string($extra) && $extra !== '' && is_file($extra)) {
            require_once $extra;
        }
        if ((bool) config('dga.rpc.ejemplos', false)) {
            Ejemplos::registrar();
        }
    }
}
