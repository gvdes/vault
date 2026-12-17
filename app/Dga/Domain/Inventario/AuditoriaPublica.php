<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Clock;
use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Rpc\Params;
use Dga\Writer;

/**
 * Conteo público de una auditoría por LIGA con token, sin login (015:105-290). El anónimo no lee tablas: solo estas tres funciones,
 * validadas por token y estado. Nunca devuelven costos ni la existencia esperada de los materiales (el conteo es «a ciegas»).
 * Las escrituras pasan por Writer (guards de inmutabilidad + bitácora). Etiqueta de actor en la bitácora: «Auditoría pública (liga)»
 * (en Postgres quedaba «Sistema»: mejora deliberada de trazabilidad).
 */
final class AuditoriaPublica
{
    private const ETIQUETA = 'Auditoría pública (liga)';

    /** Largo mínimo de un token válido (015: length(p_token) < 16 => liga no válida). */
    private const TOKEN_MIN = 16;

    // ------------------------------------------------------------------ obtener

    /** @return array<string,mixed>|null */
    public static function obtener(Ctx $ctx, Params $p): ?array
    {
        $token = $p->texto('p_token', false, null, 1000);
        if ($token === null || mb_strlen($token) < self::TOKEN_MIN) {
            return null;
        }
        $a = self::auditoriaPorToken($ctx, $token, false);
        if ($a === null) {
            return null;
        }
        // El lugar de la auditoría sale con su ruta completa del árbol («Sucursal › Piso 2 › Bodega»); para una ubicación raíz, solo su nombre.
        $suc = RutaUbicacion::de($ctx->db, (string) $a['ubicacion_id']);

        $filas = $ctx->db->todos(
            'SELECT i.id, i.tipo, i.equipo_id, i.material_id, i.encontrado, i.condicion, i.cantidad_contada, i.notas, i.foto_url,
                    i.reconteo, i.nota_reconteo,
                    e.modelo AS e_modelo, e.numero_serie AS e_serie, e.marca AS e_marca, e.usuario_asignado AS e_usuario, fe.nombre AS e_familia,
                    m.nombre AS m_nombre, m.marca AS m_marca, m.unidad_medida AS m_unidad, fm.nombre AS m_familia
               FROM inv_auditoria_items i
               LEFT JOIN inv_equipos e ON e.id = i.equipo_id
               LEFT JOIN inv_familias fe ON fe.id = e.familia_id
               LEFT JOIN inv_materiales m ON m.id = i.material_id
               LEFT JOIN inv_familias fm ON fm.id = m.familia_id
              WHERE i.auditoria_id = ?
              ORDER BY i.tipo, LOWER(COALESCE(e.modelo, m.nombre, \'\')), i.id COLLATE utf8mb4_bin',
            [$a['id']]
        );
        $items = [];
        foreach ($filas as $i) {
            $esEquipo = $i['tipo'] === 'equipo';
            $items[] = [
                'id' => $i['id'],
                'tipo' => $i['tipo'],
                'equipo_id' => $i['equipo_id'],
                'material_id' => $i['material_id'],
                'nombre' => $esEquipo ? ($i['e_modelo'] ?? $i['e_serie'] ?? 'Equipo') : $i['m_nombre'],
                'marca' => $esEquipo ? $i['e_marca'] : $i['m_marca'],
                'familia' => $esEquipo ? $i['e_familia'] : $i['m_familia'],
                'numero_serie' => $i['e_serie'],
                'usuario' => $i['e_usuario'],
                'unidad' => $i['m_unidad'],
                'encontrado' => $i['encontrado'] === null ? null : ((int) $i['encontrado'] === 1),
                'condicion' => $i['condicion'],
                'cantidad_contada' => $i['cantidad_contada'] === null ? null : (float) $i['cantidad_contada'],
                'notas' => $i['notas'],
                'tiene_foto' => $i['foto_url'] !== null && $i['foto_url'] !== '',
                'reconteo' => (int) $i['reconteo'] === 1,
                'nota_reconteo' => $i['nota_reconteo'],
            ];
        }
        return [
            'id' => $a['id'],
            'estado' => $a['estado'] === 'en_proceso' ? 'en_conteo' : $a['estado'],
            'sucursal' => $suc ?? $a['ubicacion_id'],
            'tipo' => $a['tipo'],
            'modalidad' => $a['modalidad'],
            'alcance' => $a['alcance'],
            'auditor_nombre' => $a['auditor_nombre'],
            'fecha_programada' => $a['fecha_programada'],
            'items' => $items,
        ];
    }

    // ------------------------------------------------------------------ marcar

    public static function marcar(Ctx $ctx, Params $p): mixed
    {
        $ctx = $ctx->conEtiqueta(self::ETIQUETA);
        $a = self::exigirEnConteo($ctx, $p->texto('p_token', false, null, 1000));
        $itemId = $p->texto('p_item_id', false, null, 255);
        $encontrado = $p->booleano('p_encontrado');
        $condicion = $p->texto('p_condicion', false, null, 255);
        $cantidad = $p->numero('p_cantidad_contada');
        $notas = $p->texto('p_notas', false, null, 10000000);
        $foto = $p->texto('p_foto_url', false, null, 10000000);
        $contadoPor = $p->texto('p_contado_por', false, null, 10000);

        // Solo ítems de la auditoría dueña del token.
        $it = $itemId === null ? null : Writer::leer($ctx, 'inv_auditoria_items', ['id' => $itemId], true);
        if ($it === null || $it['auditoria_id'] !== $a['id']) {
            throw ApiError::regla('El artículo no pertenece a esta auditoría.');
        }

        $nota = self::nullSiVacio($notas);
        if ($nota !== null && mb_strlen($nota) > 1000) {
            throw ApiError::regla('La nota es demasiado larga (máximo 1000 caracteres).');
        }
        if ($foto !== null && mb_strlen($foto) > 600000) {
            throw ApiError::regla('La foto es demasiado grande.');
        }
        $quien = self::nullSiVacio($contadoPor) ?? ($a['auditor_nombre'] !== null ? (string) $a['auditor_nombre'] : null);
        if ($quien !== null && mb_strlen($quien) > 120) {
            $quien = mb_substr($quien, 0, 120);
        }

        // foto_url: null = sin cambio; '' = quitar; otro valor = reemplazar.
        $fotoNueva = $foto === null ? $it['foto_url'] : ($foto === '' ? null : $foto);
        $comun = ['notas' => $nota, 'foto_url' => $fotoNueva, 'reconteo' => false, 'verificado_por' => $quien, 'fecha_verificado' => Clock::iso()];

        if ($it['tipo'] === 'equipo') {
            if ($encontrado === null) {
                throw ApiError::regla('Indica si el equipo fue encontrado.');
            }
            if ($encontrado) {
                $cond = $condicion ?? 'bien';
                if (!in_array($cond, ['bien', 'danado'], true)) {
                    throw ApiError::regla('Condición no válida.');
                }
            } else {
                $cond = 'perdido';
            }
            Writer::actualizar($ctx, 'inv_auditoria_items', $it, ['encontrado' => $encontrado, 'condicion' => $cond] + $comun);
        } else {
            if ($cantidad === null || $cantidad < 0) {
                throw ApiError::regla('Escribe una cantidad contada válida.');
            }
            Writer::actualizar($ctx, 'inv_auditoria_items', $it, ['cantidad_contada' => $cantidad] + $comun);
        }
        return null;
    }

    // ------------------------------------------------------------------ enviar

    public static function enviar(Ctx $ctx, Params $p): mixed
    {
        $ctx = $ctx->conEtiqueta(self::ETIQUETA);
        $a = self::exigirEnConteo($ctx, $p->texto('p_token', false, null, 1000));
        $faltan = (int) $ctx->db->valor(
            "SELECT COUNT(*) FROM inv_auditoria_items i
              WHERE i.auditoria_id = ?
                AND (i.reconteo = 1 OR (i.tipo = 'equipo' AND i.encontrado IS NULL) OR (i.tipo = 'material' AND i.cantidad_contada IS NULL))",
            [$a['id']]
        );
        if ($faltan > 0) {
            throw ApiError::regla("Aún faltan {$faltan} artículo(s) por contar.");
        }
        Writer::actualizar($ctx, 'inv_auditorias', $a, ['estado' => 'por_verificar', 'fecha_envio' => Clock::iso()]);
        return null;
    }

    // ------------------------------------------------------------------ utilidades

    /** Valida la liga y que la auditoría siga en conteo; devuelve la fila (bloqueada). @return array<string,mixed> */
    private static function exigirEnConteo(Ctx $ctx, ?string $token): array
    {
        if ($token === null || mb_strlen($token) < self::TOKEN_MIN) {
            throw ApiError::regla('Liga de auditoría no válida.');
        }
        $a = self::auditoriaPorToken($ctx, $token, true);
        if ($a === null) {
            throw ApiError::regla('Liga de auditoría no válida.');
        }
        if (!in_array($a['estado'], ['en_conteo', 'en_proceso'], true)) {
            throw ApiError::regla('Esta auditoría ya no está en conteo.');
        }
        return $a;
    }

    /** @return array<string,mixed>|null fila en representación de API */
    private static function auditoriaPorToken(Ctx $ctx, string $token, bool $bloquear): ?array
    {
        // El token se compara exacto (columna utf8mb4_bin).
        $id = $ctx->db->valor('SELECT id FROM inv_auditorias WHERE token = ?', [$token]);
        if (!is_string($id)) {
            return null;
        }
        return Writer::leer($ctx, 'inv_auditorias', ['id' => $id], $bloquear);
    }

    /** nullif(btrim(coalesce(x, '')), ''): btrim de Postgres quita solo espacios. */
    private static function nullSiVacio(?string $s): ?string
    {
        $t = trim($s ?? '', ' ');
        return $t === '' ? null : $t;
    }
}
