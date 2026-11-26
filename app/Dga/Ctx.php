<?php
declare(strict_types=1);

namespace Dga;

/**
 * Contexto de una operación: quién actúa (equivale a auth.uid() + current_role() de Supabase), la conexión y la config.
 * Lo reciben los guards, las RPC y los servicios. `rol` es 'anon' cuando no hay sesión.
 */
final class Ctx
{
    public function __construct(
        public readonly Db $db,
        public readonly Config $cfg,
        public readonly ?string $actorId = null,
        public readonly ?string $actorNombre = null,
        public readonly string $rol = 'anon',
        public readonly ?string $participanteId = null,
        public readonly string $via = 'api',
        public readonly ?string $ip = null,
    ) {
    }

    public function esAnon(): bool
    {
        return $this->actorId === null;
    }

    public function tieneRol(string ...$roles): bool
    {
        return in_array($this->rol, $roles, true);
    }

    public function ahora(): \DateTimeImmutable
    {
        return Clock::ahora();
    }

    /** Contexto con otra etiqueta de actor (para RPC públicas: «Auditor externo», «Solicitante X»; equivale a set_config('app.actor')). */
    public function conEtiqueta(string $nombre): self
    {
        return new self($this->db, $this->cfg, $this->actorId, $nombre, $this->rol, $this->participanteId, $this->via, $this->ip);
    }

    public function conVia(string $via): self
    {
        return new self($this->db, $this->cfg, $this->actorId, $this->actorNombre, $this->rol, $this->participanteId, $via, $this->ip);
    }

    /** Actor del sistema (cron, CLI, migraciones): sin sesión de usuario. */
    public static function sistema(Db $db, Config $cfg, string $nombre = 'Sistema', string $via = 'cron'): self
    {
        return new self($db, $cfg, null, $nombre, 'sistema', null, $via);
    }
}
