<?php
declare(strict_types=1);

namespace Dga\Schema;

/** Metadatos de una columna (de information_schema). `tipo` es la clase de conversión a JSON/SQL. */
final class Col
{
    /**
     * @param string $tipo  string|int|decimal|float|bool|json|datetime|date|time
     */
    public function __construct(
        public readonly string $nombre,
        public readonly string $tipo,
        public readonly bool $nulo,
        public readonly bool $tieneDefault,
        public readonly bool $auto,
        public readonly bool $generada,
        public readonly ?int $largo,
        public readonly bool $jsonObjeto = false,
        public readonly ?string $tipoSql = null,
    ) {
    }

    /** @return array<string,mixed> */
    public function aArreglo(): array
    {
        return get_object_vars($this);
    }

    /** @param array<string,mixed> $a */
    public static function desdeArreglo(array $a): self
    {
        return new self($a['nombre'], $a['tipo'], $a['nulo'], $a['tieneDefault'], $a['auto'], $a['generada'], $a['largo'], $a['jsonObjeto'], $a['tipoSql'] ?? null);
    }
}
