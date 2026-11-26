<?php
declare(strict_types=1);

namespace App\Console\Commands;

use Illuminate\Console\Command;

/**
 * Genera los instaladores SQL para phpMyAdmin (hosting sin SSH) a partir de las migraciones (database/migrations/*.php, cada una
 * con su archivo database/sql/mNNN_*.sql). No necesita base de datos. Escribe TRES archivos en database/:
 *   install_completo.sql        esquema + semillas (PARTE A) y triggers opcionales (PARTE B). Lo normal: importar este.
 *   install_sin_triggers.sql    solo la PARTE A. Úselo si el hosting no permite triggers (error 1419 / 1227).
 *   install_solo_triggers.sql   solo la PARTE B. Para instalar los triggers más tarde, sobre una base ya instalada.
 *
 * Reglas (las mismas que `php artisan migrate`, para que ambos caminos dejen la base idéntica):
 *   - Las migraciones *_triggers (m004, m201...) son la PARTE B; todas las demás, la PARTE A, en el orden de las migraciones.
 *   - Cada parte crea la tabla `migrations` de Laravel (si no existe) y registra sus migraciones en ella (batch 1, sin duplicar),
 *     así `php artisan migrate` posterior no encuentra nada pendiente. Si se importa solo la PARTE A, `migrate` verá los triggers
 *     como pendientes y los instalará (o avisará si el hosting no los permite).
 *   - La sesión se fija con el mismo sql_mode / zona horaria / juego de caracteres que usa la API (los triggers guardan el
 *     sql_mode con que se crean).
 * Es reproducible: dos corridas con las mismas migraciones producen archivos idénticos byte a byte.
 */
class DgaGenerarInstalador extends Command
{
    protected $signature = 'dga:generar-instalador {--salida= : Carpeta de salida (por omisión database/)}';

    protected $description = 'Regenera database/install_completo.sql, install_sin_triggers.sql e install_solo_triggers.sql (instalación por phpMyAdmin)';

    private const SESION = <<<'SQL'
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET time_zone = '+00:00';
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';
SQL;

    /** Misma estructura que crea `php artisan migrate` (tabla de control de Laravel). */
    private const TABLA_REGISTRO = <<<'SQL'
CREATE TABLE IF NOT EXISTS `migrations` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `migration` VARCHAR(255) NOT NULL,
  `batch` INT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
SQL;

    private const USO_COMPLETO = <<<'TXT'
-- Qué hace: crea las 41 tablas de la plataforma (+ la tabla `migrations` de Laravel), las semillas (ubicaciones, catálogo,
-- configuración) y, al final, los 50 triggers de defensa en profundidad (PARTE B). Los triggers son OPCIONALES: la API ya impide
-- borrar y modificar lo protegido.
-- SI EL HOSTING NO PERMITE TRIGGERS: la importación fallará al llegar a la PARTE B con el error 1419 («You do not have the SUPER
-- privilege and binary logging is enabled») o 1227. La PARTE A ya quedó instalada y completa; NO hay que repetir nada: basta usar
-- el archivo install_sin_triggers.sql en una base vacía (o dejar la base como quedó). La PARTE B está entre las marcas
-- «INICIO PARTE B» y «FIN PARTE B» por si se prefiere cortarla a mano.
TXT;

    private const USO_SIN = <<<'TXT'
-- Qué hace: crea las tablas y las semillas (PARTE A), SIN los triggers. Úselo cuando el hosting no permite triggers (error 1419/1227).
-- La API sigue protegiendo todo (nada se borra desde la aplicación). Los triggers se pueden instalar después con
-- install_solo_triggers.sql, o con `php artisan dga:triggers` (por SSH o cron) cuando el hosting los permita.
TXT;

    private const USO_SOLO = <<<'TXT'
-- Qué hace: instala SOLO los triggers (PARTE B) sobre una base que ya tiene el esquema (install_sin_triggers.sql o artisan migrate).
-- Requiere el permiso TRIGGER y, con el registro binario activo, SUPER o log_bin_trust_function_creators=1 (error 1419 si falta).
TXT;

