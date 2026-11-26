<?php

/** Sin colas: todo corre en línea (sync). Los correos los envía el comando dga:enviar-correos desde el scheduler/cron. */
return [
    'default' => env('QUEUE_CONNECTION', 'sync'),
    'connections' => [
        'sync' => ['driver' => 'sync'],
    ],
    'batching' => ['database' => 'mysql', 'table' => 'job_batches'],
    'failed' => ['driver' => 'null'],
];
