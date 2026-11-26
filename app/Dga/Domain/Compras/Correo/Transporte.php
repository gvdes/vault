<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

use Dga\Clock;
use Illuminate\Mail\Mailer;
use Illuminate\Mail\Message;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\HtmlString;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;
use Symfony\Component\Mailer\Exception\UnexpectedResponseException;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;
use Symfony\Component\Mime\Exception\ExceptionInterface as MimeException;

/**
 * Puente entre el emisor (Emisor) y el correo de Laravel (Illuminate\Mail → Symfony Mailer). El protocolo SMTP, el MIME, la
 * codificación UTF-8 de cabeceras (RFC 2047), el quoted-printable, el dot-stuffing y TLS los hace Symfony; la configuración
 * de conexión vive en config/mail.php + .env (MAIL_HOST, MAIL_PORT, MAIL_SCHEME, MAIL_USERNAME, MAIL_PASSWORD, MAIL_TIMEOUT,
 * MAIL_REQUIRE_TLS, MAIL_VERIFY_PEER, MAIL_CAFILE, MAIL_PEER_NAME, MAIL_EHLO_DOMAIN). Esta clase solo aporta lo que Laravel no:
 *
 *   - Validación previa (antes de abrir la red): CR/LF/NUL en cualquier cabecera se RECHAZA (barrera contra inyección de
 *     cabeceras), direcciones ASCII simples, asunto no vacío, UTF-8 válido.
 *   - Cifrado obligatorio: fuera de localhost solo se permite SSL implícito (MAIL_SCHEME=smtps / puerto 465) o STARTTLS
 *     OBLIGATORIO (MAIL_REQUIRE_TLS=true). Symfony por sí solo haría STARTTLS «oportunista» y, si el servidor no lo ofrece,
 *     seguiría en claro enviando la contraseña; aquí eso se rechaza.
 *   - Verificación del certificado TLS por defecto (MAIL_VERIFY_PEER=false es SOLO para pruebas) y MAIL_CAFILE / MAIL_PEER_NAME.
 *   - Cabeceras propias: Message-ID estable (cmp-<id>@dominio), X-Cmp-Id, Auto-Submitted, Date con el reloj inyectable.
 *   - Texto alterno derivado del HTML (multipart/alternative).
 *   - CLASIFICACIÓN de errores (ErrorEnvio): temporal / permanente / de conexión-configuración, con los mismos mensajes en
 *     español que el cliente SMTP anterior.
 *
 * Reutiliza la conexión entre correos (Symfony la mantiene abierta; tras un 4xx/5xx de un correo manda RSET y sigue; si la conexión
 * se cae, reconecta en el siguiente envío).
 */
final class Transporte
{
    private string $nombre;
    private bool $tlsAjustado = false;

    public function __construct(?string $mailer = null)
    {
        $this->nombre = $mailer ?? (string) config('mail.default');
    }

    // ================================================================================================ configuración

