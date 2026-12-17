<?php

use Dga\Support\Env;

/**
 * Ajustes de la Plataforma DGA (motor `Dga\`). Todo sale de .env con valores por defecto SEGUROS (ver .env.example, que documenta
 * cada variable). La conexión a la base es la `mysql` de Laravel (DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD).
 * Solo para pruebas: si existe la variable de entorno DGA_CONFIG_OVERRIDE (ruta de un archivo PHP que devuelva un arreglo),
 * App\Providers\DgaServiceProvider lo mezcla en profundidad sobre este arreglo.
 */
// $bucket = ['publico' => true, 'roles_subida' => ['admin', 'capturista', 'mantenimiento', 'adquisiciones']];
// // inventario-facturas también guarda los comprobantes de compra y de pago de Compras (cmp_dinero.archivo_url, cmp_compras.ticket_url):
// // Cuentas por pagar sube el comprobante de la transferencia o del pago con tarjeta, y Tesorería el de la comprobación del gasto en efectivo.
// $bucketFacturas = ['publico' => true, 'roles_subida' => ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'tesoreria', 'cuentas_por_pagar']];

$bucketFotos = [
    'publico' => true,
    'roles_subida' => ['admin', 'capturista', 'mantenimiento', 'adquisiciones'],
];

$bucketFacturas = [
    'publico' => false,
    'roles_subida' => [
        'admin',
        'capturista',
        'mantenimiento',
        'adquisiciones',
        'tesoreria',
        'cuentas_por_pagar',
    ],
];

$bucketResponsivas = [
    'publico' => false,
    'roles_subida' => ['admin', 'capturista', 'mantenimiento', 'adquisiciones'],
];





