<?php
declare(strict_types=1);

namespace Dga\Support;

use Dga\Config;
use Dga\Log;
use Dga\Schema\Schema;
use Illuminate\Support\Facades\DB;

/**
 * Ejecuta los archivos SQL de database/sql/ desde las migraciones de Laravel (una clase por archivo). Conserva la semántica del
 * runner original (bin/migrate.php del backend PHP):
 *  - cada archivo se parte con SqlSplitter (soporta DELIMITER) y se ejecuta sentencia por sentencia con el PDO de la conexión;
 *  - los archivos *_triggers.sql son OPCIONALES: si el usuario de BD no puede crear triggers (error 1419/1227 en hosting compartido)
 *    se avisa, NO se falla y se continúa (la API sigue siendo la barrera principal). Se instalan después con `php artisan dga:triggers`;
 *  - con `migrate --pretend` no se ejecuta nada: solo se registran las sentencias.
 * Nada se revierte: las migraciones no tienen reversa («nada se borra»).
 */
final class MigracionSql
{
    public static function directorio(): string
    {
        return database_path('sql');
    }

    /** Aplica un archivo SQL completo (esquema, semillas...). @throws \RuntimeException si una sentencia falla */
    public static function aplicar(string $archivo): void
    {
        $sentencias = self::sentencias($archivo);
        if (DB::connection()->pretending()) {
            foreach ($sentencias as $s) {
                DB::connection()->unprepared($s);   // en modo pretend solo se registra
            }
            return;
        }
        self::ejecutar($archivo, $sentencias, true);
    }

    /**
     * Aplica un archivo de triggers si el servidor lo permite; si no, avisa y sigue. Devuelve true si se instalaron.
     * Respeta dga.triggers.instalar (DGA_TRIGGERS_INSTALAR=false los omite a propósito).
     */
    public static function aplicarTriggers(string $archivo): bool
    {
        if (DB::connection()->pretending()) {
            self::aplicar($archivo);
            return false;
        }
        if (!(bool) config('dga.triggers.instalar', true)) {
            self::avisar("  omitida  $archivo (DGA_TRIGGERS_INSTALAR=false). Instálela después con: php artisan dga:triggers");
            return false;
        }
        $motivo = null;
        if (!self::puedeTriggers($motivo)) {
            self::avisar(
                "AVISO: este servidor/usuario NO permite crear triggers ($motivo).\n"
                . '       Se omiten los triggers ('. $archivo . ') y se continúa: la API sigue siendo la barrera principal (nada se borra ni se modifica desde la API).'
                . "\n       Para instalarlos después: pida a Hostinger/DBA activar log_bin_trust_function_creators=1 o conceder TRIGGER/SUPER, y corra: php artisan dga:triggers"
            );
            return false;
        }
        self::ejecutar($archivo, self::sentencias($archivo), true);
        return true;
    }

    /** ¿Se pueden crear triggers con este usuario/servidor? Prueba real con una tabla temporal. */
    public static function puedeTriggers(?string &$motivo = null): bool
    {
        // Gancho SOLO para pruebas: simula el error 1419 de hosting compartido (el servidor de pruebas tiene SUPER y no puede reproducirlo).
        if (getenv('DGA_TEST_SIN_TRIGGERS') === '1') {
            $motivo = 'SIMULADO (DGA_TEST_SIN_TRIGGERS=1): SQLSTATE[HY000]: General error: 1419 You do not have the SUPER privilege and binary logging is enabled';
            return false;
        }
        $pdo = DB::connection()->getPdo();
        try {
            $pdo->exec('DROP TABLE IF EXISTS `_dga_probe_trg`');
            $pdo->exec('CREATE TABLE `_dga_probe_trg` (`id` INT NOT NULL) ENGINE=InnoDB');
            $pdo->exec('DROP TRIGGER IF EXISTS `_dga_probe_trg_bi`');
            $pdo->exec('CREATE TRIGGER `_dga_probe_trg_bi` BEFORE INSERT ON `_dga_probe_trg` FOR EACH ROW SET NEW.`id` = NEW.`id`');
            $pdo->exec('DROP TRIGGER `_dga_probe_trg_bi`');
            $pdo->exec('DROP TABLE `_dga_probe_trg`');
            return true;
        } catch (\PDOException $e) {
            $motivo = $e->getMessage();
            try {
                $pdo->exec('DROP TABLE IF EXISTS `_dga_probe_trg`');
            } catch (\Throwable) {
                // nada que limpiar
            }
            return false;
        }
    }

    /** Archivos de triggers (database/sql/m*_triggers.sql), en orden. @return list<string> nombres de archivo */
    public static function archivosTriggers(): array
    {
        $r = array_map('basename', glob(self::directorio() . '/m*_triggers.sql') ?: []);
        sort($r, SORT_STRING);
        return $r;
    }

    /** Nombres de los triggers que crea un archivo. @return list<string> */
    public static function triggersDe(string $archivo): array
    {
        preg_match_all('/CREATE\s+TRIGGER\s+`([A-Za-z0-9_]+)`/i', (string) file_get_contents(self::directorio() . '/' . $archivo), $m);
        return $m[1];
    }

    /** Ejecuta un archivo de triggers sin sondear antes (lo usa dga:triggers, que ya sondeó). */
    public static function instalarTriggers(string $archivo): int
    {
        $sentencias = self::sentencias($archivo);
        self::ejecutar($archivo, $sentencias, true);
        return count($sentencias);
    }

    /** @return list<string> */
    private static function sentencias(string $archivo): array
    {
        $ruta = self::directorio() . '/' . $archivo;
        if (!is_file($ruta)) {
            throw new \RuntimeException("No existe el archivo SQL de la migración: database/sql/$archivo");
        }
        return SqlSplitter::partir((string) file_get_contents($ruta));
    }

    /** @param list<string> $sentencias */
    private static function ejecutar(string $archivo, array $sentencias, bool $esTriggersAviso): void
    {
        $pdo = DB::connection()->getPdo();
        $k = 0;
        try {
            foreach ($sentencias as $s) {
                $k++;
                $pdo->exec($s);
            }
        } catch (\Throwable $e) {
            $trozo = substr((string) preg_replace('/\s+/', ' ', $sentencias[$k - 1] ?? ''), 0, 200);
            $extra = ($esTriggersAviso && str_ends_with($archivo, '_triggers.sql')) ? ' (si el error es 1419/1227, el servidor no permite triggers: use DGA_TRIGGERS_INSTALAR=false)' : '';
            Log::error("Migración $archivo falló en la sentencia $k de " . count($sentencias), ['error' => $e->getMessage()]);
            throw new \RuntimeException("ERROR en $archivo, sentencia $k de " . count($sentencias) . ': ' . $e->getMessage() . " | $trozo$extra", 0, $e);
        }
        Schema::invalidar(Config::actual());   // el esquema en caché ya no vale
        Schema::olvidar();
    }

    public static function avisar(string $mensaje): void
    {
        Log::aviso(trim($mensaje));
        fwrite(STDOUT, "\n" . $mensaje . "\n");
    }

    /** Las migraciones no se revierten: nada se borra. */
    public static function sinReversa(): never
    {
        throw new \RuntimeException('Las migraciones de esta plataforma no se revierten: nada se borra. Para cambiar el esquema cree una migración nueva.');
    }
}
