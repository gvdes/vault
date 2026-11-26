<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Inventario: columna de foto en auditoría.
 * Ejecuta database/sql/m101_inventario_auditoria_foto.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m101_inventario_auditoria_foto.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
