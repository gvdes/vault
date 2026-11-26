<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Dga\Audit\Audit;
use Dga\Audit\IntentosBorrado;
use Dga\Clock;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Domain\Compras\Correo\Emisor;
use Dga\Log;
use Illuminate\Console\Command;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Emisor de correos de Compras (cola cmp_notificaciones -> correo de Laravel/SMTP). Reemplaza a bin/cron-enviar-correos.php.
 * Lo corre el scheduler CADA MINUTO (routes/console.php, withoutOverlapping): un único cron del servidor basta.
 *
 * ── hPanel (Hostinger) -> Avanzado -> Trabajos Cron (sustituya USUARIO por su usuario de hosting) ─────────────────────
 *   Cada minuto  (* * * * *):
 *       cd /home/USUARIO/dga-backend && /usr/bin/php artisan schedule:run >> /dev/null 2>&1
 *   (el scheduler corre este comando con --con-intentos-borrado cada minuto). Si el `php` por omisión no es 8.3 use la ruta de
 *   su versión, p. ej. /opt/alt/php83/usr/bin/php.
 *
 * ── Uso manual (SSH) ─────────────────────────────────────────────────────────────────────────────────────────────────
 *   php artisan dga:enviar-correos --dry-run          muestra qué enviaría y qué bloquearía; no envía ni modifica nada
 *   php artisan dga:enviar-correos --solo-id=<id>     procesa solo ese correo (ignora el retroceso entre reintentos)
 *   php artisan dga:enviar-correos -v                 imprime también las corridas sin trabajo
 *   Opciones: --limite=N (tamaño de lote, máx. 25)  --con-intentos-borrado
 *   Solo para pruebas: --sin-bloqueo (no usa GET_LOCK) y --ahora=ISO (reloj fijo; exige test.permitir_reloj).
 *
 * ── Salida y código de salida ────────────────────────────────────────────────────────────────────────────────────────
 *   Sin trabajo no imprime nada (así hPanel no manda un correo por minuto). Con trabajo: una línea por correo (destinatario
 *   enmascarado, sin cuerpos ni ligas) y un RESUMEN.
 *   0 = corrida normal (aunque algunos correos hayan quedado en error: eso es dato, no fallo) · 1 = error inesperado
 *   (BD, excepción, opción desconocida) · 2 = SMTP no disponible o mal configurado (el lote se libera sin gastar intentos).
 */
class DgaEnviarCorreos extends Command
{
    protected $signature = 'dga:enviar-correos
        {--dry-run : Muestra qué enviaría y qué bloquearía; no envía ni modifica nada}
        {--solo-id= : Procesa solo ese correo (ignora el retroceso entre reintentos)}
        {--limite= : Tamaño de lote (máx. 25)}
        {--con-intentos-borrado : Antes de enviar, pasa a bitácora y avisa a Dirección los intentos de borrado detectados por la base (igual que dga:intentos-borrado)}
        {--sin-bloqueo : SOLO PRUEBAS: no usa GET_LOCK (el reclamo atómico evita duplicados de todos modos)}
        {--ahora= : SOLO PRUEBAS: reloj fijo ISO-8601 (exige test.permitir_reloj)}';

    protected $description = 'Envía los correos pendientes de Compras (cola cmp_notificaciones) con el correo de Laravel. Lo corre el scheduler cada minuto';

    public function handle(): int
    {
        try {
            $cfg = Config::actual();
            $ahora = (string) ($this->option('ahora') ?? '');
            if ($ahora !== '') {
                if ($cfg->get('test.permitir_reloj') !== true) {
                    fwrite(STDERR, "--ahora solo se permite con test.permitir_reloj = true (entorno de pruebas).\n");
                    return self::FAILURE;
                }
                Clock::fijar(new \DateTimeImmutable($ahora));
            }
            set_time_limit(0);
            $db = Db::conectar();
            Audit::fijarActor($db, Ctx::sistema($db, $cfg, 'Cron correos'));
            $dry = (bool) $this->option('dry-run');

            if ($this->option('con-intentos-borrado') && !$dry) {
                try {
                    $n = IntentosBorrado::procesarLog($db, $cfg);   // mismo núcleo que dga:intentos-borrado
                    if ($n > 0) {
                        $this->salida("Intentos de borrado procesados: $n");
                    }
                } catch (\Throwable $e) {
                    // un fallo aquí no debe impedir el envío de los correos ya encolados
                    Log::error('dga:enviar-correos: intentos de borrado: ' . $e->getMessage());
                    fwrite(STDERR, 'Aviso: no se pudieron procesar los intentos de borrado: ' . $e->getMessage() . "\n");
                }
            }

            $solo = $this->option('solo-id');
            $limite = $this->option('limite');
            $emisor = new Emisor($db, $cfg, fn (string $linea) => $this->salida($linea));
            $r = $emisor->ejecutar([
                'dry_run' => $dry,
                'solo_id' => is_string($solo) && $solo !== '' ? $solo : null,
                'limite' => is_numeric($limite) ? (int) $limite : null,
                'sin_bloqueo' => (bool) $this->option('sin-bloqueo'),
                'verbose' => $this->output->isVerbose(),
            ]);
            return (int) $r['codigo'];
        } catch (\Throwable $e) {
            Log::error('dga:enviar-correos: ' . $e->getMessage());
            fwrite(STDERR, 'Error: ' . $e->getMessage() . "\n");
            return self::FAILURE;
        }
    }

    /** Una línea tal cual (sin formato de consola: los asuntos pueden traer «<» y «>»). */
    private function salida(string $linea): void
    {
        $this->output->writeln($linea, OutputInterface::OUTPUT_RAW);
    }
}
