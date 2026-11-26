<?php
declare(strict_types=1);

namespace Dga\Storage;

use Aws\Exception\AwsException;
use Dga\Clock;
use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Http\Entrada;
use Dga\Http\Salida;
use Illuminate\Support\Facades\Storage as LaravelStorage;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class Storage
{
    /** Extensión -> MIME aceptado. */
    public const MIME_POR_EXT = [
        'jpg'  => ['image/jpeg'],
        'jpeg' => ['image/jpeg'],
        'png'  => ['image/png'],
        'webp' => ['image/webp'],
        'gif'  => ['image/gif'],
        'heic' => ['image/heic', 'image/heif'],
        'heif' => ['image/heif', 'image/heic'],
        'pdf'  => ['application/pdf'],
    ];

    public function __construct(private readonly Ctx $ctx)
    {
    }

    /** @return array<string,mixed> */
    private function bucket(string $nombre): array
    {
        $b = $this->ctx->cfg->get('storage.buckets', [])[$nombre] ?? null;

        if (!is_array($b) || !preg_match('/^[a-z0-9][a-z0-9-]{1,62}$/', $nombre)) {
            throw ApiError::noEncontrado('Bucket no encontrado.', 'PGRST205');
        }

        return $b;
    }

    /**
     * Raíz local. Se conserva para leer archivos anteriores.
     */
    private function raiz(): string
    {
        $r = (string) $this->ctx->cfg->get('storage.ruta', '');

        if ($r === '') {
            throw new \RuntimeException('Falta storage.ruta en la configuración.');
        }

        if (!is_dir($r) && !@mkdir($r, 0750, true) && !is_dir($r)) {
            throw new \RuntimeException('No se pudo crear la carpeta de archivos.');
        }

        $ht = rtrim($r, '/\\') . '/.htaccess';

        if (!is_file($ht)) {
            @file_put_contents(
                $ht,
                "Options -Indexes -ExecCGI\n"
                . "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n"
                . "<IfModule !mod_authz_core.c>\n    Deny from all\n</IfModule>\n"
                . "<IfModule mod_php.c>\n    php_flag engine off\n</IfModule>\n"
                . "RemoveHandler .php .phtml .php3 .php4 .php5 .php7 .php8 .phar\n"
                . "AddType text/plain .php .phtml .phar\n"
            );
        }

        return (string) realpath($r);
    }

    /** Valida y normaliza la ruta relativa dentro del bucket. */
    public static function ruta(string $p): string
    {
        if (
            $p === ''
            || strlen($p) > 255
            || preg_match('/[\x00-\x1f\\\\]/', $p)
            || str_starts_with($p, '/')
            || str_ends_with($p, '/')
        ) {
            throw ApiError::pedidoInvalido('Ruta de archivo inválida.', 'PGRST100');
        }

        $segs = explode('/', $p);

        if (count($segs) > 6) {
            throw ApiError::pedidoInvalido('Ruta de archivo inválida (demasiado profunda).', 'PGRST100');
        }

        foreach ($segs as $s) {
            if (
                $s === ''
                || $s === '.'
                || $s === '..'
                || strlen($s) > 120
                || !preg_match('/^[A-Za-z0-9._-]+$/', $s)
                || str_starts_with($s, '.')
            ) {
                throw ApiError::pedidoInvalido(
                    'Ruta de archivo inválida: use letras, números, punto, guion y guion bajo.',
                    'PGRST100'
                );
            }
        }

        return $p;
    }

    private static function extension(string $ruta): string
    {
        $e = strtolower((string) pathinfo($ruta, PATHINFO_EXTENSION));

        if (!isset(self::MIME_POR_EXT[$e])) {
            throw new ApiError(
                415,
                'Tipo de archivo no permitido: solo imágenes (jpg, png, webp, gif, heic) y PDF.',
                'PGRST415'
            );
        }

        return $e;
    }

    /**
     * Configuración del disco S3.
     */
    private function discoS3(): \Illuminate\Contracts\Filesystem\Filesystem
    {
        return LaravelStorage::disk('s3');
    }

    /**
     * Clave relativa al disco S3.
     * El root del disco agrega el prefijo dga.
     */
    private function claveS3(string $bucket, string $path): string
    {
        return $bucket . '/' . $path;
    }

    /**
     * POST /api/storage/{bucket}: multipart con file y path.
     */
    public function subir(string $bucket): Response
    {
        $cfg = $this->bucket($bucket);

        if ($this->ctx->esAnon()) {
            throw ApiError::noAutenticado(
                'Se requiere iniciar sesión para subir archivos.',
                '42501'
            );
        }

        if (!in_array($this->ctx->rol, $cfg['roles_subida'] ?? [], true)) {
            throw ApiError::prohibido('Su rol no puede subir archivos a este almacenamiento.');
        }

        $largo = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
        $limitePost = self::bytesIni((string) ini_get('post_max_size'));

        if ($limitePost > 0 && $largo > $limitePost) {
            throw self::demasiadoGrande($limitePost, 'post_max_size');
        }

        $f = $_FILES['file'] ?? null;
        $path = $_POST['path'] ?? null;

        if (!is_array($f) || !is_string($path)) {
            throw ApiError::pedidoInvalido(
                'Envíe multipart/form-data con los campos «file» y «path».',
                'PGRST102'
            );
        }

        $err = (int) ($f['error'] ?? UPLOAD_ERR_NO_FILE);

        if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
            throw self::demasiadoGrande(
                self::bytesIni((string) ini_get('upload_max_filesize')),
                'upload_max_filesize'
            );
        }

        if ($err === UPLOAD_ERR_PARTIAL) {
            throw new ApiError(
                408,
                'La subida se interrumpió antes de terminar. Inténtelo de nuevo.',
                'PGRST408'
            );
        }

        if (
            $err !== UPLOAD_ERR_OK
            || !is_string($f['tmp_name'] ?? null)
            || !is_uploaded_file($f['tmp_name'])
        ) {
            throw ApiError::pedidoInvalido(
                'No se recibió el archivo correctamente.',
                'PGRST102'
            );
        }

        $max = (int) $this->ctx->cfg->get('storage.max_bytes', 10485760);
        $tam = (int) filesize($f['tmp_name']);

        if ($tam <= 0) {
            throw ApiError::pedidoInvalido('El archivo está vacío.', 'PGRST102');
        }

        if ($tam > $max) {
            throw new ApiError(
                413,
                'El archivo supera el tamaño máximo permitido (' . intdiv($max, 1048576) . ' MB).',
                'PGRST413'
            );
        }

        $path = self::ruta($path);
        $ext = self::extension($path);
        $mime = $this->detectarMime($f['tmp_name']);

        if (!in_array($mime, self::MIME_POR_EXT[$ext], true)) {
            throw new ApiError(
                415,
                'El contenido del archivo no corresponde a su extensión o no está permitido.',
                'PGRST415'
            );
        }

        $disk = $this->discoS3();
        $diskConfig = config('filesystems.disks.s3', []);

        $bucketS3 = (string) ($diskConfig['bucket'] ?? '');

        if ($bucketS3 === '') {
            throw new \RuntimeException('Falta AWS_BUCKET en la configuración del disco S3.');
        }

        $root = trim((string) ($diskConfig['root'] ?? ''), '/');

        if ($root === '') {
            throw new \RuntimeException('El disco S3 debe tener configurado el prefijo dga.');
        }

        $key = $root . '/' . $bucket . '/' . $path;

        $in = fopen($f['tmp_name'], 'rb');

        if ($in === false) {
            throw new \RuntimeException('No se pudo abrir el archivo temporal.');
        }

        try {
            /*
             * PutObject condicional:
             * S3 rechazará la subida si la clave ya existe.
             * No usamos exists() como única protección porque
             * dos solicitudes simultáneas podrían pasar esa comprobación.
             */
            $disk->getClient()->putObject([
                'Bucket' => $bucketS3,
                'Key' => $key,
                'Body' => $in,
                'ContentLength' => $tam,
                'ContentType' => $mime,
                'CacheControl' => (bool) ($cfg['publico'] ?? false)
                    ? 'public, max-age=31536000, immutable'
                    : 'private, no-store',
                'IfNoneMatch' => '*',
            ]);
        } catch (AwsException $e) {
            $status = (int) ($e->getStatusCode() ?? 0);
            $code = (string) $e->getAwsErrorCode();

            if (
                $status === 412
                || $status === 409
                || in_array($code, ['PreconditionFailed', 'ConditionalRequestConflict'], true)
            ) {
                throw ApiError::conflicto(
                    'Ya existe un archivo con esa ruta: no se sobrescribe (suba con otro nombre).',
                    '23505'
                );
            }

            throw $e;
        } finally {
            if (is_resource($in)) {
                fclose($in);
            }
        }

        return Salida::json(201, [
            'bucket' => $bucket,
            'path' => $path,
            'size' => $tam,
            'mime' => $mime,
            'url' => $this->urlPublica($bucket, $path),
            'subido_por' => $this->ctx->actorNombre,
            'subido_at' => Clock::iso(),
        ]);
    }

    /** «8M», «512K», «1G», «2097152» -> bytes. */
    public static function bytesIni(string $v): int
    {
        $v = trim($v);

        if ($v === '' || $v === '-1') {
            return 0;
        }

        $n = (int) $v;

        return match (strtolower(substr($v, -1))) {
            'g' => $n * 1073741824,
            'm' => $n * 1048576,
            'k' => $n * 1024,
            default => $n,
        };
    }

    private static function demasiadoGrande(int $bytes, string $directiva): ApiError
    {
        $legible = $bytes >= 1048576
            ? rtrim(rtrim(number_format($bytes / 1048576, 1, '.', ''), '0'), '.') . ' MB'
            : max(1, intdiv($bytes, 1024)) . ' KB';

        return new ApiError(
            413,
            "El archivo es demasiado grande para el servidor (límite: {$legible}). Reduzca su tamaño e inténtelo de nuevo.",
            'PGRST413',
            "PHP {$directiva} = {$legible}",
            'Si necesita archivos más grandes, pida a Desarrollo subir upload_max_filesize y post_max_size de PHP (y storage.max_bytes).'
        );
    }

    public function urlPublica(string $bucket, string $path): string
    {
        $base = rtrim((string) $this->ctx->cfg->get('storage.url_publica', ''), '/');

        return ($base !== '' ? $base : '/api/storage')
            . '/' . $bucket
            . '/' . implode('/', array_map('rawurlencode', explode('/', $path)));
    }

    /**
     * GET /api/storage/{bucket}/{path}.
     * Primero busca en S3; si no existe, intenta recuperar el archivo local anterior.
     */
    public function servir(string $bucket, string $path, Entrada $req): Response
    {
        $cfg = $this->bucket($bucket);

        if (!(bool) ($cfg['publico'] ?? false)) {
            if ($this->ctx->esAnon()) {
                throw ApiError::noAutenticado('Se requiere iniciar sesión.', '42501');
            }

            $roles = $cfg['roles_lectura'] ?? [];

            if ($roles !== [] && !in_array($this->ctx->rol, $roles, true)) {
                throw ApiError::prohibido();
            }
        }

        $path = self::ruta($path);
        $ext = self::extension($path);
        $mime = self::MIME_POR_EXT[$ext][0];

        $cache = (bool) ($cfg['publico'] ?? false)
            ? 'public, max-age=31536000, immutable'
            : 'private, no-store';

        $headers = [
            'Cache-Control' => $cache,
            'X-Content-Type-Options' => 'nosniff',
            'Content-Disposition' => 'inline; filename="' . basename($path) . '"',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ];

        /*
         * 1. Buscar en S3.
         */
        $disk = $this->discoS3();
        $key = $this->claveS3($bucket, $path);

        if ($disk->exists($key)) {
            $stream = $disk->readStream($key);

            if (!is_resource($stream)) {
                throw new \RuntimeException('No se pudo abrir el archivo almacenado en S3.');
            }

            $size = $disk->size($key);

            $headers['Content-Type'] = $mime;

            if ($size >= 0) {
                $headers['Content-Length'] = (string) $size;
            }

            return new StreamedResponse(
                static function () use ($stream): void {
                    try {
                        fpassthru($stream);
                    } finally {
                        if (is_resource($stream)) {
                            fclose($stream);
                        }
                    }
                },
                200,
                $headers
            );
        }

        /*
         * 2. Compatibilidad: si no está en S3, buscar en el almacenamiento local.
         * No se mueve ni elimina el archivo local.
         */
        $base = realpath($this->raiz() . DIRECTORY_SEPARATOR . $bucket);

        $archivo = $base === false
            ? false
            : realpath(
                $base . DIRECTORY_SEPARATOR
                . str_replace('/', DIRECTORY_SEPARATOR, $path)
            );

        if (
            $archivo === false
            || !str_starts_with($archivo, $base . DIRECTORY_SEPARATOR)
            || !is_file($archivo)
        ) {
            throw ApiError::noEncontrado('Archivo no encontrado.', 'PGRST116');
        }

        $headers['Content-Type'] = $mime;

        return Salida::archivo($archivo, $mime, $headers);
    }

    private function detectarMime(string $archivo): string
    {
        $fi = new \finfo(FILEINFO_MIME_TYPE);
        $m = $fi->file($archivo);

        return is_string($m) ? $m : 'application/octet-stream';
    }
}
