<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Servicios;

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Cfg;
use Dga\Domain\Compras\Correo\Notificador;
use Dga\Domain\Compras\Correo\Outbox;
use Dga\Domain\Compras\Correo\Plantillas;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Support\Dec;
use Dga\Writer;

/**
 * RPC de requisiciones: formulario y directorio públicos, alta, consulta por folio+token, confirmación de recibido y cambio de estado.
 * Equivale a cmp_formulario_publico, cmp_directorio_publico, cmp_crear_requisicion, cmp_consultar_requisicion, cmp_confirmar_recibido
 * y cmp_cambiar_estado. Las públicas NUNCA devuelven proveedores, precios, montos, correos ni tokens ajenos.
 */
final class Requisiciones
{
    /** cmp_directorio_publico: solicitantes activos, SIN correos. @return list<array<string,mixed>> */
    public static function directorioPublico(Ctx $ctx): array
    {
        $r = [];
        foreach ($ctx->db->todos("SELECT id, nombre, area, ubicacion_id FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"solicitante\"') ORDER BY nombre, id") as $p) {
            $r[] = ['id' => $p['id'], 'nombre' => $p['nombre'], 'area' => $p['area'], 'ubicacion_id' => $p['ubicacion_id']];
        }
        return $r;
    }

    /** cmp_formulario_publico: listas cerradas del formulario (categorías, catálogo sin costos ni proveedores, sucursales). @return array<string,mixed> */
    public static function formularioPublico(Ctx $ctx): array
    {
        $db = $ctx->db;
        $cat = [];
        foreach ($db->todos('SELECT id, nombre, destino_inventario FROM cmp_categorias WHERE activo = 1 ORDER BY orden, id') as $c) {
            $cat[] = ['id' => $c['id'], 'nombre' => $c['nombre'], 'destinoInventario' => $c['destino_inventario']];
        }
        $prod = [];
        foreach ($db->todos('SELECT id, categoria_id, producto, unidad FROM cmp_catalogo WHERE activo = 1 ORDER BY producto, id') as $k) {
            $prod[] = ['id' => $k['id'], 'categoriaId' => $k['categoria_id'], 'producto' => $k['producto'], 'unidad' => $k['unidad']];
        }
        $ub = [];
        foreach ($db->todos('SELECT id, nombre, tipo FROM inv_ubicaciones WHERE activo = 1 ORDER BY nombre, id') as $u) {
            $ub[] = ['id' => $u['id'], 'nombre' => $u['nombre'], 'tipo' => $u['tipo']];
        }
        return ['categorias' => $cat, 'catalogo' => $prod, 'ubicaciones' => $ub];
    }

    // ------------------------------------------------------------------------------------------------ alta

