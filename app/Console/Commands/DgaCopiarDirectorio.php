<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Arranque en ceros del inventario: llena una base RECIÉN MIGRADA con el directorio y la configuración de la base anterior (personas, cuentas,
 * sucursales con su árbol, familias y ajustes). No copia inventario, movimientos, auditorías, responsivas, cargos, solicitudes ni bitácora.
 * La base anterior solo se lee: no se modifica ni se borra. Ambas bases deben estar en el mismo servidor y el usuario debe poder leer la anterior.
 */
class DgaCopiarDirectorio extends Command
{
    /** Se copian en este orden (las cuentas apuntan a personas). */
    private const TABLAS = [
        'cmp_participantes' => 'personas del Directorio',
        'profiles' => 'cuentas',
        'inv_ubicaciones' => 'sucursales y ubicaciones',
        'inv_familias' => 'familias',
        'cmp_config' => 'ajustes',
        'cmp_emisor_claves' => 'claves del emisor de correo',
    ];

    /** Si la base actual ya tiene algo aquí, no es una base nueva y no se toca. */
    private const DEBEN_ESTAR_VACIAS = ['cmp_participantes', 'profiles', 'inv_equipos', 'inv_materiales'];

    protected $signature = 'dga:copiar-directorio {anterior : Nombre de la base anterior (solo se lee)}';

    protected $description = 'Copia personas, cuentas, sucursales y ajustes de la base anterior a esta base nueva, sin el inventario';

    public function handle(): int
    {
        $anterior = (string) $this->argument('anterior');
        $actual = (string) DB::connection()->getDatabaseName();
        $err = $this->getOutput()->getErrorStyle();

        if (!preg_match('/^[A-Za-z0-9_$\-]+$/', $anterior) || strcasecmp($anterior, $actual) === 0) {
            $err->writeln('Indique el nombre de la base ANTERIOR (distinta de la que usa .env).');
            return self::FAILURE;
        }
        if ($this->columnas($anterior, 'cmp_participantes') === []) {
            $err->writeln("No se puede leer la base «{$anterior}»: revise el nombre y que el usuario de .env tenga permiso SELECT en ella.");
            return self::FAILURE;
        }
        foreach (self::DEBEN_ESTAR_VACIAS as $tabla) {
            if (DB::table($tabla)->exists()) {
                $err->writeln("La base «{$actual}» ya tiene datos en {$tabla}: este comando solo llena una base recién migrada. No se cambió nada.");
                return self::FAILURE;
            }
        }

        // Todo o nada. Las llaves foráneas se revisan al final de la copia: una ubicación hija puede llegar antes que su padre.
        DB::statement('SET FOREIGN_KEY_CHECKS = 0');
        try {
            $copiadas = DB::transaction(function () use ($anterior, $actual): array {
                $copiadas = [];
                foreach (self::TABLAS as $tabla => $nombre) {
                    $columnas = array_values(array_intersect($this->columnas($actual, $tabla), $this->columnas($anterior, $tabla)));
                    if ($columnas === []) {
                        continue;
                    }
                    $filas = DB::table("{$anterior}.{$tabla}")->select($columnas)->get()->map(fn ($f) => (array) $f)->all();
                    foreach (array_chunk($filas, 200) as $bloque) {
                        // Las semillas (sitios, familias, ajustes) ya existen: se actualizan con lo que tenía la base anterior.
                        DB::table($tabla)->upsert($bloque, ['id'], $columnas);
                    }
                    $copiadas[$nombre] = count($filas);
                }
                return $copiadas;
            });
        } finally {
            DB::statement('SET FOREIGN_KEY_CHECKS = 1');
        }

        foreach ($copiadas as $nombre => $n) {
            $this->line(sprintf('  %-28s %d', $nombre, $n));
        }
        $this->info("Listo. El inventario quedó en ceros; la base «{$anterior}» no se modificó.");

        return self::SUCCESS;
    }

    /** Columnas que se pueden escribir (sin las generadas) de una tabla; [] si no existe o no hay permiso. */
    private function columnas(string $base, string $tabla): array
    {
        return array_map(
            fn ($f) => (string) $f->c,
            DB::select("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND extra NOT LIKE '%GENERATED%' ORDER BY ordinal_position", [$base, $tabla]),
        );
    }
}
