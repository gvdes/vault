
<?php

return [
    'default' => env('FILESYSTEM_DISK', 'local'),

    'disks' => [
        'local' => [
            'driver' => 'local',
            'root' => storage_path('app/private'),
            'serve' => false,
            'throw' => false,
            'report' => false,
        ],

        's3' => [
            'driver' => 's3',
            'key' => env('AWS_ACCESS_KEY_ID'),
            'secret' => env('AWS_SECRET_ACCESS_KEY'),
            'region' => env('AWS_DEFAULT_REGION', 'us-east-2'),
            'bucket' => env('AWS_BUCKET', 'mersbock'),
            'root' => env('AWS_BUCKET_ROOT', 'dga'),
            'visibility' => 'private',
            'throw' => true,
            'report' => true,
            'use_path_style_endpoint' => false,
        ],
    ],

    'links' => [],
];
