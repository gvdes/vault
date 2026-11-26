<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Triggers de las reglas de Compras. OPCIONAL.
 * Ejecuta database/sql/m201_compras_triggers.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Es OPCIONAL: si el servidor no permite triggers se avisa y se continúa; instálelos después con `php artisan dga:triggers`.
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicarTriggers('m201_compras_triggers.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
