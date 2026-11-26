<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Triggers de defensa en profundidad (nada se borra; tablas append-only). OPCIONAL.
 * Ejecuta database/sql/m004_triggers.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Es OPCIONAL: si el servidor no permite triggers se avisa y se continúa; instálelos después con `php artisan dga:triggers`.
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicarTriggers('m004_triggers.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
