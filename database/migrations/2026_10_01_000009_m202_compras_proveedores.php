<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Catálogo de proveedores de Compras, proveedor_id y forma de pago con tarjeta en las requisiciones, pago_tarjeta en el dinero y el
 * rol cuentas_por_pagar. Ejecuta database/sql/m202_compras_proveedores.sql con el divisor de sentencias del proyecto.
 * Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m202_compras_proveedores.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
