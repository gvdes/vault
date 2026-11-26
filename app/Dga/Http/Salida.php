<?php
declare(strict_types=1);

namespace Dga\Http;

use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Construye las respuestas del motor con el formato histórico de la API (byte a byte): JSON sin escapar acentos ni barras, con
 * ceros decimales preservados (1.0), `{}` vs `[]` según el valor PHP, y `null` si no se puede codificar. No usa JsonResponse de
 * Laravel (que escapa distinto y puede reordenar).
 */
final class Salida
{
    /** @param array<string,string> $cab */
    public static function json(int $estado, mixed $datos, array $cab = []): Response
    {
        $json = json_encode($datos, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
        return new Response($json === false ? 'null' : $json, $estado, $cab + ['Content-Type' => 'application/json; charset=utf-8']);
    }

    /** @param array<string,string> $cab */
    public static function vacia(int $estado = 204, array $cab = []): Response
    {
        return new Response('', $estado, $cab);
    }

    /** @param array<string,string> $cab */
    public static function archivo(string $ruta, string $mime, array $cab = []): SymfonyResponse
    {
        $r = new StreamedResponse(static function () use ($ruta): void {
            readfile($ruta);
        }, 200, $cab + ['Content-Type' => $mime, 'Content-Length' => (string) filesize($ruta)]);
        return $r;
    }
}
