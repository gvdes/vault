<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Dga\Config;
use Dga\Db;
use Dga\Domain\Compras\Correo\ErrorEnvio;
use Dga\Domain\Compras\Correo\Transporte;
use Dga\Modulos;
use Dga\Support\MigracionSql;
use Illuminate\Console\Command;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Route;

/**
 * Diagnóstico de la instalación (solo lectura: no modifica la base ni imprime secretos). Una línea por revisión con [OK], [AVISO]
 * o [FALLO]; código de salida 1 si hay algún [FALLO]. Revisa PHP y extensiones, límites de subida, .env y APP_KEY, carpetas
 * escribibles (storage, bootstrap/cache), conexión y migraciones pendientes, triggers, cuentas, rutas, scheduler/cron y, con
 * --smtp, que el servidor de correo del mailer de Laravel responda (conecta, negocia TLS y se autentica; NO envía ningún correo).
 * Sin SSH puede correrse desde un cron de hPanel:  php /home/USUARIO/dga-backend/artisan dga:diagnostico --smtp > /home/USUARIO/diagnostico.txt 2>&1
 */
class DgaDiagnostico extends Command
{
    protected $signature = 'dga:diagnostico {--smtp : Prueba también la conexión al servidor SMTP con el mailer de Laravel (conecta, cifra y se autentica; no envía nada)}';

    protected $description = 'Revisa la instalación (PHP, .env, carpetas, base, migraciones, triggers, rutas, cron, SMTP). Solo lectura';

    private int $fallos = 0;

    private int $avisos = 0;

    public function handle(): int
    {
        $this->php();
        $cfg = $this->configuracion();
        $this->carpetas($cfg);
        $this->baseDeDatos();
        $this->rutasYCron();
        $this->smtp($cfg, (bool) $this->option('smtp'));

        $this->line('');
        $this->line("Resultado: {$this->fallos} fallo(s), {$this->avisos} aviso(s).");
        return $this->fallos > 0 ? self::FAILURE : self::SUCCESS;
    }

    private function ok(string $m): void
    {
        $this->line("[OK]    $m");
    }

    private function aviso(string $m): void
    {
        $this->avisos++;
        $this->line("[AVISO] $m");
    }

    private function fallo(string $m): void
    {
        $this->fallos++;
        $this->line("[FALLO] $m");
    }

    private static function bytes(string $v): int
    {
        $v = trim($v);
        $n = (int) $v;
        return match (strtolower(substr($v, -1))) {
            'g' => $n * 1073741824,
            'm' => $n * 1048576,
            'k' => $n * 1024,
            default => $n,
        };
    }

    // ------------------------------------------------------------------ PHP
    private function php(): void
    {
        $this->line('== PHP');
        PHP_VERSION_ID >= 80300 ? $this->ok('PHP ' . PHP_VERSION . ' (' . PHP_SAPI . '), binario: ' . PHP_BINARY)
            : $this->fallo('PHP ' . PHP_VERSION . ': se requiere 8.3 o superior (hPanel -> Avanzado -> Configuración de PHP). Binario: ' . PHP_BINARY);
        $this->ok('carpeta de la aplicación (la que va en root.local.php): ' . base_path());
        foreach (['pdo_mysql', 'mbstring', 'json', 'ctype', 'fileinfo', 'openssl', 'hash', 'tokenizer', 'filter'] as $ext) {
            extension_loaded($ext) ? $this->ok("extensión $ext") : $this->fallo("falta la extensión $ext (hPanel -> Avanzado -> Configuración de PHP -> Extensiones)");
        }
        $subida = self::bytes((string) ini_get('upload_max_filesize'));
        $post = self::bytes((string) ini_get('post_max_size'));
        $this->line('       upload_max_filesize=' . ini_get('upload_max_filesize') . '  post_max_size=' . ini_get('post_max_size') . '  memory_limit=' . ini_get('memory_limit')
            . '  max_execution_time=' . ini_get('max_execution_time') . '  open_basedir=' . (ini_get('open_basedir') ?: '(sin restricción)'));
        $this->line('       (estos valores son los de la LÍNEA DE COMANDOS/cron; el sitio web puede tener otros: ver hPanel -> Configuración de PHP)');
        if ($subida > 0 && $subida < 10 * 1048576) {
            $this->aviso('upload_max_filesize es menor que 10 MB: las fotos y PDF grandes se rechazarán (413). Súbalo en hPanel -> Configuración de PHP.');
        }
        if ($post > 0 && $post < 11 * 1048576) {
            $this->aviso('post_max_size es menor que 11 MB: debe ser mayor que upload_max_filesize.');
        }
    }

