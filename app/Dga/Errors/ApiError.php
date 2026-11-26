<?php
declare(strict_types=1);

namespace Dga\Errors;

/**
 * Error de negocio/validación que se devuelve al cliente con el formato {message, code, details, hint}.
 * Los mensajes son los textos en español que el front muestra tal cual (mismos que los `raise exception` de Postgres).
 */
class ApiError extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        string $message,
        public readonly string $codigo = '',
        public readonly ?string $detalles = null,
        public readonly ?string $pista = null,
    ) {
        parent::__construct($message);
    }

    /** @return array{message:string,code:string,details:?string,hint:?string} */
    public function aArreglo(): array
    {
        return ['message' => $this->getMessage(), 'code' => $this->codigo, 'details' => $this->detalles, 'hint' => $this->pista];
    }

    public static function pedidoInvalido(string $m, string $codigo = '22023', ?string $d = null): self
    {
        return new self(400, $m, $codigo, $d);
    }

    public static function noAutenticado(string $m = 'No autenticado: inicie sesión.', string $codigo = 'PGRST301'): self
    {
        return new self(401, $m, $codigo);
    }

    /** 42501 = insufficient_privilege (mismo código que usa Postgres). */
    public static function prohibido(string $m = 'No tiene permiso para esta operación.', ?string $d = null): self
    {
        return new self(403, $m, '42501', $d);
    }

    public static function noEncontrado(string $m = 'No encontrado.', string $codigo = 'PGRST205'): self
    {
        return new self(404, $m, $codigo);
    }

    public static function conflicto(string $m, string $codigo = '23505', ?string $d = null): self
    {
        return new self(409, $m, $codigo, $d);
    }

    /** Regla de negocio violada (equivale a `raise exception` de plpgsql: P0001). */
    public static function regla(string $m, ?string $d = null): self
    {
        return new self(400, $m, 'P0001', $d);
    }
}
