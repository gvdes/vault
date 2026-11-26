<?php

/**
 * Registro (logs). El canal `dga` escribe un archivo por día en storage/logs (app-AAAA-MM-DD.log); la carpeta se puede cambiar
 * con DGA_LOG_DIR. Nunca se registran contraseñas, JWT ni tokens de liga (ver SEGURIDAD).
 */
return [
    'default' => env('LOG_CHANNEL', 'dga'),
    'deprecations' => ['channel' => 'null', 'trace' => false],
    'channels' => [
        'dga' => [
            'driver' => 'daily',
            'path' => storage_path('logs/app.log'),
            'level' => env('LOG_LEVEL', 'info'),
            'max_files' => (int) env('DGA_LOG_DIAS', 90),   // 0 = conservar todos
            'replace_placeholders' => false,
        ],
        'stderr' => [
            'driver' => 'monolog',
            'level' => env('LOG_LEVEL', 'info'),
            'handler' => \Monolog\Handler\StreamHandler::class,
            'handler_with' => ['stream' => 'php://stderr'],
        ],
        'null' => ['driver' => 'monolog', 'handler' => \Monolog\Handler\NullHandler::class],
    ],
];