    /** @param array<string,mixed> $a  `->>` de jsonb: texto del valor ('' si no existe o es null). */
    private static function txt(array $a, string $k): string
    {
        $v = $a[$k] ?? null;
        if ($v === null) {
            return '';
        }
        if (is_string($v)) {
            return $v;
        }
        if (is_bool($v)) {
            return $v ? 'true' : 'false';
        }
        if (is_int($v) || is_float($v)) {
            return (string) $v;
        }
        return (string) json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** left(btrim(x), n) */
    private static function recorte(string $s, int $n): string
    {
        return mb_substr(trim($s, ' '), 0, $n);
    }

    /**
     * cmp_crear_requisicion (pública): crea la requisición con sus partidas. El solicitante se elige del directorio (se usa el correo
     * REGISTRADO, nunca uno tecleado). Todo o nada: cualquier error revierte requisición, partidas, historial y correos.
     * @return array{folio:string,token:string}
     */
    public static function crear(Ctx $ctx, mixed $crudo): array
    {
        $db = $ctx->db;
        if (!($crudo instanceof \stdClass)) {
            throw ApiError::regla('Solicitud no válida.');
        }
        $json = (string) json_encode($crudo, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (strlen($json) > 1500000) {
            throw ApiError::regla('La solicitud es demasiado grande.');
        }
        /** @var array<string,mixed> $payload */
        $payload = json_decode($json, true);

        $solId = self::txt($payload, 'solicitanteId');
        $p = $solId === '' ? null : $db->uno("SELECT id, nombre, correo, area FROM cmp_participantes WHERE id = ? AND activo = 1 AND JSON_CONTAINS(roles, '\"solicitante\"')", [$solId]);
        if ($p === null || (string) $p['id'] !== $solId) {   // la comparación del id es exacta (sin ignorar mayúsculas)
            throw ApiError::regla('Elige tu nombre del directorio de solicitantes.');
        }
        $ahora = Clock::ahora();
        if ((int) $db->valor('SELECT COUNT(*) FROM cmp_requisiciones WHERE solicitante_id = ? AND created_at > ?', [$p['id'], Clock::sql($ahora->modify('-10 minutes'))]) >= 10) {
            throw ApiError::regla('Demasiadas requisiciones en poco tiempo. Intenta de nuevo en unos minutos.');
        }

        $urg = self::txt($payload, 'urgencia') === '' ? 'normal' : self::txt($payload, 'urgencia');
        if (!in_array($urg, ['normal', 'urgente'], true)) {
            throw ApiError::regla('Urgencia no válida.');
        }

        $ubic = [];
        $u = $payload['ubicaciones'] ?? [];
        if (is_array($u)) {
            foreach ($u as $x) {
                $ubic[] = is_string($x) ? $x : (is_bool($x) ? ($x ? 'true' : 'false') : (is_scalar($x) ? (string) $x : (string) json_encode($x)));
            }
        }
        $ubic = array_values(array_unique($ubic));
        sort($ubic, SORT_STRING);
        if (count($ubic) < 1 || count($ubic) > 12) {
            throw ApiError::regla('Elige al menos una sucursal (máximo 12).');
        }
        $validas = [];
        $marcas = implode(', ', array_fill(0, count($ubic), '?'));
        foreach ($db->todos("SELECT id FROM inv_ubicaciones WHERE activo = 1 AND id IN ($marcas)", $ubic) as $f) {
            $validas[] = (string) $f['id'];
        }
        foreach ($ubic as $x) {
            if (!in_array($x, $validas, true)) {
                throw ApiError::regla('Alguna sucursal no es válida.');
            }
        }

        $para = self::recorte(self::txt($payload, 'paraQuien'), 300);
        $para = $para === '' ? null : $para;
        $fechaTxt = self::txt($payload, 'fechaRequerida');
        $fecha = null;
        if ($fechaTxt !== '') {
            if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/', $fechaTxt, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
                throw ApiError::pedidoInvalido('La fecha requerida no es válida (use AAAA-MM-DD).', '22007');
            }
            $fecha = "$m[1]-$m[2]-$m[3]";
        }

        $prov = $payload['proveedoresSugeridos'] ?? [];
        if (!is_array($prov) || !array_is_list($prov)) {
            $prov = [];
        }
        if (count($prov) > 10) {
            throw ApiError::regla('Máximo 10 proveedores sugeridos.');
        }

        $partidas = $payload['partidas'] ?? null;
        if (!is_array($partidas) || !array_is_list($partidas) || count($partidas) < 1) {
            throw ApiError::regla('Agrega al menos una partida.');
        }
        if (count($partidas) > 50) {
            throw ApiError::regla('Máximo 50 partidas por requisición.');
        }

        $token = \Dga\Support\Ids::token64();
        $notas = self::recorte(self::txt($payload, 'notas'), 1000);
        $ctxP = $ctx->conEtiqueta('Solicitante (liga pública): ' . $p['nombre']);

        return Sesion::con(['usuario' => (string) $p['nombre']], function () use ($ctx, $ctxP, $db, $p, $ahora, $urg, $ubic, $para, $fecha, $prov, $partidas, $token, $notas): array {
            // Folio «REQ-AAAAMMDD-HHMMSS» en hora de México; si ya existe (mismo segundo) se usa el siguiente segundo libre.
            $mx = $ahora->setTimezone(new \DateTimeZone('America/Mexico_City'));
            $folio = null;
            for ($seg = 0; $seg < 120 && $folio === null; $seg++) {
                $candidato = 'REQ-' . $mx->modify("+{$seg} seconds")->format('Ymd-His');
                if ($db->valor('SELECT 1 FROM cmp_requisiciones WHERE folio = ?', [$candidato]) !== null) {
                    continue;
                }
                try {
                    $db->tx(static function () use ($ctxP, $candidato, $p, $ubic, $para, $urg, $fecha, $token, $prov, $notas, $ahora): void {
                        Writer::insertar($ctxP, 'cmp_requisiciones', [
                            'folio' => $candidato,
                            'solicitante_id' => $p['id'],
                            'solicitante_nombre' => $p['nombre'],
                            'solicitante_correo' => $p['correo'],
                            'area' => $p['area'],
                            'ubicaciones' => $ubic,
                            'para_quien' => $para,
                            'urgencia' => $urg,
                            'fecha_requerida' => $fecha,
                            'token' => $token,
                            'proveedores_sugeridos' => $prov,
                            'notas' => $notas === '' ? null : $notas,
                            'created_at' => Clock::iso($ahora),
                            'updated_at' => Clock::iso($ahora),
                        ]);
                    });
                    $folio = $candidato;
                } catch (ApiError $e) {
                    if ($e->codigo !== '23505' || !str_contains($e->getMessage(), 'PRIMARY')) {
                        throw $e;
                    }
                }
            }
            if ($folio === null) {
                throw ApiError::regla('No se pudo asignar un folio. Intenta de nuevo.');
            }

            $hayTi = false;
            foreach ($partidas as $idx => $el) {
                $i = $idx + 1;
                $el = is_array($el) ? $el : [];
                $prod = self::recorte(self::txt($el, 'producto'), 200);
                if ($prod === '') {
                    throw ApiError::regla("La partida $i no tiene producto.");
                }
                $cantTxt = self::txt($el, 'cantidad');
                $cant = is_numeric($cantTxt) && !is_nan((float) $cantTxt) && is_finite((float) $cantTxt) ? (float) $cantTxt : null;
                if ($cant === null || $cant <= 0 || $cant > 100000) {
                    throw ApiError::regla("La cantidad de la partida $i no es válida.");
                }
                $catId = self::txt($el, 'categoriaId');
                $cat = $catId === '' ? null : $db->uno('SELECT id, destino_inventario FROM cmp_categorias WHERE id = ? AND activo = 1', [$catId]);
                if ($cat === null || (string) $cat['id'] !== $catId) {
                    throw ApiError::regla("La partida $i necesita una categoría válida.");
                }
                if ($cat['destino_inventario'] === 'ti') {
                    $hayTi = true;
                }
                $dist = $el['distribucion'] ?? [];
                if (!is_array($dist) || ($dist !== [] && array_is_list($dist))) {
                    $dist = [];
                }
                if ($dist !== []) {
                    foreach (array_keys($dist) as $k) {
                        if (!in_array((string) $k, $ubic, true)) {
                            throw ApiError::regla("El reparto de la partida $i usa una sucursal que no elegiste.");
                        }
                    }
                    $vals = [];
                    foreach ($dist as $v) {
                        if (!is_numeric(is_string($v) ? $v : (is_scalar($v) ? (string) $v : 'x'))) {
                            throw ApiError::regla("El reparto por sucursal de la partida $i no suma la cantidad.");
                        }
                        $vals[] = (float) $v;
                    }
                    if (!Dec::igual(Dec::suma($vals), $cant)) {
                        throw ApiError::regla("El reparto por sucursal de la partida $i no suma la cantidad.");
                    }
                }
                $img = trim(self::txt($el, 'imagenUrl'), ' ');
                if ($img !== '' && !(preg_match('#^https?://#i', $img) === 1 || (preg_match('#^data:image/(png|jpeg|webp);base64,#i', $img) === 1 && strlen($img) <= 400000))) {
                    $img = '';
                }
                $d = static fn (string $k, int $n): ?string => ($x = self::recorte(self::txt($el, $k), $n)) === '' ? null : $x;
                Writer::insertar($ctxP, 'cmp_partidas', [
                    'id' => $folio . '-P' . $i,
                    'folio' => $folio,
                    'num' => $i,
                    'categoria_id' => $cat['id'],
                    'producto' => $prod,
                    'cantidad' => $cant,
                    'descripcion' => $d('descripcion', 500),
                    'modelo_marca' => $d('modeloMarca', 200),
                    'comentario' => $d('comentario', 500),
                    'imagen_url' => $img === '' ? null : $img,
                    'distribucion' => $dist,
                ]);
            }
            if ($hayTi && $para === null) {
                throw ApiError::regla('En compras de tecnología indica para quién es la compra.');
            }

            $base = Cfg::urlBase($db);
            $nombre = (string) $p['nombre'];
            Outbox::encolar(
                $db,
                (string) $p['correo'],
                $nombre,
                'Recibimos tu requisición ' . $folio,
                Plantillas::html(
                    'Recibimos tu requisición',
                    '<p>Hola ' . Plantillas::esc($nombre) . ',</p><p>Tu requisición <b>' . $folio . '</b> quedó registrada y será revisada por Adquisiciones. Puedes consultar su avance en cualquier momento con la liga de seguimiento.</p>'
                    . Plantillas::partidasHtml($db, $folio),
                    'Ver seguimiento',
                    $base . '/compras/estatus/' . $folio . '/' . $token
                ),
                'confirmacion_solicitante',
                $folio
            );
            Notificador::rol(
                $db,
                $folio,
                'comprador',
                'Nueva requisición ' . $folio . ($urg === 'urgente' ? ' (URGENTE)' : ''),
                Plantillas::html(
                    'Nueva requisición por atender',
                    '<p>' . Plantillas::esc($nombre) . ' (' . Plantillas::esc($p['area'] !== null ? (string) $p['area'] : null) . ') levantó la requisición <b>' . $folio . '</b>'
                    . ($urg === 'urgente' ? ' marcada como <b>URGENTE</b>' : '') . '.</p>' . Plantillas::partidasHtml($db, $folio),
                    'Abrir en la plataforma',
                    $base . '/compras/requisicion/' . $folio
                ),
                'nueva_requisicion'
            );
            return ['folio' => $folio, 'token' => $token];
        });
    }

    // ------------------------------------------------------------------------------------------------ consulta y confirmación

    /**
     * cmp_consultar_requisicion (pública): SOLO folio, solicitante, área, sucursales, productos y estatus. NUNCA proveedor/precios/montos.
     * null si el folio o el token no coinciden.
     * @return array<string,mixed>|null
     */
    public static function consultar(Ctx $ctx, ?string $folio, ?string $token): ?array
    {
        $db = $ctx->db;
        if ($folio === null || $token === null) {
            return null;
        }
        $r = Datos::fila($ctx, 'cmp_requisiciones', 'folio = ? AND token = ?', [$folio, $token]);
        if ($r === null) {
            return null;
        }
        $suc = [];
        $ids = is_array($r['ubicaciones']) ? array_values($r['ubicaciones']) : [];
        if ($ids !== []) {
            foreach ($db->todos('SELECT nombre FROM inv_ubicaciones WHERE id IN (' . implode(', ', array_fill(0, count($ids), '?')) . ') ORDER BY nombre, id', array_map('strval', $ids)) as $u) {
                $suc[] = $u['nombre'];
            }
        }
        $partidas = [];
        foreach ($db->todos('SELECT num, producto, cantidad FROM cmp_partidas WHERE folio = ? ORDER BY num', [$r['folio']]) as $x) {
            $partidas[] = ['num' => (int) $x['num'], 'producto' => $x['producto'], 'cantidad' => (float) $x['cantidad']];
        }
        $hist = [];
        foreach (Datos::filas($ctx, 'cmp_historial', 'folio = ?', [$r['folio']], 'fecha, id') as $h) {
            $hist[] = ['estado' => $h['a_estado'], 'fecha' => $h['fecha']];
        }
        return [
            'folio' => $r['folio'],
            'solicitante' => $r['solicitante_nombre'],
            'area' => $r['area'],
            'sucursales' => $suc,
            'urgencia' => $r['urgencia'],
            'estado' => $r['estado'],
            'creada' => $r['created_at'],
            'partidas' => $partidas,
            'historial' => $hist,
        ];
    }

    /**
     * cmp_confirmar_recibido (pública): el solicitante confirma que recibió su compra (liga de seguimiento = folio + token de la requisición).
     * @return array{ok:bool,folio:string,estado:string,mensaje:string}
     */
    public static function confirmarRecibido(Ctx $ctx, ?string $folio, ?string $token): array
    {
        $db = $ctx->db;
        $r = ($folio === null || $token === null) ? null : Datos::fila($ctx, 'cmp_requisiciones', 'folio = ? AND token = ?', [$folio, $token], true);
        if ($r === null) {
            throw ApiError::regla('La liga no es válida.');
        }
        if ($r['estado'] === 'entregada') {
            return ['ok' => true, 'folio' => $r['folio'], 'estado' => 'entregada', 'mensaje' => 'Ya habías confirmado la recepción.'];
        }
        if ($r['estado'] !== 'comprada') {
            throw ApiError::regla('Todavía no se registra la compra de esta requisición (estado: ' . Plantillas::estadoLabel((string) $r['estado']) . ').');
        }
        $nombre = (string) $r['solicitante_nombre'];
        $ctxS = $ctx->conEtiqueta('Solicitante (liga pública): ' . $nombre);
        return Sesion::con(['sistema' => true, 'usuario' => $nombre, 'comentario' => 'Recibido confirmado por el solicitante'], function () use ($ctxS, $db, $r, $nombre): array {
            Writer::actualizar($ctxS, 'cmp_requisiciones', $r, ['estado' => 'entregada']);
            $rf = (string) $r['folio'];
            Notificador::rol($db, $rf, 'comprador', "Entrega confirmada · $rf",
                Plantillas::html('Entrega confirmada', '<p>' . Plantillas::esc($nombre) . " confirmó que recibió la compra de <b>$rf</b>.</p>", 'Abrir en la plataforma', Cfg::urlBase($db) . '/compras/requisicion/' . $rf),
                'estado_comprador');
            return ['ok' => true, 'folio' => $rf, 'estado' => 'entregada', 'mensaje' => 'Gracias, quedó registrada la recepción.'];
        });
    }

    /**
     * cmp_cambiar_estado (con sesión): cambia el estado y sella el comentario en el historial. Las reglas (transición legal, rol por estado,
     * requisitos de datos) las aplica el guard de cmp_requisiciones.
     */
    public static function cambiarEstado(Ctx $ctx, string $folio, string $a, ?string $comentario): void
    {
        $r = Writer::leer($ctx, 'cmp_requisiciones', ['folio' => $folio], true);
        if ($r === null) {
            throw ApiError::regla("Requisición $folio no encontrada.");
        }
        Sesion::con(['comentario' => $comentario ?? ''], static function () use ($ctx, $r, $a): void {
            Writer::actualizar($ctx, 'cmp_requisiciones', $r, ['estado' => $a]);
        });
    }
}
