<?php
declare(strict_types=1);

/**
 * Puente de PRUEBA entre Node y el correo de Laravel / el emisor (no se usa en producción). La conexión SMTP la configura quien
 * lo invoca con variables MAIL_* en el entorno del proceso (igual que en producción: config/mail.php + .env).
 * Lee JSON por stdin:
 *   {"modo":"enviar","ahora":"2026-10-26T18:00:00Z","mensajes":[{de,deNombre,para,paraNombre,asunto,html,texto,responderA,id,cabeceras}, ...]}
 *        -> Transporte::enviar() por cada mensaje, REUTILIZANDO el mismo transporte (una sola conexión); responde un arreglo de
 *           {ok} o {ok:false, fase, codigo, permanente, conexion, mensaje}
 *   {"modo":"probar"}                  -> Transporte::probar() (lo que hace dga:diagnostico --smtp): conecta/cifra/autentica, no envía
 *   {"modo":"config"}                  -> Transporte::configuracion() (revisión sin conectar)
 *   {"modo":"texto","html":"..."}      -> Transporte::htmlATexto()
 *   {"modo":"retener-bloqueo","config":"ruta","segundos":4} -> toma el GET_LOCK del emisor y lo retiene
 *   {"modo":"encolar","config":"ruta","correos":[...]}      -> Outbox::encolar() real
 * Responde JSON por stdout.
 */

require __DIR__ . '/laravel-boot.php';

use Dga\Clock;
use Dga\Db;
use Dga\Domain\Compras\Correo\ErrorEnvio;
use Dga\Domain\Compras\Correo\Emisor;
use Dga\Domain\Compras\Correo\Transporte;

$in = json_decode((string) stream_get_contents(STDIN), true);
$modo = $in['modo'] ?? 'enviar';
dga_laravel($in['config'] ?? null);
if (!empty($in['ahora'])) {
    Clock::fijar(new DateTimeImmutable($in['ahora']));
}

$err = static fn (ErrorEnvio $e): array => ['ok' => false, 'fase' => $e->fase, 'codigo' => $e->codigoSmtp, 'permanente' => $e->permanente, 'conexion' => $e->conexion, 'mensaje' => $e->getMessage()];

if ($modo === 'texto') {
    echo json_encode(['texto' => Transporte::htmlATexto((string) $in['html'])], JSON_UNESCAPED_UNICODE);
    exit(0);
}
if ($modo === 'config') {
    try {
        echo json_encode(['ok' => true] + Transporte::configuracion(), JSON_UNESCAPED_UNICODE);
    } catch (ErrorEnvio $e) {
        echo json_encode($err($e), JSON_UNESCAPED_UNICODE);
    }
    exit(0);
}
if ($modo === 'probar') {
    try {
        (new Transporte())->probar();
        echo json_encode(['ok' => true]);
    } catch (ErrorEnvio $e) {
        echo json_encode($err($e), JSON_UNESCAPED_UNICODE);
    }
    exit(0);
}
if ($modo === 'retener-bloqueo') {
    $db = Db::conectar();
    $nombre = Emisor::nombreBloqueo($db);
    $db->valor('SELECT GET_LOCK(?, 0)', [$nombre]);
    fwrite(STDOUT, "LISTO\n");
    fflush(STDOUT);
    sleep((int) ($in['segundos'] ?? 4));
    exit(0);
}
if ($modo === 'encolar') {
    // Usa el Outbox REAL (copias de respaldo incluidas) para verificar el contrato cola -> emisor.
    $db = Db::conectar();
    $ids = [];
    foreach ($in['correos'] as $c) {
        $ids[] = \Dga\Domain\Compras\Correo\Outbox::encolar($db, $c['para'], $c['nombre'] ?? null, $c['asunto'], $c['html'], $c['tipo'], null, $c['extra'] ?? []);
    }
    echo json_encode(['ids' => $ids]);
    exit(0);
}

$tr = new Transporte();
$res = [];
foreach ($in['mensajes'] as $m) {
    try {
        $tr->enviar($m);
        $res[] = ['ok' => true];
    } catch (ErrorEnvio $e) {
        $res[] = $err($e);
    } catch (Throwable $e) {
        $res[] = ['ok' => false, 'fase' => 'inesperado', 'codigo' => null, 'permanente' => false, 'conexion' => false, 'mensaje' => get_class($e) . ': ' . $e->getMessage()];
    }
}
$tr->cerrar();
echo json_encode($res, JSON_UNESCAPED_UNICODE);
