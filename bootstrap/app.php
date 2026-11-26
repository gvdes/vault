<?php

use App\Exceptions\ErroresApi;
use App\Http\Middleware\CabecerasSeguridad;
use App\Http\Middleware\PrepararPeticion;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\InvokeDeferredCallbacks;
use Illuminate\Foundation\Http\Middleware\PreventRequestsDuringMaintenance;
use Illuminate\Http\Middleware\HandleCors;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // Pila global propia: la API es JSON crudo y sin estado. NO se usan TrimStrings, ConvertEmptyStringsToNull, ValidatePostSize,
        // TrustProxies ni ValidatePathEncoding: alterarían el cuerpo/consulta o los códigos de error del contrato.
        // CabecerasSeguridad va primero (más externa) para cubrir también el preflight de CORS y las respuestas de error.
        $middleware->use([
            InvokeDeferredCallbacks::class,
            CabecerasSeguridad::class,
            HandleCors::class,
            PreventRequestsDuringMaintenance::class,
            PrepararPeticion::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // Todo error sale como {message, code, details, hint} (nunca HTML) y el log no lleva trazas con argumentos.
        $exceptions->shouldRenderJsonWhen(fn (Request $request) => true);
        $exceptions->render(fn (\Throwable $e, Request $request) => ErroresApi::responder($e, $request));
        $exceptions->reportable(function (\Throwable $e): void {
            ErroresApi::reportar($e, app()->bound("request") ? request() : null);
        })->stop();
    })->create();
