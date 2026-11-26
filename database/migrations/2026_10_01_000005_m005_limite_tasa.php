<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Contadores del límite de tasa por IP.
 * Ejecuta database/sql/m005_limite_tasa.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m005_limite_tasa.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
