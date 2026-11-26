<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Reglas de cotización de Compras: mínimo una cotización (cotizaciones_minimas = 1, solo si aún vale 3), parámetro nuevo
 * umbral_sin_cotizacion = 100 y la columna cmp_cotizaciones.es_registro (compra menor: solo registro, sin cotización).
 * Ejecuta database/sql/m204_compras_compra_menor.sql con el divisor de sentencias del proyecto. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m204_compras_compra_menor.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
