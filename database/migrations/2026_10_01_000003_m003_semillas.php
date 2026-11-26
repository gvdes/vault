<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Semillas: ubicaciones, familias, categorías, catálogo, cmp_config y control del emisor.
 * Ejecuta database/sql/m003_semillas.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m003_semillas.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
