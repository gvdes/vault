<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Dga\Audit\IntentosBorrado;
use Dga\Config;
use Dga\Db;
use Dga\Log;
use Illuminate\Console\Command;

/**
 * Pasa a inv_bitacora (acción «intento_borrado» / «intento_modificar») y avisa a Dirección (cmp_notificaciones, tipo
 * «alerta_seguridad») los intentos que detectaron los triggers de la base de datos (inv_intentos_borrado_log, MyISAM).
 * Se programa cada 5 minutos en el scheduler (routes/console.php) o con un cron de hPanel.
 */
class DgaIntentosBorrado extends Command
{
    protected $signature = 'dga:intentos-borrado';

    protected $description = 'Procesa los intentos de borrado/modificación detectados por los triggers: bitácora + alerta a Dirección';

    public function handle(): int
    {
        try {
            $n = IntentosBorrado::procesarLog(Db::conectar(), Config::actual());
            $this->line("Intentos procesados: $n");
            return self::SUCCESS;
        } catch (\Throwable $e) {
            Log::error('dga:intentos-borrado: ' . $e->getMessage());
            $this->getOutput()->getErrorStyle()->writeln('Error: ' . $e->getMessage());
            return self::FAILURE;
        }
    }
}