    /**
     * Revisa la configuración del mailer SIN conectar.
     * @return array{mailer:string,smtp:bool,host:string,port:int,cifrado:string,verify_peer:bool,usuario:string,password:string}
     * @throws ErrorEnvio (conexion = true, permanente)
     */
    public static function configuracion(?string $mailer = null): array
    {
        $nombre = $mailer ?? (string) config('mail.default');
        $c = config("mail.mailers.$nombre");
        if (!is_array($c)) {
            throw new ErrorEnvio("El mailer «{$nombre}» no existe en config/mail.php (revise MAIL_MAILER).", 'conexion', null, true, true);
        }
        $transporte = (string) ($c['transport'] ?? '');
        $base = ['mailer' => $nombre, 'smtp' => false, 'host' => '', 'port' => 0, 'cifrado' => 'n/a', 'verify_peer' => true, 'usuario' => '', 'password' => ''];
        if ($transporte !== 'smtp') {
            if (in_array($transporte, ['log', 'array'], true) && (string) config('dga.app.entorno', 'produccion') === 'produccion') {
                throw new ErrorEnvio("El mailer «{$nombre}» ({$transporte}) NO envía correos reales: en producción use MAIL_MAILER=smtp.", 'conexion', null, true, true);
            }
            return $base;
        }
        if (trim((string) ($c['url'] ?? '')) !== '') {
            throw new ErrorEnvio('MAIL_URL no se admite: configure MAIL_HOST, MAIL_PORT, MAIL_USERNAME y MAIL_PASSWORD por separado.', 'conexion', null, true, true);
        }
        $host = trim((string) ($c['host'] ?? ''));
        $port = (int) ($c['port'] ?? 0);
        if ($host === '' || preg_match('/^[A-Za-z0-9.:\-\[\]]+$/', $host) !== 1 || $port < 1 || $port > 65535) {
            throw new ErrorEnvio('Configuración SMTP incompleta: falta MAIL_HOST o MAIL_PORT (o no son válidos).', 'conexion', null, true, true);
        }
        $esquema = strtolower(trim((string) ($c['scheme'] ?? '')));
        if (!in_array($esquema, ['', 'smtp', 'smtps'], true)) {
            throw new ErrorEnvio('MAIL_SCHEME debe ser smtps (SSL, puerto 465) o smtp (STARTTLS, puerto 587).', 'conexion', null, true, true);
        }
        $implicito = $esquema === 'smtps' || $port === 465;
        $exigeTls = filter_var($c['require_tls'] ?? true, FILTER_VALIDATE_BOOL);
        $loopback = in_array(strtolower($host), ['localhost', '127.0.0.1', '::1', '[::1]'], true);
        if (!$implicito && !$exigeTls && !$loopback) {
            throw new ErrorEnvio('Configuración SMTP: sin cifrado solo se permite hacia localhost (las credenciales viajarían en claro). Use MAIL_SCHEME=smtps o MAIL_REQUIRE_TLS=true.', 'conexion', null, true, true);
        }
        return [
            'mailer' => $nombre, 'smtp' => true, 'host' => $host, 'port' => $port,
            'cifrado' => $implicito ? 'ssl' : ($exigeTls ? 'starttls' : 'ninguno'),
            'verify_peer' => filter_var($c['verify_peer'] ?? true, FILTER_VALIDATE_BOOL),
            'usuario' => (string) ($c['username'] ?? ''),
            'password' => (string) ($c['password'] ?? ''),
        ];
    }

    // ================================================================================================ envío

    /**
     * Envía UN correo. Conecta (o reconecta) si hace falta.
     * @param array{de:string,deNombre?:string,para:string,paraNombre?:string,asunto:string,html:string,texto?:?string,responderA?:string,responderANombre?:string,id?:string,cabeceras?:array<string,string>} $m
     * @throws ErrorEnvio
     */
    public function enviar(array $m): void
    {
        $m = $m + ['deNombre' => '', 'paraNombre' => '', 'texto' => null, 'responderA' => '', 'responderANombre' => '', 'id' => '', 'cabeceras' => []];
        self::validar($m);   // antes de tocar la red: si falla, no se abre ninguna conexión
        $cfg = self::configuracion($this->nombre);
        $mailer = Mail::mailer($this->nombre);
        $this->ajustarTls($mailer, $cfg);

        $texto = $m['texto'] ?? self::htmlATexto($m['html']);
        if (trim($texto) === '') {
            $texto = '(Este correo está en formato HTML.)';
        }
        try {
            $mailer->send(['html' => new HtmlString($m['html']), 'text' => new HtmlString($texto)], [], function (Message $msg) use ($m): void {
                $msg->from($m['de'], $m['deNombre'] !== '' ? $m['deNombre'] : null)
                    ->to($m['para'], $m['paraNombre'] !== '' ? $m['paraNombre'] : null)
                    ->subject(trim($m['asunto']));
                if ($m['responderA'] !== '') {
                    $msg->replyTo($m['responderA'], $m['responderANombre'] !== '' ? $m['responderANombre'] : null);
                }
                $email = $msg->getSymfonyMessage();
                $cab = $email->getHeaders();
                $idLimpio = (string) preg_replace('/[^A-Za-z0-9._-]/', '', $m['id']);
                $dominio = substr($m['de'], (int) strrpos($m['de'], '@') + 1);
                $cab->addIdHeader('Message-ID', ($idLimpio !== '' ? 'cmp-' . $idLimpio : bin2hex(random_bytes(10))) . '@' . $dominio);
                if ($idLimpio !== '') {
                    $cab->addTextHeader('X-Cmp-Id', $idLimpio);
                }
                $cab->addTextHeader('Auto-Submitted', 'auto-generated');
                foreach ($m['cabeceras'] as $k => $v) {
                    $cab->addTextHeader((string) $k, (string) $v);
                }
                $email->date(Clock::ahora());
            });
        } catch (\Throwable $e) {
            throw self::clasificar($e, $cfg['host'], $cfg['port']) ?? $e;
        }
    }

