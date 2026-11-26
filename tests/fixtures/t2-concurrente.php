<?php
declare(strict_types=1);

/**
 * Apoyo de PRUEBA (no es parte de la aplicación): ejecuta UNA RPC de Compras en un proceso PHP propio, igual que lo haría una petición
 * HTTP (misma transacción y mismo contexto de auditoría), para poder lanzar varios procesos A LA VEZ contra la misma base
 * (el servidor embebido de PHP en Windows atiende de una petición en una).
 *
 *   php t2-concurrente.php <config> <rpc> <json-params> [--rol=admin|anon|...] [--usuario-id=UUID] [--inicio-ms=EPOCH] [--retener-ms=N]
 *
 *   --inicio-ms:  espera (espera activa) a ese instante antes de empezar: sincroniza varios procesos.
 *   --retener-ms: (con --folio=REQ-...) dentro de la transacción bloquea primero esa requisición (FOR UPDATE) y espera N ms antes de ejecutar la RPC:
 *                 deja ABIERTA la ventana de carrera para que el otro proceso choque con el bloqueo.
 * Imprime una línea JSON: {"estado":200|4xx,"cuerpo":...,"t_ini":ms,"t_fin":ms}.
 */

require __DIR__ . '/laravel-boot.php';

use Dga\Audit\Audit;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Rpc\Rpc;
use Dga\Writer;

$args = array_slice($argv, 1);
$pos = [];
$opt = [];
foreach ($args as $a) {
    if (str_starts_with($a, '--')) {
        $kv = explode('=', substr($a, 2), 2);
        $opt[$kv[0]] = $kv[1] ?? true;
    } else {
        $pos[] = $a;
    }
}
[$cfgRuta, $rpc, $jsonParams] = [$pos[0], $pos[1], $pos[2] ?? '{}'];
$cfg = dga_laravel($cfgRuta);
$db = Db::conectar();

$ctx = new Ctx($db, $cfg, null, null, 'anon', null, 'rpc');
if (isset($opt['usuario-id'])) {
    $f = $db->uno('SELECT id, display_name, role, participante_id FROM profiles WHERE id = ?', [$opt['usuario-id']]);
    $ctx = new Ctx($db, $cfg, (string) $f['id'], (string) $f['display_name'], (string) $f['role'], $f['participante_id'] !== null ? (string) $f['participante_id'] : null, 'rpc');
}
$params = json_decode($jsonParams, false);
$params = $params === null ? [] : get_object_vars($params);

if (isset($opt['inicio-ms'])) {
    while ((int) (microtime(true) * 1000) < (int) $opt['inicio-ms']) {
        usleep(200);
    }
}
$t0 = (int) (microtime(true) * 1000);
try {
    Audit::fijarActor($db, $ctx);
    $r = $db->tx(static function () use ($ctx, $db, $rpc, $params, $opt) {
        if (isset($opt['retener-ms']) && isset($opt['folio'])) {
            Writer::leer($ctx, 'cmp_requisiciones', ['folio' => $opt['folio']], true);
            usleep((int) $opt['retener-ms'] * 1000);
        }
        return Rpc::ejecutar($ctx, $rpc, $params);
    });
    $salida = ['estado' => 200, 'cuerpo' => $r];
} catch (ApiError $e) {
    $salida = ['estado' => $e->status, 'cuerpo' => $e->aArreglo()];
} catch (\PDOException $e) {
    $x = Db::traducir($e);
    $salida = ['estado' => $x->status, 'cuerpo' => $x->aArreglo()];
}
$salida['t_ini'] = $t0;
$salida['t_fin'] = (int) (microtime(true) * 1000);
echo json_encode($salida, JSON_UNESCAPED_UNICODE) . "\n";
