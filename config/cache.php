<?php

/** Caché de Laravel: la API no la usa (sin estado). Solo en archivo, por si el scheduler la necesita para sus candados. */
return [
    'default' => env('CACHE_STORE', 'file'),
    'stores' => [
        'array' => ['driver' => 'array', 'serialize' => false],
        'file' => [
            'driver' => 'file',
            'path' => storage_path('framework/cache/data'),
            'lock_path' => storage_path('framework/cache/locks'),
        ],
    ],
    'prefix' => env('CACHE_PREFIX', 'dga-cache-'),
    'serializable_classes' => false,
];
