<?php

/**
 * Base de datos: solo MySQL 8 / MariaDB (la conexión `mysql`). Sesión idéntica a la del backend original: UTC, utf8mb4 con
 * utf8mb4_unicode_ci, sql_mode estricto, prepares nativos y filas asociativas (Dga\Db reutiliza este mismo PDO).
 */
return [
    'default' => 'mysql',
    'connections' => [
        'mysql' => [
            'driver' => 'mysql',
            'host' => env('DB_HOST', '127.0.0.1'),
            'port' => env('DB_PORT', '3306'),
            'database' => env('DB_DATABASE', ''),
            'username' => env('DB_USERNAME', ''),
            'password' => env('DB_PASSWORD', ''),
            'unix_socket' => env('DB_SOCKET', ''),
            'charset' => 'utf8mb4',
            'collation' => 'utf8mb4_unicode_ci',
            'timezone' => '+00:00',
            'prefix' => '',
            'prefix_indexes' => true,
            'modes' => ['STRICT_ALL_TABLES', 'NO_ENGINE_SUBSTITUTION', 'NO_ZERO_DATE', 'NO_ZERO_IN_DATE', 'ERROR_FOR_DIVISION_BY_ZERO'],
            'engine' => null,
            'options' => [
                \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
            ],
        ],
    ],
    // Tabla de control de migraciones de Laravel (reemplaza a la antigua schema_migraciones).
    'migrations' => [
        'table' => 'migrations',
        'update_date_on_publish' => false,
    ],
];
