<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Dga\Support\MigracionSql;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Instala (o reinstala) los triggers de defensa en profundidad de la base (m004 + m201 + m203: 50 en total). Es idempotente: cada archivo
 * usa DROP TRIGGER IF EXISTS + CREATE. Sirve cuando `migrate` los omitió porque el hosting no permitía triggers.
 */
class DgaTriggers extends Command
{
    protected $signature = 'dga:triggers {--estado : Solo muestra cuáles triggers existen y cuáles faltan (no cambia nada)}';

    protected $description = 'Instala o reinstala los triggers opcionales de la base (nada se borra / tablas append-only / reglas de Compras)';

    public function handle(): int
    {
        $archivos = MigracionSql::archivosTriggers();
        if ($archivos === []) {
            $this->getOutput()->getErrorStyle()->writeln('No hay archivos de triggers en database/sql.');
            return self::FAILURE;
        }
        if ($this->option('estado')) {
            return $this->estado($archivos);
        }

        $motivo = null;
        if (!MigracionSql::puedeTriggers($motivo)) {
            $err = $this->getOutput()->getErrorStyle();
            $err->writeln("Este servidor/usuario NO permite crear triggers ($motivo).");
            $err->writeln('Pida a Hostinger/DBA activar log_bin_trust_function_creators=1 o conceder TRIGGER/SUPER, y vuelva a correr: php artisan dga:triggers');
            $err->writeln('Mientras tanto la API sigue siendo la barrera principal (nada se borra ni se modifica desde la API).');
            return self::FAILURE;
        }
        foreach ($archivos as $archivo) {
            $t0 = microtime(true);
            try {
                $n = MigracionSql::instalarTriggers($archivo);
            } catch (\Throwable $e) {
                $this->getOutput()->getErrorStyle()->writeln($e->getMessage());
                return self::FAILURE;
            }
            $this->line(sprintf('  instalada %s (%d sentencias, %d ms)', $archivo, $n, (int) round((microtime(true) - $t0) * 1000)));
        }
        return $this->estado($archivos, true);
    }

    /** @param list<string> $archivos */
    private function estado(array $archivos, bool $trasInstalar = false): int
    {
        $presentes = array_column(DB::select('SELECT TRIGGER_NAME AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()'), 'n');
        $presentes = array_flip(array_map('strval', $presentes));
        $esperados = 0;
        $faltan = 0;
        foreach ($archivos as $archivo) {
            $nombres = MigracionSql::triggersDe($archivo);
            $faltantes = array_values(array_filter($nombres, static fn ($n) => !isset($presentes[$n])));
            $esperados += count($nombres);
            $faltan += count($faltantes);
            $this->line(sprintf('%-32s %2d de %2d instalados%s', $archivo, count($nombres) - count($faltantes), count($nombres), $faltantes ? '   FALTAN: ' . implode(', ', $faltantes) : ''));
        }
        $this->line(sprintf('Triggers instalados: %d de %d.', $esperados - $faltan, $esperados));
        if ($faltan > 0 && !$trasInstalar) {
            $this->line('Para instalar los que faltan: php artisan dga:triggers');
        }
        return $faltan > 0 && $trasInstalar ? self::FAILURE : self::SUCCESS;
    }
}
