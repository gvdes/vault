<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * URLs y archivos en línea a MEDIUMTEXT.
 * Ejecuta database/sql/m102_texto_largo.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m102_texto_largo.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
