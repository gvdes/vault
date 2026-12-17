<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Árbol de ubicaciones: inv_ubicaciones gana padre_id, codigo, notas, orden, motivo_baja, created_at/updated_at y el CHECK de tipo ampliado (piso, area, bodega, sala, anaquel, otro). Las existentes quedan como raíces.
 * Ejecuta database/sql/m103_inv_ubicaciones_arbol.sql. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m103_inv_ubicaciones_arbol.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
