<?php
declare(strict_types=1);

/**
 * Apoyo de PRUEBA para los scripts PHP de tests/fixtures que corren fuera de HTTP (sin `php artisan`): arranca Laravel una vez
 * (autoload, providers, módulos de dominio) y devuelve la configuración del motor.
 *
 *   require __DIR__ . '/laravel-boot.php';
 *   $cfg = dga_laravel('/ruta/config-de-la-prueba.php');   // el archivo que escribe el harness (se mezcla sobre config('dga'))
 *   $db = \Dga\Db::conectar();
 */

use Illuminate\Contracts\Console\Kernel;

function dga_laravel(?string $override = null): \Dga\Config
{
    if ($override !== null && $override !== '') {
        putenv('DGA_CONFIG_OVERRIDE=' . $override);
        $_ENV['DGA_CONFIG_OVERRIDE'] = $_SERVER['DGA_CONFIG_OVERRIDE'] = $override;
    }
    static $arrancado = false;
    if (!$arrancado) {
        $raiz = dirname(__DIR__, 2);
        require $raiz . '/vendor/autoload.php';
        $app = require $raiz . '/bootstrap/app.php';
        $app->make(Kernel::class)->bootstrap();
        $arrancado = true;
    }
    return \Dga\Config::actual();
}
