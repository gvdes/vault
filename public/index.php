<?php
declare(strict_types=1);

/**
 * Front controller de la API (Laravel 13). Todas las rutas /api/... llegan aquí (ver .htaccess).
 *
 * Despliegue dividido (Hostinger): la aplicación Laravel vive FUERA de public_html y en public_html/api/ solo se copian este
 * archivo, .htaccess y .user.ini. Junto a este index.php debe existir root.local.php, que devuelve la ruta de la carpeta de la
 * aplicación (absoluta, p. ej. '/home/u123/dga-backend', o relativa a esta carpeta, p. ej. '../../dga-backend'). Si no existe
 * (php -S, desarrollo) se usa la carpeta padre de public/. Si falta o es incorrecta se contesta 500 con un mensaje claro.
 */

use Illuminate\Http\Request;

define('LARAVEL_START', microtime(true));

ini_set('display_errors', '0');
ini_set('display_startup_errors', '0');
error_reporting(E_ALL);
header_remove('X-Powered-By');

// Servidor de desarrollo (php -S): deja pasar archivos estáticos existentes
if (PHP_SAPI === 'cli-server') {
    $p = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    if (is_string($p) && $p !== '/' && is_file(__DIR__ . $p) && !str_ends_with($p, '.php')) {
        return false;
    }
}

$raiz = dirname(__DIR__);
if (is_file(__DIR__ . '/root.local.php')) {
    $r = require __DIR__ . '/root.local.php';
    if (is_string($r) && $r !== '') {
        $abs = preg_match('#^(/|[A-Za-z]:[\\\\/])#', $r) === 1 ? $r : __DIR__ . '/' . $r;
        $real = realpath($abs);
        $raiz = ($real !== false && is_dir($real)) ? $real : '';
    } else {
        $raiz = '';
    }
}
if ($raiz === '' || !is_file($raiz . '/vendor/autoload.php') || !is_file($raiz . '/bootstrap/app.php')) {
    // No se encontró el backend (root.local.php ausente o con ruta equivocada): mensaje claro, sin revelar rutas
    error_log('DGA arranque: no se encontró la aplicación Laravel en «' . $raiz . '» (revise root.local.php)');
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"message":"Servicio no disponible: no se encuentra el backend (revise root.local.php).","code":"XX000","details":null,"hint":null}';
    exit;
}

// La URL pública siempre es /api/...: con el index.php dentro de public_html/api/ el servidor reporta SCRIPT_NAME=/api/index.php y
// Laravel tomaría «/api» como carpeta base y perdería ese prefijo. Se declara el script en la raíz para que las rutas sean /api/...
// $_SERVER['SCRIPT_NAME'] = '/index.php';
// $_SERVER['PHP_SELF'] = '/index.php';
// $_SERVER['SCRIPT_FILENAME'] = __DIR__ . '/index.php';

try {
    // Modo mantenimiento (php artisan down)
    if (file_exists($maintenance = $raiz . '/storage/framework/maintenance.php')) {
        require $maintenance;
    }

    require $raiz . '/vendor/autoload.php';

    /** @var \Illuminate\Foundation\Application $app */
    $app = require_once $raiz . '/bootstrap/app.php';
    // La carpeta public puede estar lejos de la aplicación (Hostinger): se le indica dónde está.
    $app->usePublicPath(__DIR__);

    $app->handleRequest(Request::capture());
} catch (\Throwable $e) {
    // Falla de arranque (vendor incompleto, .env ilegible, PHP antiguo...): respuesta mínima, sin detalles
    error_log('DGA arranque: ' . $e->getMessage());
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo '{"message":"Servicio no disponible: configuración incompleta.","code":"XX000","details":null,"hint":null}';
}
