<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Dga\Audit\Audit;
use Dga\Clock;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Support\Ids;
use Illuminate\Console\Command;

/**
 * Administración de cuentas (las da de alta Desarrollo; NO hay registro público ni recuperación por correo).
 * Cambiar contraseña, rol o desactivar invalida las sesiones abiertas (token_valido_desde). La contraseña (10 a 72 caracteres)
 * se da con --generar, --password-env=VAR, --password-stdin o, si no se indica nada y hay terminal, se pregunta (sin eco);
 * JAMÁS por argumento visible.
 */
class DgaUsuario extends Command
{
    private const ROLES = ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'talento', 'solicitante'];

    protected $signature = 'dga:usuario
        {accion? : crear | rol | password | desactivar | activar | ligar-participante | listar}
        {usuario? : nombre de usuario}
        {valor? : rol (acción rol) o id de participante, o - para quitar la ligadura (acción ligar-participante)}
        {--nombre= : nombre visible (crear)}
        {--rol= : rol de la cuenta (crear)}
        {--participante= : id del participante del directorio al que se liga (crear)}
        {--generar : genera una contraseña aleatoria y la muestra una sola vez}
        {--password-env= : lee la contraseña de esta variable de entorno}
        {--password-stdin : lee la contraseña de la entrada estándar}';

    protected $description = 'Administra las cuentas de la plataforma: crear, rol, password, desactivar, activar, ligar-participante, listar';

    private Db $db;

    private Ctx $ctx;

    public function handle(): int
    {
        $accion = (string) ($this->argument('accion') ?? '');
        if ($accion === '' || $accion === 'ayuda') {
            $this->line(
                "Uso:\n"
                . "  php artisan dga:usuario crear <usuario> --nombre=\"Nombre Apellido\" --rol=<rol> [--participante=ID] (--generar | --password-env=VAR | --password-stdin)\n"
                . "  php artisan dga:usuario rol <usuario> <rol>\n"
                . "  php artisan dga:usuario password <usuario> (--generar | --password-env=VAR | --password-stdin)\n"
                . "  php artisan dga:usuario desactivar <usuario>   |   activar <usuario>\n"
                . "  php artisan dga:usuario ligar-participante <usuario> <participante_id | ->\n"
                . "  php artisan dga:usuario listar\n"
                . 'Roles: ' . implode(', ', self::ROLES) . ". Contraseña de 10 a 72 caracteres (sin eco si se pregunta; nunca por argumento)."
            );
            return self::SUCCESS;
        }

        try {
            $this->db = Db::conectar();
            $this->ctx = Ctx::sistema($this->db, Config::actual(), 'CLI dga:usuario', 'cli');
            Audit::fijarActor($this->db, $this->ctx);
        } catch (\Throwable $e) {
            return $this->falla('No se pudo conectar: ' . $e->getMessage());
        }

        return match ($accion) {
            'crear' => $this->crear(),
            'rol' => $this->cambiarRol(),
            'password' => $this->cambiarPassword(),
            'desactivar', 'activar' => $this->activar($accion === 'activar'),
            'ligar-participante' => $this->ligar(),
            'listar' => $this->listar(),
            default => $this->falla("Subcomando desconocido: $accion (use: crear, rol, password, desactivar, activar, ligar-participante, listar)"),
        };
    }

    private function falla(string $mensaje): int
    {
        $this->getOutput()->getErrorStyle()->writeln($mensaje);
        return self::FAILURE;
    }

    private function usuario(): ?string
    {
        $u = strtolower(trim((string) ($this->argument('usuario') ?? '')));
        return preg_match('/^[a-z0-9._-]{3,64}$/', $u) === 1 ? $u : null;
    }

    private const MSG_USUARIO = 'Usuario inválido: use 3 a 64 caracteres entre letras minúsculas, números, punto, guion y guion bajo.';

    /** Devuelve la contraseña según la opción elegida, o un mensaje de error. @return array{0:?string,1:?string} [contraseña, error] */
    private function password(string $usuario): array
    {
        if ($this->option('generar')) {
            $alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
            $p = '';
            for ($i = 0; $i < 16; $i++) {
                $p .= $alfabeto[random_int(0, strlen($alfabeto) - 1)];
            }
            $this->line("Contraseña generada (anótela ahora, no se vuelve a mostrar): $p");
            return [$p, null];
        }
        $p = null;
        if (is_string($this->option('password-env')) && $this->option('password-env') !== '') {
            $v = getenv((string) $this->option('password-env'));
            $p = is_string($v) ? $v : null;
        } elseif ($this->option('password-stdin')) {
            $p = rtrim((string) fgets(STDIN), "\r\n");
        } elseif ($this->input->isInteractive()) {
            $p = (string) $this->secret('Contraseña (10 a 72 caracteres)');
            if ($p === '') {
                $p = null;   // sin terminal (cron, tubería) o campo vacío: se pide usar una de las opciones
            } elseif ($p !== (string) $this->secret('Repita la contraseña')) {
                return [null, 'Las contraseñas no coinciden.'];
            }
        }
        if ($p === null) {
            return [null, 'Indique la contraseña con --generar, --password-env=VAR o --password-stdin.'];
        }
        if (strlen($p) < 10 || strlen($p) > 72) {
            return [null, 'La contraseña debe tener entre 10 y 72 caracteres.'];
        }
        if (strtolower($p) === $usuario || preg_match('/^(.)\1+$/', $p)) {
            return [null, 'La contraseña es demasiado débil.'];
        }
        return [$p, null];
    }

    private function hash(string $p): string
    {
        return password_hash($p, PASSWORD_BCRYPT, ['cost' => max(4, min(15, (int) Config::actual()->get('auth.bcrypt_cost', 12)))]);
    }

    /** @return array<string,mixed>|null */
    private function buscar(string $usuario): ?array
    {
        return $this->db->uno('SELECT id, username, display_name, role, activo, participante_id FROM profiles WHERE username = ?', [$usuario]);
    }

    /** @param array<string,mixed> $fila @param array<string,mixed> $detalle */
    private function bitacora(string $accion, array $fila, array $detalle): void
    {
        Audit::escribir($this->ctx, 'profiles', (string) $fila['id'], $accion, null, ['username' => $fila['username']] + $detalle);
    }

    private function crear(): int
    {
        $u = $this->usuario();
        if ($u === null) {
            return $this->falla(self::MSG_USUARIO);
        }
        $nombre = is_string($this->option('nombre')) ? trim($this->option('nombre')) : '';
        $rol = is_string($this->option('rol')) ? $this->option('rol') : '';
        if ($nombre === '' || mb_strlen($nombre) > 255) {
            return $this->falla('Indique --nombre="Nombre visible".');
        }
        if (!in_array($rol, self::ROLES, true)) {
            return $this->falla('Rol inválido. Use: ' . implode(', ', self::ROLES));
        }
        $part = is_string($this->option('participante')) && $this->option('participante') !== '' ? $this->option('participante') : null;
        if ($this->db->valor('SELECT 1 FROM profiles WHERE username = ?', [$u]) !== null) {
            return $this->falla("Ya existe el usuario «{$u}».");
        }
        if ($part !== null && $this->db->valor('SELECT 1 FROM cmp_participantes WHERE id = ?', [$part]) === null) {
            return $this->falla("No existe el participante «{$part}» en el directorio.");
        }
        [$p, $error] = $this->password($u);
        if ($p === null) {
            return $this->falla((string) $error);
        }
        $id = Ids::uuid();
        $this->db->ejecutar(
            'INSERT INTO profiles (id, username, display_name, role, participante_id, activo, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)',
            [$id, $u, $nombre, $rol, $part, $this->hash($p), Clock::sql(), Clock::sql()]
        );
        $this->bitacora('USUARIO_CREADO', ['id' => $id, 'username' => $u], ['rol' => $rol, 'participante_id' => $part]);
        $this->line("Usuario «{$u}» creado con rol $rol (id $id).");
        return self::SUCCESS;
    }

    private function cambiarRol(): int
    {
        $u = $this->usuario();
        if ($u === null) {
            return $this->falla(self::MSG_USUARIO);
        }
        $rol = (string) ($this->argument('valor') ?? '');
        if (!in_array($rol, self::ROLES, true)) {
            return $this->falla('Rol inválido. Use: ' . implode(', ', self::ROLES));
        }
        $f = $this->buscar($u);
        if ($f === null) {
            return $this->falla("No existe el usuario «{$u}».");
        }
        $this->db->ejecutar('UPDATE profiles SET role = ?, token_valido_desde = ?, updated_at = ? WHERE id = ?', [$rol, Clock::sql(), Clock::sql(), $f['id']]);
        $this->bitacora('USUARIO_ROL', $f, ['rol_anterior' => $f['role'], 'rol_nuevo' => $rol]);
        $this->line("Rol de «{$u}»: {$f['role']} -> $rol. Sus sesiones abiertas se invalidaron.");
        return self::SUCCESS;
    }

    private function cambiarPassword(): int
    {
        $u = $this->usuario();
        if ($u === null) {
            return $this->falla(self::MSG_USUARIO);
        }
        $f = $this->buscar($u);
        if ($f === null) {
            return $this->falla("No existe el usuario «{$u}».");
        }
        [$p, $error] = $this->password($u);
        if ($p === null) {
            return $this->falla((string) $error);
        }
        $this->db->ejecutar('UPDATE profiles SET password_hash = ?, token_valido_desde = ?, updated_at = ? WHERE id = ?', [$this->hash($p), Clock::sql(), Clock::sql(), $f['id']]);
        $this->bitacora('USUARIO_PASSWORD', $f, []);
        $this->line("Contraseña de «{$u}» actualizada. Sus sesiones abiertas se invalidaron.");
        return self::SUCCESS;
    }

    private function activar(bool $activar): int
    {
        $u = $this->usuario();
        if ($u === null) {
            return $this->falla(self::MSG_USUARIO);
        }
        $f = $this->buscar($u);
        if ($f === null) {
            return $this->falla("No existe el usuario «{$u}».");
        }
        $this->db->ejecutar('UPDATE profiles SET activo = ?, token_valido_desde = ?, updated_at = ? WHERE id = ?', [$activar ? 1 : 0, Clock::sql(), Clock::sql(), $f['id']]);
        $this->bitacora($activar ? 'USUARIO_ACTIVADO' : 'USUARIO_DESACTIVADO', $f, []);
        $this->line("Usuario «{$u}» " . ($activar ? 'activado' : 'desactivado (no se borra: nada se borra)') . '.');
        if (!$activar) {
            $this->advertirEquiposPendientes($f);
        }
        return self::SUCCESS;
    }

    /**
     * Si la cuenta está ligada a una persona del Directorio con equipos a su nombre sin devolver (estado distinto de baja y disponible), IMPRIME una
     * advertencia: desactivar la cuenta no da de baja a la persona ni resuelve sus equipos. NO bloquea (la baja de la persona la bloquea el servidor
     * en el Directorio, y la cuenta puede tener que cerrarse de inmediato por seguridad).
     * @param array<string,mixed> $f fila de profiles
     */
    private function advertirEquiposPendientes(array $f): void
    {
        $pid = $f['participante_id'] ?? null;
        if ($pid === null || $pid === '') {
            return;
        }
        $equipos = $this->db->todos(
            "SELECT e.id, e.numero_serie, e.modelo, fa.nombre AS familia FROM inv_equipos e LEFT JOIN inv_familias fa ON fa.id = e.familia_id
              WHERE e.responsable_id = ? AND e.estado NOT IN ('baja', 'disponible') ORDER BY e.id",
            [$pid]
        );
        if ($equipos === []) {
            return;
        }
        $this->line('ADVERTENCIA: la persona ligada a esta cuenta (participante ' . $pid . ') tiene ' . count($equipos) . ' equipo(s) asignado(s) sin devolución ni cargo registrado:');
        foreach (array_slice($equipos, 0, 10) as $e) {
            $this->line('  - ' . trim(($e['familia'] ?? '') . ' ' . ($e['modelo'] ?? '')) . ' (serie ' . (($e['numero_serie'] ?? '') !== '' ? $e['numero_serie'] : 'sin serie') . ', id ' . $e['id'] . ')');
        }
        $this->line('  Desactivar la cuenta NO resuelve los equipos. Registra la devolución o el cargo por pérdida en la plataforma (Directorio > Baja de personal).');
    }

    private function ligar(): int
    {
        $u = $this->usuario();
        if ($u === null) {
            return $this->falla(self::MSG_USUARIO);
        }
        $part = (string) ($this->argument('valor') ?? '');
        $f = $this->buscar($u);
        if ($f === null) {
            return $this->falla("No existe el usuario «{$u}».");
        }
        if ($part === '') {
            return $this->falla('Indique el id del participante o - para quitar la ligadura.');
        }
        if ($part === '-') {
            $part = null;
        } elseif ($this->db->valor('SELECT 1 FROM cmp_participantes WHERE id = ?', [$part]) === null) {
            return $this->falla("No existe el participante «{$part}» en el directorio.");
        }
        $this->db->ejecutar('UPDATE profiles SET participante_id = ?, updated_at = ? WHERE id = ?', [$part, Clock::sql(), $f['id']]);
        $this->bitacora('USUARIO_LIGADO', $f, ['participante_anterior' => $f['participante_id'], 'participante_nuevo' => $part]);
        $this->line("«{$u}» " . ($part === null ? 'quedó sin participante ligado.' : "ligado al participante $part."));
        return self::SUCCESS;
    }

    private function listar(): int
    {
        foreach ($this->db->todos('SELECT username, display_name, role, activo, participante_id, ultimo_login_at FROM profiles ORDER BY username') as $r) {
            $this->line(sprintf('%-20s %-14s %-9s %-18s %s', $r['username'], $r['role'], $r['activo'] ? 'activo' : 'INACTIVO', $r['participante_id'] ?? '-', $r['display_name']));
        }
        return self::SUCCESS;
    }
}
