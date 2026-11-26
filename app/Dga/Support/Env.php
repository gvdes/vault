<?php
declare(strict_types=1);

namespace Dga\Support;

/** Utilidades para leer ajustes de .env (listas, pares de tasa) y mezclar configuraciones. Sin dependencias de Laravel. */
final class Env
{
    /** «a, b ,c» -> ['a','b','c'] (vacío -> []). @return list<string> */
    public static function lista(mixed $v): array
    {
        if (is_array($v)) {
            return array_values($v);
        }
        $v = trim((string) $v);
        return $v === '' ? [] : array_values(array_filter(array_map('trim', explode(',', $v)), static fn ($s) => $s !== ''));
    }

    /** «300,60» -> [300, 60] (máximo de llamadas, ventana en segundos); vacío o inválido -> null. @return array{0:int,1:int}|null */
    public static function par(mixed $v): ?array
    {
        $p = self::lista($v);
        return count($p) === 2 && ctype_digit($p[0]) && ctype_digit($p[1]) && (int) $p[0] > 0 && (int) $p[1] > 0 ? [(int) $p[0], (int) $p[1]] : null;
    }

    /** «nombre=30/600,otro=60/600» -> ['nombre'=>[30,600], 'otro'=>[60,600]]; vacío -> null. @return array<string,array{0:int,1:int}>|null */
    public static function pares(mixed $v): ?array
    {
        $r = [];
        foreach (self::lista($v) as $item) {
            [$nombre, $regla] = array_pad(explode('=', $item, 2), 2, '');
            $par = self::par(str_replace('/', ',', $regla));
            if ($nombre !== '' && $par !== null) {
                $r[$nombre] = $par;
            }
        }
        return $r === [] ? null : $r;
    }

    /** Quita las claves con valor null (para que Config::get use su valor por omisión). @param array<string,mixed> $a @return array<string,mixed> */
    public static function sinNulos(array $a): array
    {
        return array_filter($a, static fn ($v) => $v !== null);
    }

    /**
     * Mezcla profunda: los arreglos asociativos se combinan clave a clave; todo lo demás (escalares y listas) reemplaza.
     * @param array<string,mixed> $base
     * @param array<string,mixed> $extra
     * @return array<string,mixed>
     */
    public static function mezclar(array $base, array $extra): array
    {
        foreach ($extra as $k => $v) {
            if (is_array($v) && isset($base[$k]) && is_array($base[$k]) && !array_is_list($v) && !array_is_list($base[$k])) {
                $base[$k] = self::mezclar($base[$k], $v);
            } else {
                $base[$k] = $v;
            }
        }
        return $base;
    }
}
