<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Responsable ligado al Directorio: inv_equipos.responsable_id e inv_responsivas.responsable_id (FK a cmp_participantes). El texto libre se conserva como nombre mostrado.
 * Ejecuta database/sql/m104_inv_responsable_directorio.sql. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m104_inv_responsable_directorio.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
