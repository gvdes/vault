<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Autenticación propia (intentos, JWT revocados) y registro de intentos de borrado (MyISAM).
 * Ejecuta database/sql/m002_auth_y_soporte.sql con el divisor de sentencias del proyecto (soporta DELIMITER).
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m002_auth_y_soporte.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
