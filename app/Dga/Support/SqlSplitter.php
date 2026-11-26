<?php
declare(strict_types=1);

namespace Dga\Support;

/**
 * Parte un archivo .sql en sentencias, al estilo del cliente mysql: respeta cadenas ('...', "...", `...`), comentarios
 * de línea (-- y #) y de bloque, y la directiva `DELIMITER xx` (necesaria para CREATE TRIGGER ... BEGIN ... END).
 */
final class SqlSplitter
{
    /** @return list<string> */
    public static function partir(string $sql): array
    {
        $sentencias = [];
        $delim = ';';
        $buf = '';
        $n = strlen($sql);
        $i = 0;
        $inicioLinea = true;
        while ($i < $n) {
            $c = $sql[$i];
            // Directiva DELIMITER al inicio de línea (solo si no hay sentencia a medias)
            if ($inicioLinea && trim($buf) === '' && preg_match('/\GDELIMITER[ \t]+(\S+)[ \t]*(\r?\n|$)/Ai', $sql, $m, 0, $i)) {
                $delim = $m[1];
                $i += strlen($m[0]);
                $buf = '';
                continue;
            }
            $inicioLinea = false;
            if ($c === "\n") {
                $inicioLinea = true;
            }
            // comentarios
            if (($c === '-' && substr($sql, $i, 3) === '-- ') || $c === '#' || ($c === '-' && substr($sql, $i, 3) === "--\n")) {
                $fin = strpos($sql, "\n", $i);
                $fin = $fin === false ? $n : $fin;
                $i = $fin;   // el salto de línea se procesa en la siguiente vuelta
                continue;
            }
            if ($c === '/' && ($sql[$i + 1] ?? '') === '*') {
                $fin = strpos($sql, '*/', $i + 2);
                $i = $fin === false ? $n : $fin + 2;
                continue;
            }
            // cadenas
            if ($c === "'" || $c === '"' || $c === '`') {
                $j = $i + 1;
                while ($j < $n) {
                    if ($sql[$j] === '\\' && $c !== '`') {
                        $j += 2;
                        continue;
                    }
                    if ($sql[$j] === $c) {
                        if (($sql[$j + 1] ?? '') === $c) {
                            $j += 2;
                            continue;
                        }
                        break;
                    }
                    $j++;
                }
                $buf .= substr($sql, $i, $j - $i + 1);
                $i = $j + 1;
                continue;
            }
            // delimitador
            if (substr($sql, $i, strlen($delim)) === $delim) {
                $t = trim($buf);
                if ($t !== '') {
                    $sentencias[] = $t;
                }
                $buf = '';
                $i += strlen($delim);
                continue;
            }
            $buf .= $c;
            $i++;
        }
        $t = trim($buf);
        if ($t !== '') {
            $sentencias[] = $t;
        }
        return $sentencias;
    }
}