return [
    'app' => [
        'entorno' => env('DGA_ENTORNO', 'produccion'),                    // 'produccion' oculta detalles de errores; 'desarrollo' los muestra
        'confiar_proxy' => (bool) env('DGA_CONFIAR_PROXY', false),        // true SOLO detrás de un proxy/CDN de confianza que AÑADA la IP real al final de X-Forwarded-For
    ],

    // Interruptor de módulos (Fase 1 «solo inventario»). Con DGA_MODULO_COMPRAS=false el servidor rechaza con 503 (code `modulo_inactivo`)
    // las RPC y las ESCRITURAS (POST/PATCH) del proceso de Compras Indirectas; NO bloquea Directorio (cmp_participantes), cmp_config,
    // cmp_notificaciones/emisor/alertas, inv_*, auth ni storage. Para encenderlo después basta cambiar la variable (sin migración).
    // Esta es la ÚNICA lista de lo que se bloquea: la aplica App\Http\Middleware\ModuloCompras con Dga\Modulos.
    'modulos' => [
        'compras' => [
            'activo' => (bool) env('DGA_MODULO_COMPRAS', true),           // true por omisión: no cambia nada en instalaciones existentes
            'mensaje' => 'El módulo de Compras Indirectas no está activo en esta instalación.',
            // Tablas del proceso de compras cuyas ESCRITURAS (POST/PATCH por REST) se rechazan. Las lecturas siguen permitidas.
            'tablas_escritura' => [
                'cmp_requisiciones', 'cmp_partidas', 'cmp_cotizaciones', 'cmp_cotizacion_items', 'cmp_aprobaciones',
                'cmp_dinero', 'cmp_compras', 'cmp_recepciones', 'cmp_tokens', 'cmp_proveedores',
            ],
            // RPC bloqueadas: toda función cuyo nombre empiece por uno de estos prefijos (así una RPC cmp_* futura queda bloqueada sola)...
            'rpc_prefijos' => ['cmp_'],
            // ...y estas, aunque no lleven el prefijo. `rpc_permitidas` exceptúa nombres concretos del prefijo (hoy ninguna).
            'rpc_extra' => [],
            'rpc_permitidas' => [],
        ],
    ],

    'jwt' => [
        'secret' => (string) env('DGA_JWT_SECRET', ''),                   // vacío o corto = el servicio falla cerrado (500)
        'ttl' => (int) env('DGA_JWT_TTL', 28800),                         // 8 horas
        'emisor' => (string) env('DGA_JWT_EMISOR', 'dga'),
        'refresh_max' => (int) env('DGA_JWT_REFRESH_MAX', 604800),        // tope absoluto de una sesión renovada (7 días; 0 = sin tope)
        'refresh_gracia' => (int) env('DGA_JWT_REFRESH_GRACIA', 60),      // segundos que el token anterior sigue valiendo tras renovarse
    ],

    'auth' => [
        'bcrypt_cost' => (int) env('DGA_BCRYPT_COST', 12),                // costo de bcrypt al crear/cambiar contraseñas (dga:usuario)
    ],

    'limites' => [
        'login_max_fallos' => (int) env('DGA_LOGIN_MAX_FALLOS', 5),       // fallos de un usuario desde una IP...
        'login_ventana_min' => (int) env('DGA_LOGIN_VENTANA_MIN', 15),    // ...dentro de estos minutos => bloqueo temporal
        'login_max_fallos_ip' => (int) env('DGA_LOGIN_MAX_FALLOS_IP', 30),
        'max_cuerpo' => (int) env('DGA_MAX_CUERPO', 2097152),             // bytes máximos de un cuerpo JSON (2 MB)
        'max_filas' => (int) env('DGA_MAX_FILAS', 1000),                  // filas máximas por consulta GET
        'max_filas_escritura' => (int) env('DGA_MAX_FILAS_ESCRITURA', 1000),
        // Límite de tasa por IP de lo público (RPC sin sesión y lecturas anónimas). Los pares son «máximo,ventana_en_segundos».
        // Las claves por_defecto, por_rpc, global y rest_anon solo se incluyen si se definen: sin ellas rigen los valores de fábrica.
        'tasa' => Env::sinNulos([
            'activo' => (bool) env('DGA_TASA_ACTIVO', true),
            'por_defecto' => Env::par(env('DGA_TASA_POR_DEFECTO')),       // p. ej. 300,60
            'por_rpc' => Env::pares(env('DGA_TASA_POR_RPC')),             // p. ej. cmp_crear_requisicion=30/600,trasladar_material=60/600
            'global' => Env::pares(env('DGA_TASA_GLOBAL')),               // tope entre TODAS las IP, p. ej. cmp_crear_requisicion=300/3600
            'rest_anon' => Env::par(env('DGA_TASA_REST_ANON')),           // p. ej. 600,60
        ]),
    ],

    'cors' => [
        // Orígenes del front, separados por coma y sin barra final. Vacío = ningún origen (correcto si la app y la API comparten dominio).
        'origenes' => Env::lista(env('DGA_CORS_ORIGENES', '')),
    ],

    'storage' => [
        // Archivos subidos y caché del esquema: FUERA de la raíz web. Por omisión dentro de storage/ de la aplicación.
        'ruta' => (string) env('DGA_STORAGE_RUTA', storage_path('app/dga/files')),
        'cache' => (string) env('DGA_STORAGE_CACHE', storage_path('framework/cache/dga')),
        'url_publica' => (string) env('DGA_STORAGE_URL_PUBLICA', ''),     // base de las URLs que devuelve la subida; vacío = /api/storage
        'max_bytes' => (int) env('DGA_STORAGE_MAX_BYTES', 10485760),      // 10 MB (suba también upload_max_filesize y post_max_size de PHP)
        'buckets' => [
            'inventario-fotos' => $bucketFotos,
            'inventario-facturas' => $bucketFacturas,
            'inventario-responsivas' => $bucketResponsivas,
        ],
    ],

    'log' => [
        'dir' => (string) env('DGA_LOG_DIR', storage_path('logs')),
    ],

    // Bitácora de altas y cambios escrita desde PHP (Writer). false SOLO si se instalan triggers de bitácora en la BD.
    'bitacora' => ['en_php' => (bool) env('DGA_BITACORA_EN_PHP', true)],

    // Triggers de defensa en profundidad (m004, m201). false = `migrate` los omite a propósito (se instalan después con dga:triggers).
    'triggers' => ['instalar' => (bool) env('DGA_TRIGGERS_INSTALAR', true)],

    // Emisor de correos (php artisan dga:enviar-correos). La CONEXIÓN al servidor (host, puerto, SSL/STARTTLS, usuario, contraseña,
    // timeout, certificado) NO está aquí: es el correo estándar de Laravel, en config/mail.php + .env (MAIL_*). Aquí solo van las
    // reglas del emisor. Sin secretos reales: van en .env.
    'smtp' => Env::sinNulos([
        'remitente' => (string) env('MAIL_FROM_ADDRESS', ''),             // dirección del remitente (si falta se usa MAIL_USERNAME)
        'remitente_nombre' => (string) env('MAIL_FROM_NAME', 'Compras Grupo Vizcarra'),   // respaldo si cmp_config «correo_remitente_nombre» está vacío
        'lote' => (int) env('DGA_SMTP_LOTE', 10),                         // correos por lote (máx. 25)
        'max_segundos' => (int) env('DGA_SMTP_MAX_SEGUNDOS', 50),         // tope de una corrida (el scheduler corre cada minuto)
        'backoff_base_seg' => (int) env('DGA_SMTP_BACKOFF_BASE_SEG', 120),   // reintentos: 2, 4, 8... min (tope 60)
        'atascados_minutos' => (int) env('DGA_SMTP_ATASCADOS_MINUTOS', 10),
        'atascados_accion' => (string) env('DGA_SMTP_ATASCADOS_ACCION', 'error'),   // error | reintentar (puede duplicar un correo)
        'redirigir_a' => (string) env('DGA_SMTP_REDIRIGIR_A', ''),        // PRUEBAS: todo correo sale solo a esta dirección
    ]),
    // Ganchos SOLO para pruebas (NO activar en producción; dga:diagnostico lo marca como FALLO).
    'test' => ['permitir_reloj' => (bool) env('DGA_TEST_PERMITIR_RELOJ', false)],
    'rpc' => ['ejemplos' => (bool) env('DGA_RPC_EJEMPLOS', false)],
    'bootstrap_extra' => env('DGA_BOOTSTRAP_EXTRA'),
    'schema' => ['cache_ttl' => (int) env('DGA_SCHEMA_CACHE_TTL', 600)],
];