    /**
     * Prueba de SOLO LECTURA (dga:diagnostico --smtp): conecta, negocia TLS y se autentica; NO envía ningún correo.
     * @throws ErrorEnvio
     */
    public function probar(): void
    {
        $cfg = self::configuracion($this->nombre);
        if (!$cfg['smtp']) {
            return;
        }
        $mailer = Mail::mailer($this->nombre);
        $this->ajustarTls($mailer, $cfg);
        $t = $mailer->getSymfonyTransport();
        if (!$t instanceof EsmtpTransport) {
            return;
        }
        try {
            $t->start();
        } catch (\Throwable $e) {
            throw self::clasificar($e, $cfg['host'], $cfg['port']) ?? $e;
        } finally {
            $t->stop();
        }
    }

    /** Cierra la conversación con QUIT (mejor esfuerzo). */
    public function cerrar(): void
    {
        try {
            $t = Mail::mailer($this->nombre)->getSymfonyTransport();
            if ($t instanceof EsmtpTransport) {
                $t->stop();
            }
        } catch (\Throwable) {
            // da igual: la conexión se cierra al terminar el proceso
        }
    }

    /**
     * MAIL_CAFILE y MAIL_PEER_NAME no existen en la configuración estándar de Symfony/Laravel: se aplican al contexto TLS del
     * socket (los usan tanto SSL implícito como STARTTLS). Si se piden y no se pueden aplicar, se falla (nunca se envía sin verificar).
     * @param array<string,mixed> $cfg
     */
    private function ajustarTls(Mailer $mailer, array $cfg): void
    {
        if ($this->tlsAjustado || !$cfg['smtp']) {
            return;
        }
        $c = (array) config("mail.mailers.{$this->nombre}");
        $cafile = trim((string) ($c['cafile'] ?? ''));
        $peer = trim((string) ($c['peer_name'] ?? ''));
        if ($cafile !== '' || $peer !== '') {
            $stream = $mailer->getSymfonyTransport() instanceof EsmtpTransport ? $mailer->getSymfonyTransport()->getStream() : null;
            if (!$stream instanceof SocketStream) {
                throw new ErrorEnvio('MAIL_CAFILE / MAIL_PEER_NAME no se pueden aplicar a este transporte.', 'conexion', null, true, true);
            }
            if ($cafile !== '' && !is_readable($cafile)) {
                throw new ErrorEnvio('MAIL_CAFILE no existe o no se puede leer.', 'conexion', null, true, true);
            }
            $o = $stream->getStreamOptions();
            if ($cafile !== '') {
                $o['ssl']['cafile'] = $cafile;
            }
            if ($peer !== '') {
                $o['ssl']['peer_name'] = $peer;
            }
            $stream->setStreamOptions($o);
        }
        $this->tlsAjustado = true;
    }

    // ================================================================================================ validación