    // ------------------------------------------------------------------ .env y configuración
    private function configuracion(): Config
    {
        $this->line('== Configuración (.env)');
        $cfg = Config::actual();
        is_file(base_path('.env')) ? $this->ok('archivo .env presente') : $this->aviso('no hay archivo .env (válido solo si las variables vienen del servidor): cópielo de .env.example');
        is_file(base_path('bootstrap/cache/config.php'))
            ? $this->aviso('la configuración está en caché (php artisan config:cache): si cambia .env corra php artisan config:clear')
            : $this->ok('configuración sin caché (los cambios de .env se aplican al instante)');
        $key = (string) config('app.key', '');
        $key === '' ? $this->fallo('APP_KEY vacía: genérela con  php artisan key:generate') : $this->ok('APP_KEY definida');
        (bool) config('app.debug') ? $this->aviso('APP_DEBUG=true: ponga APP_DEBUG=false en producción.') : $this->ok('APP_DEBUG=false');

        Modulos::comprasActivo($cfg)
            ? $this->ok('Módulo de Compras Indirectas: ACTIVO (DGA_MODULO_COMPRAS=true)')
            : $this->ok('Módulo de Compras Indirectas: APAGADO (DGA_MODULO_COMPRAS=false, modo solo inventario): las RPC cmp_* y las escrituras de compras responden 503; Directorio, inventario y avisos siguen. Para encenderlo: DGA_MODULO_COMPRAS=true.');

        $secreto = (string) $cfg->get('jwt.secret', '');
        if (strlen($secreto) < 32 || stripos($secreto, 'CAMBIAR') !== false) {
            $this->fallo('DGA_JWT_SECRET es corto, está vacío o conserva el texto de ejemplo: genere uno nuevo (php -r "echo bin2hex(random_bytes(48));")');
        } else {
            $this->ok('DGA_JWT_SECRET definido (' . strlen($secreto) . ' caracteres)');
        }
        $cfg->esProduccion() ? $this->ok('DGA_ENTORNO = produccion') : $this->aviso('DGA_ENTORNO NO es produccion: los errores muestran detalles internos. Úselo solo en pruebas.');
        if ($cfg->get('test.permitir_reloj') === true || $cfg->get('rpc.ejemplos') === true || $cfg->get('bootstrap_extra')) {
            $this->fallo('hay ganchos de prueba activos (DGA_TEST_PERMITIR_RELOJ, DGA_RPC_EJEMPLOS o DGA_BOOTSTRAP_EXTRA): desactívelos en producción');
        }
        $cors = $cfg->get('cors.origenes', []);
        if (is_array($cors) && in_array('*', $cors, true)) {
            $this->aviso('DGA_CORS_ORIGENES contiene «*» (solo para pruebas).');
        } elseif (is_array($cors) && $cors) {
            $this->ok('cors.origenes: ' . implode(', ', $cors));
        } else {
            $this->ok('cors.origenes vacío (correcto si la app y la API están en el mismo dominio)');
        }
        $url = (string) $cfg->get('storage.url_publica', '');
        if ($url === '' || !str_starts_with($url, 'https://')) {
            $this->aviso('DGA_STORAGE_URL_PUBLICA ' . ($url === '' ? 'vacía' : "($url)") . ': en producción debe ser https://SU-DOMINIO/api/storage');
        } else {
            $this->ok("storage.url_publica = $url");
        }
        return $cfg;
    }

