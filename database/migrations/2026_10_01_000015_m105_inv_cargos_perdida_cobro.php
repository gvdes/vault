<?php

use Dga\Support\MigracionSql;
use Illuminate\Database\Migrations\Migration;

/**
 * Baja de personal: inv_cargos_perdida gana participante_id y el estado del cobro (con su CHECK) y se siembran inv_responsiva_clausula e inv_dias_adeudo_alerta en cmp_config.
 * Ejecuta database/sql/m105_inv_cargos_perdida_cobro.sql. Sin reversa: nada se borra.
 */
return new class extends Migration
{
    public function up(): void
    {
        MigracionSql::aplicar('m105_inv_cargos_perdida_cobro.sql');
    }

    public function down(): void
    {
        MigracionSql::sinReversa();
    }
};
