<?php
declare(strict_types=1);

namespace Dga\Schema;

/** Una tabla del esquema: columnas (en orden), clave primaria y columnas ocultas para la API. */
final class Tabla
{
    /**
     * @param array<string,Col> $columnas
     * @param list<string> $pk
     * @param list<string> $ocultas columnas que la API nunca expone (p. ej. password_hash)
     */
    public function __construct(
        public readonly string $nombre,
        public readonly array $columnas,
        public readonly array $pk,
        public array $ocultas = [],
    ) {
    }

    public function col(string $n): ?Col
    {
        return $this->columnas[$n] ?? null;
    }

    public function esOculta(string $n): bool
    {
        return in_array($n, $this->ocultas, true);
    }

    /** Columnas visibles para la API (excluye ocultas y generadas de apoyo). @return list<string> */
    public function visibles(): array
    {
        $r = [];
        foreach ($this->columnas as $n => $c) {
            if (!$this->esOculta($n) && !$c->generada) {
                $r[] = $n;
            }
        }
        return $r;
    }
}