    // ------------------------------------------------------------------ carpetas
    private function carpetas(Config $cfg): void
    {
        $this->line('== Carpetas');
        $dirs = [
            'storage.ruta' => ['archivos subidos', (string) $cfg->get('storage.ruta', '')],
            'log.dir' => ['registro (logs)', (string) $cfg->get('log.dir', '')],
            'storage.cache' => ['caché del esquema', (string) $cfg->get('storage.cache', '')],
            'storage/framework' => ['archivos temporales de Laravel', storage_path('framework')],
            'bootstrap/cache' => ['caché de arranque de Laravel', base_path('bootstrap/cache')],
        ];
        foreach ($dirs as $clave => [$que, $dir]) {
            if ($dir === '') {
                $clave === 'storage.ruta' ? $this->fallo("$clave sin definir ($que)") : $this->aviso("$clave sin definir ($que)");
                continue;
            }
            if (preg_match('#(^|[\\\\/])public_html([\\\\/]|$)#', $dir)) {
                $this->fallo("$clave ($dir) está dentro de public_html: los archivos quedarían expuestos por web. Muévala fuera (p. ej. /home/USUARIO/dga-backend/storage).");
                continue;
            }
            $existente = $dir;
            while (!is_dir($existente) && dirname($existente) !== $existente) {
                $existente = dirname($existente);
            }
            if (!is_writable($existente)) {
                $this->fallo("$clave ($dir): PHP no puede escribir ahí (permisos: carpeta 755/750 y propietario del hosting)");
                continue;
            }
            $this->ok("$clave ($dir): " . ($existente === $dir ? 'existe y se puede escribir' : 'se creará al usarse (la carpeta superior es escribible)'));
        }
    }

    // ------------------------------------------------------------------ base de datos
    private function baseDeDatos(): void
    {
        $this->line('== Base de datos');
        $db = null;
        try {
            $db = Db::conectar();
            $this->ok('conexión a MySQL/MariaDB: ' . $db->valor('SELECT VERSION()'));
        } catch (\Throwable $e) {
            $this->fallo('no se pudo conectar a la base: ' . $e->getMessage() . ' (revise DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD; en Hostinger el host suele ser localhost)');
            return;
        }
        try {
            $this->migraciones($db);
            $this->triggers($db);
            $this->datos($db);
        } catch (\Throwable $e) {
            $this->fallo('error al revisar la base: ' . $e->getMessage());
        }
    }

    private function migraciones(Db $db): void
    {
        $hay = (int) $db->valor("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'migrations'");
        $aplicadas = $hay ? array_column($db->todos('SELECT migration FROM migrations'), 'migration') : [];
        $archivos = array_map(static fn ($f) => basename($f, '.php'), glob(database_path('migrations/*.php')) ?: []);
        $pend = array_values(array_diff($archivos, $aplicadas));
        sort($pend, SORT_STRING);
        if (!$hay || $aplicadas === []) {
            $this->fallo('la base está vacía: falta instalar el esquema (php artisan migrate --force, o importar database/install_completo.sql en phpMyAdmin)');
            return;
        }
        $this->ok('migraciones aplicadas: ' . count(array_intersect($archivos, $aplicadas)) . ' de ' . count($archivos));
        foreach ($pend as $n) {
            $this->fallo("migración pendiente: $n (ejecute: php artisan migrate --force)");
        }
    }

    private function triggers(Db $db): void
    {
        $presentes = array_flip(array_map('strval', array_column($db->todos('SELECT TRIGGER_NAME AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()'), 'n')));
        $esperados = [];
        foreach (MigracionSql::archivosTriggers() as $archivo) {
            array_push($esperados, ...MigracionSql::triggersDe($archivo));
        }
        $faltan = array_values(array_filter($esperados, static fn ($n) => !isset($presentes[$n])));
        if ($faltan === []) {
            $this->ok('triggers instalados: ' . count($esperados) . ' de ' . count($esperados));
        } elseif (count($faltan) === count($esperados)) {
            $this->aviso('no hay triggers en la base (son opcionales; la API es la barrera principal). Para instalarlos: php artisan dga:triggers');
        } else {
            $this->aviso('faltan ' . count($faltan) . ' de ' . count($esperados) . ' triggers (php artisan dga:triggers --estado para ver cuáles; php artisan dga:triggers los instala)');
        }
    }