    /**
     * Rechaza (nunca «limpia») todo campo con CR, LF o NUL: es la barrera contra la inyección de cabeceras. El emisor limpia los
     * datos de la BD ANTES de llegar aquí; esta función asume que lo que recibe es lo que se va a poner en la cabecera.
     * @param array<string,mixed> $m
     * @throws ErrorEnvio fase «validacion», permanente
     */
    public static function validar(array $m): void
    {
        $campos = [
            'remitente' => $m['de'] ?? '', 'nombre del remitente' => $m['deNombre'] ?? '', 'destinatario' => $m['para'] ?? '',
            'nombre del destinatario' => $m['paraNombre'] ?? '', 'asunto' => $m['asunto'] ?? '', 'responder a' => $m['responderA'] ?? '',
            'nombre de responder a' => $m['responderANombre'] ?? '', 'identificador' => $m['id'] ?? '',
        ];
        foreach ((array) ($m['cabeceras'] ?? []) as $k => $v) {
            $campos['cabecera ' . $k] = (string) $k . $v;
        }
        foreach ($campos as $que => $valor) {
            if (preg_match('/[\x00\r\n]/', (string) $valor) === 1) {
                throw new ErrorEnvio("El campo «{$que}» contiene saltos de línea o caracteres de control: se rechaza (inyección de cabeceras).", 'validacion', null, true);
            }
        }
        foreach ((array) ($m['cabeceras'] ?? []) as $k => $v) {
            if (preg_match('/^[A-Za-z][A-Za-z0-9-]{0,40}$/', (string) $k) !== 1) {
                throw new ErrorEnvio('Nombre de cabecera extra no válido.', 'validacion', null, true);
            }
        }
        if (!self::direccionValida((string) ($m['de'] ?? ''))) {
            throw new ErrorEnvio('La dirección del remitente no es válida.', 'validacion', null, true);
        }
        if (!self::direccionValida((string) ($m['para'] ?? ''))) {
            throw new ErrorEnvio('La dirección del destinatario no es válida.', 'validacion', null, true);
        }
        if (($m['responderA'] ?? '') !== '' && !self::direccionValida((string) $m['responderA'])) {
            throw new ErrorEnvio('La dirección de «responder a» no es válida.', 'validacion', null, true);
        }
        if (trim((string) ($m['asunto'] ?? '')) === '') {
            throw new ErrorEnvio('El correo no tiene asunto.', 'validacion', null, true);
        }
        if (!mb_check_encoding((string) ($m['asunto'] ?? '') . ($m['html'] ?? '') . ($m['texto'] ?? '') . ($m['deNombre'] ?? '') . ($m['paraNombre'] ?? ''), 'UTF-8')) {
            throw new ErrorEnvio('El contenido del correo no es UTF-8 válido.', 'validacion', null, true);
        }
    }

    /** Dirección ASCII simple (sin comillas, comentarios ni listas). Las internacionalizadas se rechazan. */
    public static function direccionValida(string $a): bool
    {
        if ($a === '' || strlen($a) > 254 || substr_count($a, '@') !== 1) {
            return false;
        }
        if (preg_match('/[^\x21-\x7e]|[<>"(),:;\[\]\\\\]/', $a) === 1) {
            return false;
        }
        [$local, $dom] = explode('@', $a);
        if ($local === '' || strlen($local) > 64 || $local[0] === '.' || str_ends_with($local, '.') || str_contains($local, '..')) {
            return false;
        }
        if (strlen($dom) > 253 || !str_contains($dom, '.')) {
            return false;
        }
        foreach (explode('.', $dom) as $etiqueta) {
            if (preg_match('/^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/', $etiqueta) !== 1) {
                return false;
            }
        }
        return preg_match('/^[0-9]+$/', substr($dom, (int) strrpos($dom, '.') + 1)) !== 1;
    }

