<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Trigger de «nada se borra» del catálogo de proveedores. OPCIONAL.
 * Ejecuta database/sql/m203_compras_proveedores_triggers.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Es OPCIONAL: si el servidor no permite triggers se avisa y se continúa; instálelos después con `php artisan dga:triggers`.
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicarTriggers('m203_compras_proveedores_triggers.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
