<?php

/**
 * CORS de la API. Los orígenes salen de dga.cors.origenes (DGA_CORS_ORIGENES): lista EXACTA, vacía por omisión = ningún origen.
 * Nunca se envía Access-Control-Allow-Credentials (el token va en Authorization, no en cookies). Lo llena DgaServiceProvider.
 */
return [
    'paths' => ['api/*'],
    'allowed_methods' => ['GET', 'POST', 'PATCH', 'OPTIONS'],
    'allowed_origins' => [],
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['Authorization', 'Content-Type', 'Accept', 'Prefer', 'Range', 'Range-Unit', 'Content-Profile', 'Accept-Profile', 'X-Client-Info', 'apikey'],
    'exposed_headers' => ['Content-Range', 'Retry-After', 'Content-Length'],
    'max_age' => 86400,
    'supports_credentials' => false,
];