    public function handle(): int
    {
        $salida = is_string($this->option('salida')) && $this->option('salida') !== '' ? rtrim((string) $this->option('salida'), '/\\') : database_path();
        $dirSql = database_path('sql');

        /** @var list<array{migracion:string,sql:string,archivo:string}> $parteA */
        $parteA = [];
        $parteB = [];
        $migraciones = glob(database_path('migrations/*.php')) ?: [];
        sort($migraciones, SORT_STRING);
        if ($migraciones === []) {
            return $this->falla('No hay migraciones en database/migrations.');
        }
        foreach ($migraciones as $f) {
            $migracion = basename($f, '.php');
            if (!preg_match('/^\d{4}_\d{2}_\d{2}_\d{6}_(m\d{3,}_[a-z0-9_]+)$/', $migracion, $m)) {
                return $this->falla("La migración «$migracion» no tiene el nombre esperado (AAAA_MM_DD_HHMMSS_mNNN_descripcion.php): no se puede incluir en el instalador SQL.");
            }
            $archivo = $dirSql . '/' . $m[1] . '.sql';
            if (!is_file($archivo)) {
                return $this->falla("La migración «$migracion» no tiene su archivo database/sql/{$m[1]}.sql: no se puede incluir en el instalador SQL.");
            }
            $item = ['migracion' => $migracion, 'sql' => $m[1] . '.sql', 'archivo' => $archivo];
            if (str_ends_with($m[1], '_triggers')) {
                $parteB[] = $item;
            } else {
                $parteA[] = $item;
            }
        }

        $A = self::banda('INICIO PARTE A - ESQUEMA Y SEMILLAS (obligatoria)') . "\n" . self::bloque($parteA) . self::registro($parteA)
            . self::banda('FIN PARTE A') . "\n";
        $B = self::banda('INICIO PARTE B - TRIGGERS (opcional; ver instrucciones al inicio del archivo)') . "\n" . self::bloque($parteB)
            . "DELIMITER ;\n\n" . self::registro($parteB) . self::banda('FIN PARTE B') . "\n";

        $cab = fn (string $titulo, string $uso): string => $this->cabecera($titulo, $uso, $parteA, $parteB);
        $archivos = [
            'install_completo.sql' => $cab('Plataforma DGA - INSTALACION COMPLETA para phpMyAdmin (esquema + semillas + triggers)', self::USO_COMPLETO) . $A . $B,
            'install_sin_triggers.sql' => $cab('Plataforma DGA - INSTALACION SIN TRIGGERS para phpMyAdmin (esquema + semillas)', self::USO_SIN) . $A,
            'install_solo_triggers.sql' => $cab('Plataforma DGA - SOLO TRIGGERS para phpMyAdmin (PARTE B)', self::USO_SOLO) . $B,
        ];
        if (!is_dir($salida) && !mkdir($salida, 0775, true) && !is_dir($salida)) {
            return $this->falla("No se pudo crear $salida");
        }
        foreach ($archivos as $nombre => $contenido) {
            file_put_contents($salida . '/' . $nombre, $contenido);
            $this->line(sprintf('  %-28s %7.1f KB', $nombre, strlen($contenido) / 1024));
        }
        $this->line('Listo: ' . count($parteA) . ' migraciones en la PARTE A, ' . count($parteB) . ' en la PARTE B.');
        return self::SUCCESS;
    }

    private function falla(string $m): int
    {
        $this->getOutput()->getErrorStyle()->writeln($m);
        return self::FAILURE;
    }

    private static function banda(string $titulo): string
    {
        $l = str_repeat('=', 118);
        return "-- $l\n-- $titulo\n-- $l\n";
    }

    /** @param list<array{migracion:string,sql:string,archivo:string}> $lista */
    private static function bloque(array $lista): string
    {
        $o = '';
        foreach ($lista as $it) {
            $o .= self::banda('Migración ' . $it['sql']) . rtrim((string) file_get_contents($it['archivo']), "\r\n") . "\n\n";
        }
        return $o;
    }

    /** @param list<array{migracion:string,sql:string,archivo:string}> $lista */
    private static function registro(array $lista): string
    {
        $filas = [];
        foreach ($lista as $it) {
            $filas[] = "SELECT '" . $it['migracion'] . "' AS `m`";
        }
        return self::banda('Registro de lo aplicado en la tabla `migrations` de Laravel (igual que lo hace php artisan migrate; no duplica)')
            . "INSERT INTO `migrations` (`migration`, `batch`)\n"
            . 'SELECT `v`.`m`, 1 FROM (' . implode("\n  UNION ALL ", $filas) . ") AS `v`\n"
            . "WHERE NOT EXISTS (SELECT 1 FROM `migrations` AS `x` WHERE `x`.`migration` = `v`.`m`);\n\n";
    }

    /** @param list<array{migracion:string,sql:string,archivo:string}> $lista */
    private static function nombres(array $lista): string
    {
        return implode(', ', array_map(static fn (array $it): string => basename($it['sql'], '.sql'), $lista));
    }

    /**
     * @param list<array{migracion:string,sql:string,archivo:string}> $parteA
     * @param list<array{migracion:string,sql:string,archivo:string}> $parteB
     */
    private function cabecera(string $titulo, string $uso, array $parteA, array $parteB): string
    {
        return self::banda($titulo)
            . "-- GENERADO por `php artisan dga:generar-instalador`. NO EDITAR A MANO: si cambian las migraciones, vuelva a generarlo.\n"
            . "--\n"
            . $uso . "\n"
            . "--\n"
            . '-- Migraciones de la PARTE A (esquema y semillas): ' . self::nombres($parteA) . "\n"
            . '-- Migraciones de la PARTE B (triggers opcionales): ' . self::nombres($parteB) . "\n"
            . "--\n"
            . "-- Antes de importar: cree la base de datos vacía en hPanel y SELECCIÓNELA en phpMyAdmin (este archivo no contiene CREATE DATABASE ni USE).\n"
            . "-- En phpMyAdmin: pestaña Importar -> elegir el archivo -> codificación utf-8 -> Importar. Debe terminar sin errores.\n"
            . "-- Si phpMyAdmin se detiene a medias, borre todas las tablas de la base (Seleccionar todo -> Eliminar) y vuelva a importar.\n"
            . '-- ' . str_repeat('=', 118) . "\n\n"
            . self::SESION . "\n\n"
            . self::TABLA_REGISTRO . "\n\n";
    }
}
