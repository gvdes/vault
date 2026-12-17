<?php

use App\Http\Controllers\Dga\AuthController;
use App\Http\Controllers\Dga\OpcionesController;
use App\Http\Controllers\Dga\RestController;
use App\Http\Controllers\Dga\RpcController;
use App\Http\Controllers\Dga\SaludController;
use App\Http\Controllers\Dga\StorageController;
use App\Http\Middleware\AutenticarDga;
use App\Http\Middleware\LimitarCuerpo;
use App\Http\Middleware\ModuloCompras;
use Illuminate\Support\Facades\Route;

/*
 * Rutas de la API (Laravel les antepone /api). Contrato idéntico al del backend original: ver ARQUITECTURA.md §4.
 * Los controladores son delgados: la lógica está en el motor (app/Dga). Para REST, RPC y Storage el verbo se resuelve en el
 * controlador (DELETE/PUT => 405 con bitácora y alerta a Dirección; el mismo orden de errores que siempre: sesión, ruta, permiso).
 */
$todos = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

Route::get('salud', SaludController::class);

Route::middleware(LimitarCuerpo::class)->prefix('auth')->group(function (): void {
    Route::post('login', [AuthController::class, 'login']);
    Route::get('session', [AuthController::class, 'session']);
    Route::post('refresh', [AuthController::class, 'refresh']);
    Route::post('logout', [AuthController::class, 'logout']);
});

Route::middleware(AutenticarDga::class)->group(function () use ($todos): void {
    // ModuloCompras: con DGA_MODULO_COMPRAS=false responde 503 `modulo_inactivo` en las RPC y escrituras del proceso de compras (config/dga.php -> modulos).
    Route::middleware([LimitarCuerpo::class, ModuloCompras::class])->group(function () use ($todos): void {
        Route::match($todos, 'rest/{tabla}', [RestController::class, 'atender']);
        Route::match($todos, 'rpc/{nombre}', [RpcController::class, 'ejecutar']);
    });
    // Las subidas son multipart: su tope es storage.max_bytes (se valida en Dga\Storage\Storage), no limites.max_cuerpo.
    Route::match($todos, 'storage/{bucket}', [StorageController::class, 'atender']);
    Route::match($todos, 'storage/{bucket}/{ruta}', [StorageController::class, 'atender'])->where('ruta', '.*');
});

// Un OPTIONS que no es preflight de CORS (sin Access-Control-Request-Method) también se contesta 204, como siempre.
Route::options('{ruta}', OpcionesController::class)->where('ruta', '.*');