    private function datos(Db $db): void
    {
        $admins = (int) $db->valor("SELECT COUNT(*) FROM profiles WHERE role = 'admin' AND activo = 1");
        $tot = (int) $db->valor('SELECT COUNT(*) FROM profiles WHERE activo = 1');
        $admins > 0 ? $this->ok("cuentas activas: $tot (administradores: $admins)") : $this->fallo("no hay ningún administrador activo (cuentas activas: $tot): cree uno con php artisan dga:usuario crear");
        $part = (int) $db->valor('SELECT COUNT(*) FROM cmp_participantes WHERE activo = 1');
        $part > 0 ? $this->ok("participantes activos en el directorio: $part") : $this->aviso('el directorio de participantes está vacío: cargue la semilla (database/semilla_participantes.ejemplo.sql adaptada) o impórtelos desde la app.');
        if (Modulos::comprasActivo(Config::actual())) {
            $fin = (int) $db->valor("SELECT COUNT(*) FROM profiles WHERE role = 'finanzas' AND activo = 1 AND participante_id IS NOT NULL");
            $fin > 0 ? $this->ok("usuarios de Finanzas ligados a un participante: $fin") : $this->aviso('ningún usuario con rol finanzas está ligado a un participante (sin la liga no pueden aprobar dentro de la app).');
            // Pagos por transferencia o tarjeta: los recibe Cuentas por pagar. Sin un participante de ese rol nadie recibe el aviso «pago_pendiente»,
            // y sin una cuenta de ese rol nadie registra el pago (Tesorería solo paga efectivo).
            $cxpPart = (int) $db->valor("SELECT COUNT(*) FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"cuentas_por_pagar\"')");
            $cxpUser = (int) $db->valor("SELECT COUNT(*) FROM profiles WHERE role = 'cuentas_por_pagar' AND activo = 1");
            ($cxpPart > 0 && $cxpUser > 0)
                ? $this->ok("Cuentas por pagar: $cxpUser cuenta(s) y $cxpPart participante(s) con el rol cuentas_por_pagar")
                : $this->aviso("Cuentas por pagar incompleto (cuentas con rol cuentas_por_pagar: $cxpUser; participantes del directorio con ese rol: $cxpPart): sin ambas, las compras por transferencia o tarjeta no tienen quién las pague ni quién reciba el aviso de pago pendiente.");
        } else {
            $this->line('       (revisiones de Finanzas y Cuentas por pagar omitidas: el módulo de Compras está apagado)');
        }
        // Aviso de baja de personal con equipos no devueltos (inv_cargos_perdida con participante_id): lo reciben los participantes activos con rol talento o direccion.
        $aviso = (int) $db->valor("SELECT COUNT(*) FROM cmp_participantes WHERE activo = 1 AND TRIM(correo) <> '' AND (JSON_CONTAINS(roles, '\"talento\"') OR JSON_CONTAINS(roles, '\"direccion\"'))");
        $aviso > 0 ? $this->ok("destinatarios del aviso de baja con equipos no devueltos (rol talento o direccion): $aviso") : $this->aviso('no hay participantes activos con rol talento o direccion: nadie recibiría el aviso de baja con equipos no devueltos.');
        $urlBase = json_decode((string) $db->valor("SELECT valor FROM cmp_config WHERE clave = 'url_base'"), true);
        (is_string($urlBase) && str_starts_with($urlBase, 'https://')) ? $this->ok("cmp_config.url_base = $urlBase") : $this->aviso('cmp_config.url_base vacía o sin https: las ligas de los correos saldrán rotas.');
        $dom = json_decode((string) $db->valor("SELECT valor FROM cmp_config WHERE clave = 'correo_dominios_permitidos'"), true);
        (is_array($dom) && $dom) ? $this->ok('cmp_config.correo_dominios_permitidos: ' . count($dom) . ' entrada(s)') : $this->aviso('cmp_config.correo_dominios_permitidos está vacía: el emisor NO enviará correo a nadie.');
        $pend = (int) $db->valor("SELECT COUNT(*) FROM cmp_notificaciones WHERE estado IN ('pendiente','enviando')");
        $err = (int) $db->valor("SELECT COUNT(*) FROM cmp_notificaciones WHERE estado = 'error'");
        $this->line("       correos en cola: $pend pendientes/enviando, $err en error");
    }

