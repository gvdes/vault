<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Db;

/** Lectura de cmp_config (equivale a cmp_cfg_num, cmp_cfg_texto, cmp_cfg_lista y cmp_url_base). */
final class Cfg
{
    /** Valor JSON decodificado de la clave; null si no existe o es JSON null. */
    public static function valor(Db $db, string $clave): mixed
    {
        $v = $db->valor('SELECT valor FROM cmp_config WHERE clave = ?', [$clave]);
        return $v === null ? null : json_decode((string) $v, true);
    }

    /** cmp_cfg_num: el valor como número; $def si falta o no es numérico. */
    public static function num(Db $db, string $clave, float $def): float
    {
        $t = self::numTexto($db, $clave, null);
        return $t === null ? $def : (float) $t;
    }

    /** El valor numérico como texto decimal exacto (para CAST(? AS DECIMAL) en SQL); $def si falta. */
    public static function numTexto(Db $db, string $clave, ?string $def): ?string
    {
        $raw = $db->valor('SELECT valor FROM cmp_config WHERE clave = ?', [$clave]);
        if ($raw === null) {
            return $def;
        }
        $t = trim((string) $raw);
        if (strlen($t) >= 2 && $t[0] === '"' && substr($t, -1) === '"') {
            $t = trim(substr($t, 1, -1));
        }
        return preg_match('/^-?\d+(\.\d+)?$/', $t) === 1 ? $t : $def;
    }

    /** cmp_cfg_texto. */
    public static function texto(Db $db, string $clave, string $def): string
    {
        $v = self::valor($db, $clave);
        if ($v === null) {
            return $def;
        }
        return is_scalar($v) ? (string) $v : (string) json_encode($v, JSON_UNESCAPED_UNICODE);
    }

    /** cmp_cfg_lista: arreglo JSON; [] si falta o no es arreglo. @return list<mixed> */
    public static function lista(Db $db, string $clave): array
    {
        $v = self::valor($db, $clave);
        return is_array($v) && array_is_list($v) ? $v : [];
    }

    /** cmp_url_base: URL pública sin diagonales finales ('' si no está configurada). */
    public static function urlBase(Db $db): string
    {
        return (string) preg_replace('#/+$#', '', self::texto($db, 'url_base', ''));
    }
}
