<?php
declare(strict_types=1);

/**
 * Del harness: crea varias cuentas con `php artisan dga:usuario crear` ARRANCANDO LARAVEL UNA SOLA VEZ (cada `artisan` aparte tarda
 * ~2 s). Entrada (stdin): JSON [{"usuario":"admin","nombre":"Usuario admin","rol":"admin","password":"..."}]. La contraseña pasa por
 * una variable de entorno (--password-env), nunca por argumento. Sale con 1 si alguna falla.
 */

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;

$raiz = dirname(__DIR__, 2);
require $raiz . '/vendor/autoload.php';
$app = require $raiz . '/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$lista = json_decode((string) stream_get_contents(STDIN), true);
$estado = 0;
foreach (is_array($lista) ? $lista : [] as $u) {
    putenv('DGA_PW=' . $u['password']);
    $codigo = Artisan::call('dga:usuario', [
        'accion' => 'crear',
        'usuario' => $u['usuario'],
        '--nombre' => $u['nombre'],
        '--rol' => $u['rol'],
        '--password-env' => 'DGA_PW',
    ]);
    echo Artisan::output();
    if ($codigo !== 0) {
        $estado = 1;
    }
}
exit($estado);