    // ------------------------------------------------------------------ rutas y cron
    private function rutasYCron(): void
    {
        $this->line('== Rutas y tareas programadas');
        $uris = [];
        foreach (Route::getRoutes()->getRoutes() as $r) {
            $uris[$r->uri()] = true;
        }
        $faltan = array_values(array_filter(
            ['api/salud', 'api/auth/login', 'api/auth/session', 'api/auth/refresh', 'api/auth/logout', 'api/rest/{tabla}', 'api/rpc/{nombre}', 'api/storage/{bucket}', 'api/storage/{bucket}/{ruta}'],
            static fn ($u) => !isset($uris[$u])
        ));
        $faltan === [] ? $this->ok('rutas de la API registradas (/api/salud, auth, rest, rpc, storage)') : $this->fallo('faltan rutas de la API: ' . implode(', ', $faltan) . ' (revise routes/api.php y php artisan route:list)');

        $eventos = app(Schedule::class)->events();
        if ($eventos === []) {
            $this->aviso('el scheduler no tiene tareas definidas (routes/console.php): los correos y los intentos de borrado no se procesarán solos.');
        } else {
            foreach ($eventos as $e) {
                $this->ok('tarea programada: ' . $e->expression . '  ' . trim((string) preg_replace('/^.*artisan[\'"]?\s*/', '', (string) $e->command)));
            }
        }
        $this->line('       (no se puede comprobar el cron del servidor desde aquí) hPanel -> Cron Jobs, cada minuto:  php ' . base_path('artisan') . ' schedule:run >> /dev/null 2>&1');
    }

    // ------------------------------------------------------------------ correo (SMTP)
    private function smtp(Config $cfg, bool $conectar): void
    {
        $this->line('== Correo (config/mail.php, MAIL_*)');
        try {
            $m = Transporte::configuracion();
        } catch (ErrorEnvio $e) {
            $this->fallo($e->getMessage());
            return;
        }
        if (!$m['smtp']) {
            $this->aviso("el mailer «{$m['mailer']}» no es SMTP: úselo solo en desarrollo (los correos no llegan a nadie). MAIL_MAILER=smtp en producción.");
            return;
        }
        $clave = $m['password'];
        ($clave === '' || $clave === 'CAMBIAR')
            ? $this->fallo('MAIL_PASSWORD sin definir')
            : $this->ok("servidor {$m['host']}:{$m['port']}, cifrado " . ['ssl' => 'SSL implícito', 'starttls' => 'STARTTLS obligatorio', 'ninguno' => 'SIN cifrar (solo localhost)'][$m['cifrado']] . ($m['usuario'] !== '' ? ", usuario {$m['usuario']}" : ', sin usuario'));
        if (!$m['verify_peer']) {
            $cfg->esProduccion()
                ? $this->fallo('MAIL_VERIFY_PEER=false: el certificado del servidor NO se valida. Solo para pruebas; póngalo en true.')
                : $this->aviso('MAIL_VERIFY_PEER=false: el certificado del servidor NO se valida (solo pruebas).');
        }
        $rem = trim((string) $cfg->get('smtp.remitente', '')) ?: trim($m['usuario']);
        Transporte::direccionValida($rem) ? $this->ok("remitente $rem") : $this->fallo('MAIL_FROM_ADDRESS no es una dirección válida (y MAIL_USERNAME no sirve de respaldo).');
        if (!empty($cfg->get('smtp.redirigir_a'))) {
            $this->aviso('DGA_SMTP_REDIRIGIR_A está activo: TODO el correo sale solo a esa dirección (modo de pruebas).');
        }
        if (!$conectar) {
            $this->line('       (use --smtp para probar la conexión, el cifrado y el inicio de sesión; no envía ningún correo)');
            return;
        }
        try {
            (new Transporte())->probar();
            $this->ok("conectó con {$m['host']}:{$m['port']}, negoció el cifrado" . ($m['usuario'] !== '' ? ' e inició sesión' : '') . ' (no se envió ningún correo).');
        } catch (ErrorEnvio $e) {
            $this->fallo('prueba de conexión: ' . $e->getMessage() . ' Revise MAIL_HOST/PORT/SCHEME/USERNAME/PASSWORD (465=SSL, 587=STARTTLS).');
        } catch (\Throwable $e) {
            $this->fallo('prueba de conexión: ' . preg_replace('/\s+/', ' ', $e->getMessage()));
        }
    }
}
