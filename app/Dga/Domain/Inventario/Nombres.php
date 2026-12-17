<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

/** Comparación de nombres de personas y lugares sin distinguir mayúsculas, acentos ni espacios sobrantes. */
final class Nombres
{
    /** «  Bodega   Ñandú » -> «bodega nandu». */
    public static function clave(?string $nombre): string
    {
        $n = mb_strtolower(trim((string) $nombre), 'UTF-8');
        $n = strtr($n, [
            'á' => 'a', 'à' => 'a', 'ä' => 'a', 'â' => 'a', 'ã' => 'a', 'å' => 'a',
            'é' => 'e', 'è' => 'e', 'ë' => 'e', 'ê' => 'e',
            'í' => 'i', 'ì' => 'i', 'ï' => 'i', 'î' => 'i',
            'ó' => 'o', 'ò' => 'o', 'ö' => 'o', 'ô' => 'o', 'õ' => 'o',
            'ú' => 'u', 'ù' => 'u', 'ü' => 'u', 'û' => 'u',
            'ñ' => 'n', 'ç' => 'c',
        ]);
        return (string) preg_replace('/\s+/u', ' ', $n);
    }
}
