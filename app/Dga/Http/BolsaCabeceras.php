<?php
declare(strict_types=1);

namespace Dga\Http;

use Symfony\Component\HttpFoundation\ResponseHeaderBag;

/**
 * Cabeceras de respuesta sin el «, private» que Symfony añade a todo Cache-Control que no sea público: la API contesta exactamente
 * `Cache-Control: no-store` (y los archivos, `public, max-age=…, immutable`), como siempre. Sin Cache-Control definido = no-store.
 */
final class BolsaCabeceras extends ResponseHeaderBag
{
    protected function computeCacheControlValue(): string
    {
        return $this->cacheControl ? $this->getCacheControlHeader() : 'no-store';
    }
}
