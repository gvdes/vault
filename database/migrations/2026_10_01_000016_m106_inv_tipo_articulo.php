<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * «Tipo» de artículo de Mantenimiento (inv_equipos.tipo_articulo e inv_materiales.tipo_articulo).
 * Ejecuta database/sql/m106_inv_tipo_articulo.sql. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m106_inv_tipo_articulo.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
