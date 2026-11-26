<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Default Mailer
    |--------------------------------------------------------------------------
    |
    | This option controls the default mailer that is used to send all email
    | messages unless another mailer is explicitly specified when sending
    | the message. All additional mailers can be configured within the
    | "mailers" array. Examples of each type of mailer are provided.
    |
    */

    'default' => env('MAIL_MAILER', 'smtp'),

    /*
    |--------------------------------------------------------------------------
    | Mailer Configurations
    |--------------------------------------------------------------------------
    |
    | Here you may configure all of the mailers used by your application plus
    | their respective settings. Several examples have been configured for
    | you and you are free to add your own as your application requires.
    |
    | Laravel supports a variety of mail "transport" drivers that can be used
    | when delivering an email. You may specify which one you're using for
    | your mailers below. You may also add additional mailers if needed.
    |
    | Supported: "smtp", "sendmail", "mailgun", "ses", "ses-v2",
    |            "postmark", "resend", "log", "array",
    |            "failover", "roundrobin"
    |
    */

    'mailers' => [

        // Correo saliente de la plataforma (lo usa `php artisan dga:enviar-correos` → Dga\Domain\Compras\Correo\Emisor). Todo sale de .env.
        // Cifrado (OBLIGATORIO fuera de localhost; el emisor se niega a enviar credenciales o correos en claro):
        //   SSL implícito  -> MAIL_PORT=465  (MAIL_SCHEME=smtps; con puerto 465 se deduce solo)
        //   STARTTLS       -> MAIL_PORT=587  y MAIL_SCHEME=smtp  (MAIL_REQUIRE_TLS=true: si el servidor no ofrece STARTTLS NO se envía)
        //   sin cifrar     -> solo hacia localhost / 127.0.0.1 (pruebas): MAIL_REQUIRE_TLS=false
        // Equivalencia con las opciones del cliente SMTP anterior (smtp.*): host=MAIL_HOST, port=MAIL_PORT, seguridad=MAIL_SCHEME +
        // MAIL_REQUIRE_TLS, usuario=MAIL_USERNAME, clave=MAIL_PASSWORD, verificar_certificado=MAIL_VERIFY_PEER, timeout=MAIL_TIMEOUT,
        // cafile=MAIL_CAFILE, peer_name=MAIL_PEER_NAME, ehlo=MAIL_EHLO_DOMAIN. (metodo_auth y timeout_data ya no existen: Symfony elige
        // solo el mecanismo AUTH más seguro que el servidor ofrece y usa un único tiempo de espera.)
        'smtp' => [
            'transport' => 'smtp',
            'scheme' => env('MAIL_SCHEME'),                               // smtps | smtp (vacío: smtps si el puerto es 465, si no smtp)
            'url' => env('MAIL_URL') ?: null,                           // NO usar: el emisor lo rechaza (configure MAIL_HOST/PORT/USERNAME/PASSWORD)
            'host' => env('MAIL_HOST', ''),
            'port' => (int) env('MAIL_PORT', 465),
            'username' => env('MAIL_USERNAME'),
            'password' => env('MAIL_PASSWORD'),
            'timeout' => (int) env('MAIL_TIMEOUT', 30),                   // segundos para conectar y por cada respuesta del servidor
            'local_domain' => env('MAIL_EHLO_DOMAIN', parse_url((string) env('APP_URL', 'http://localhost'), PHP_URL_HOST)),
            'require_tls' => (bool) env('MAIL_REQUIRE_TLS', true),        // STARTTLS obligatorio (SSL implícito no lo necesita)
            'verify_peer' => (bool) env('MAIL_VERIFY_PEER', true),        // valida cadena y nombre del certificado TLS. NO poner false fuera de pruebas
            'cafile' => env('MAIL_CAFILE'),                               // opcional: CA propia (PEM) para el certificado del servidor
            'peer_name' => env('MAIL_PEER_NAME'),                         // opcional: nombre esperado en el certificado si difiere de MAIL_HOST
        ],

        'ses' => [
            'transport' => 'ses',
        ],

        'postmark' => [
            'transport' => 'postmark',
            // 'message_stream_id' => env('POSTMARK_MESSAGE_STREAM_ID'),
            // 'client' => [
            //     'timeout' => 5,
            // ],
        ],

        'resend' => [
            'transport' => 'resend',
        ],

        'sendmail' => [
            'transport' => 'sendmail',
            'path' => env('MAIL_SENDMAIL_PATH', '/usr/sbin/sendmail -bs -i'),
        ],

        'log' => [
            'transport' => 'log',
            'channel' => env('MAIL_LOG_CHANNEL'),
        ],

        'array' => [
            'transport' => 'array',
        ],

        'failover' => [
            'transport' => 'failover',
            'mailers' => [
                'smtp',
                'log',
            ],
            'retry_after' => 60,
        ],

        'roundrobin' => [
            'transport' => 'roundrobin',
            'mailers' => [
                'ses',
                'postmark',
            ],
            'retry_after' => 60,
        ],

    ],

    /*
    |--------------------------------------------------------------------------
    | Global "From" Address
    |--------------------------------------------------------------------------
    |
    | You may wish for all emails sent by your application to be sent from
    | the same address. Here you may specify a name and address that is
    | used globally for all emails that are sent by your application.
    |
    */

    'from' => [
        // Remitente de los correos de la plataforma (el nombre se puede cambiar en cmp_config.correo_remitente_nombre).
        'address' => env('MAIL_FROM_ADDRESS', ''),
        'name' => env('MAIL_FROM_NAME', 'Compras Grupo Vizcarra'),
    ],

];