    /** Texto plano derivado de un HTML (enlaces como «etiqueta (url)», viñetas, saltos por bloque, entidades decodificadas). */
    public static function htmlATexto(string $html): string
    {
        $t = preg_replace('#<(style|script|head)\b.*?</\1\s*>#is', '', $html) ?? $html;
        $t = preg_replace('/[ \t\r\n]+/', ' ', $t) ?? $t;
        $t = preg_replace_callback(
            '#<a\s[^>]*?href\s*=\s*(["\'])(.*?)\1[^>]*>(.*?)</a\s*>#is',
            static function (array $m): string {
                $url = html_entity_decode($m[2], ENT_QUOTES | ENT_HTML5, 'UTF-8');
                $etiqueta = trim(html_entity_decode(strip_tags($m[3]), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                return $etiqueta !== '' && $etiqueta !== $url ? $etiqueta . ' (' . $url . ')' : $url;
            },
            $t
        ) ?? $t;
        $t = preg_replace('#<br\s*/?>#i', "\n", $t) ?? $t;
        $t = preg_replace('#<li[^>]*>#i', "\n• ", $t) ?? $t;
        $t = preg_replace('#</(p|div|h[1-6]|tr|li|ul|ol|table)\s*>#i', "\n", $t) ?? $t;
        $t = preg_replace('#</t[dh]\s*>#i', '  ', $t) ?? $t;
        $t = html_entity_decode(strip_tags($t), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $t = str_replace("\u{00A0}", ' ', $t);
        $t = preg_replace('/[ \t]+\n/', "\n", $t) ?? $t;
        $t = preg_replace('/\n[ \t]+/', "\n", $t) ?? $t;
        $t = preg_replace('/\n{3,}/', "\n\n", $t) ?? $t;
        return trim($t);
    }

    // ================================================================================================ clasificación de errores

    /**
     * Traduce una excepción de Symfony Mailer a un ErrorEnvio clasificado. Devuelve null si no es un error de transporte
     * (el emisor lo trata entonces como «fallo inesperado», reintentable).
     *
     * La FASE sale de la transcripción que Symfony adjunta a la excepción (último comando enviado: EHLO, STARTTLS, AUTH, MAIL FROM,
     * RCPT TO, DATA o el «.» final). Solo se leen los verbos; la transcripción (que lleva las credenciales en base64) nunca se
     * copia al mensaje ni a ningún registro.
     */
    public static function clasificar(\Throwable $e, string $host = '', int $puerto = 0): ?ErrorEnvio
    {
        if ($e instanceof ErrorEnvio) {
            return $e;
        }
        if ($e instanceof MimeException || $e instanceof \Symfony\Component\Mailer\Exception\InvalidArgumentException) {
            return new ErrorEnvio('Dirección o cabecera no válida: ' . self::limpiarTexto($e->getMessage()), 'validacion', null, true);
        }
        if (!$e instanceof TransportExceptionInterface) {
            return null;
        }
        $debug = $e instanceof TransportException ? $e->getDebug() : '';
        $fase = self::faseDe($debug);
        $msg = $e->getMessage();
        $codigo = (int) $e->getCode();
        $destino = $host !== '' ? "$host:$puerto" : 'el servidor SMTP';

        // Respuesta vacía (código 0): Symfony la reporta como «UnexpectedResponse» cuando el servidor cerró el socket sin contestar.
        $vacia = $e instanceof UnexpectedResponseException && $codigo === 0;
        if ($e instanceof UnexpectedResponseException && !$vacia) {
            $resumen = self::resumenRespuesta($msg, $codigo);
            $perm = $codigo !== 0 && ($codigo >= 500 || $codigo < 400);
            return match ($fase) {
                '' => new ErrorEnvio('El servidor SMTP no aceptó la conexión: ' . $resumen, 'conexion', $codigo ?: null, $codigo >= 500, true),
                'ehlo' => new ErrorEnvio('El servidor rechazó EHLO/HELO: ' . $resumen, 'ehlo', $codigo ?: null, $codigo >= 500, true),
                'tls' => new ErrorEnvio('El servidor SMTP rechazó tls: ' . $resumen, 'tls', $codigo ?: null, $perm, true),
                'auth' => new ErrorEnvio('El servidor rechazó el usuario o la contraseña SMTP (' . $resumen . ').', 'auth', $codigo ?: null, $perm, true),
                // 5xx en MAIL FROM = el servidor rechaza al REMITENTE (cuenta/configuración), no a un correo en particular.
                'mail' => new ErrorEnvio('El servidor SMTP rechazó mail: ' . $resumen, 'mail', $codigo ?: null, $perm, $perm),
                'fin' => new ErrorEnvio('El servidor no aceptó el mensaje: ' . $resumen, 'fin', $codigo ?: null, $perm, false),
                default => new ErrorEnvio('El servidor SMTP rechazó ' . $fase . ': ' . $resumen, $fase, $codigo ?: null, $perm, false),
            };
        }

        if (stripos($msg, 'Failed to find an authenticator') !== false) {
            return new ErrorEnvio('El servidor SMTP no ofrece un método de autenticación compatible (PLAIN, LOGIN, CRAM-MD5 o XOAUTH2).', 'auth', 504, true, true);
        }
        if (stripos($msg, 'Failed to authenticate') !== false) {
            $cod = $codigo > 0 ? $codigo : 535;
            return new ErrorEnvio('El servidor rechazó el usuario o la contraseña SMTP (' . self::resumenRespuesta($msg, $cod) . ').', 'auth', $cod, $cod >= 500 || $cod < 400, true);
        }
        if (stripos($msg, 'TLS required but') !== false) {
            return new ErrorEnvio('El servidor SMTP no ofrece STARTTLS: no se envían credenciales ni correos sin cifrar.', 'tls', null, true, true);
        }
        if (stripos($msg, 'Unable to connect with STARTTLS') !== false) {
            $d = self::limpiarTexto((string) preg_replace('/^.*?STARTTLS:\s*/s', '', $msg));
            return new ErrorEnvio('Falló el cifrado STARTTLS (¿certificado no confiable o nombre distinto?): ' . $d, 'tls', null, false, true);
        }
        if (stripos($msg, 'Connection could not be established') !== false) {
            $d = self::limpiarTexto((string) preg_replace('/^.*?":\s*/s', '', $msg));
            $esTls = preg_match('/ssl|certificate|crypto|tls/i', $d) === 1;
            return new ErrorEnvio(($esTls ? 'No se pudo establecer la conexión segura (TLS) con ' : 'No se pudo conectar con ') . "$destino — $d", $esTls ? 'tls' : 'conexion', null, false, true);
        }
        if ($vacia || preg_match('/timed out|closed unexpectedly|Unable to (write|read)/i', $msg) === 1) {
            $causa = stripos($msg, 'timed out') !== false ? 'tiempo de espera agotado' : 'el servidor cerró la conexión';
            $deConfig = in_array($fase, ['', 'ehlo', 'tls', 'auth'], true);
            $f = $deConfig ? ($fase === '' ? 'conexion' : $fase) : 'conexion_perdida';
            return new ErrorEnvio("Sin respuesta del servidor SMTP ($causa, fase " . ($fase === '' ? 'conexion' : $fase) . ').', $f, null, false, $deConfig);
        }
        return new ErrorEnvio('Error de transporte SMTP: ' . self::limpiarTexto($msg), $fase !== '' ? $fase : 'desconocida', $codigo > 0 ? $codigo : null, false, false);
    }

    /** Último comando SMTP que Symfony envió según su transcripción: '' (ninguno: falló al conectar o en el saludo) | ehlo | tls | auth | mail | rcpt | data | fin. */
    private static function faseDe(string $debug): string
    {
        if ($debug === '' || preg_match_all('/^\[[^\]]*\] > (EHLO|HELO|STARTTLS|AUTH|MAIL|RCPT|DATA|\.)(?=[ :]|\s*$)/m', $debug, $m) < 1) {
            return '';
        }
        return match (strtoupper((string) end($m[1]))) {
            'EHLO', 'HELO' => 'ehlo',
            'STARTTLS' => 'tls',
            'AUTH' => 'auth',
            'MAIL' => 'mail',
            'RCPT' => 'rcpt',
            'DATA' => 'data',
            default => 'fin',
        };
    }

    /** «451 4.7.1 texto» a partir del mensaje de Symfony («... with message "451 4.7.1 texto".»); respuestas multilínea unidas con « | ». */
    private static function resumenRespuesta(string $mensaje, int $codigo): string
    {
        $resp = '';
        if (preg_match_all('/with message "(.*?)"(?:\.|\s|$)/s', $mensaje, $m) > 0) {
            $resp = (string) end($m[1]);
        }
        $lineas = array_filter(array_map('trim', preg_split('/\r?\n/', $resp) ?: []), static fn (string $l): bool => $l !== '');
        $partes = array_map(static fn (string $l): string => preg_replace('/^\d{3}[ -]?/', '', $l) ?? $l, $lineas);
        $texto = implode(' | ', $partes);
        return self::limpiarTexto(trim(($codigo > 0 ? $codigo . ' ' : '') . $texto));
    }

    private static function limpiarTexto(string $t): string
    {
        $t = trim((string) preg_replace('/[\x00-\x1f\x7f]+/', ' ', $t));
        $t = (string) preg_replace('/\s{2,}/', ' ', $t);
        if (!mb_check_encoding($t, 'UTF-8')) {
            $t = mb_convert_encoding($t, 'UTF-8', 'ISO-8859-1');
        }
        return mb_strlen($t) > 200 ? mb_substr($t, 0, 200) . '…' : $t;
    }
}
