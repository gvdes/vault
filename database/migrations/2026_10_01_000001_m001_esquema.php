<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Esquema base (36 tablas de negocio, índices y restricciones).
 * Ejecuta database/sql/m001_esquema.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m001_esquema.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
