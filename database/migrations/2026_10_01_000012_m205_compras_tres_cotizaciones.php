<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Regla de cotizaciones: menos de umbral_cotizacion_simple (1,000) basta 1; desde ahí cotizaciones_minimas (3) de proveedores distintos, salvo
 * excepción documentada. Agrega cmp_requisiciones.excepcion_tipo y excepcion_instruida_por (con CHECK) y los valores de fábrica nuevos
 * (solo si todavía valen los anteriores). Ejecuta database/sql/m205_compras_tres_cotizaciones.sql. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m205_compras_tres_cotizaciones.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
